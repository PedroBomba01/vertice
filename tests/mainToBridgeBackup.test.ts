import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { executeBackupRestore, unpackBackupZip } from '../src/lib/backup';
import type { Bridge } from '../src/lib/bridge';
import type { FlashcardReviewLog } from '../src/lib/types';

const require = createRequire(import.meta.url);
const MAIN_PATH = path.resolve(process.cwd(), 'electron/main.cjs');
const PRELOAD_PATH = path.resolve(process.cwd(), 'electron/preload.cjs');
const BRIDGE_URL = pathToFileURL(path.resolve(process.cwd(), 'src/lib/bridge.ts')).href;

let runCounter = 0;

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(String(key), String(value));
    },
  };
}

interface MainBridgeHarness {
  bridge: Bridge;
  userDataDir: string;
  documentsDir: string;
  setSaveDialogResult: (res: { canceled: boolean; filePath?: string } | (() => Promise<{ canceled: boolean; filePath?: string }>)) => void;
  setOpenDialogResult: (res: { canceled: boolean; filePaths: string[] }) => void;
  invokeRaw: (channel: string, ...args: any[]) => Promise<any>;
  cleanup: () => void;
}

/**
 * Carrega os módulos reais electron/main.cjs -> electron/preload.cjs -> src/lib/bridge.ts
 * ligando ipcRenderer diretamente aos handlers reais registrados por main.cjs no ipcMain.
 */
async function bootRealMainAndBridge(userDataDir: string, documentsDir?: string): Promise<MainBridgeHarness> {
  const docsDir = documentsDir ?? path.join(userDataDir, '_documents');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(docsDir, { recursive: true });

  const handleHandlers = new Map<string, (event: any, ...args: any[]) => any>();
  const onHandlers = new Map<string, ((event: any, ...args: any[]) => any)[]>();
  let exposedApi: any = null;

  let saveDialogProvider: () => Promise<{ canceled: boolean; filePath?: string }> = async () => ({ canceled: true });
  let openDialogResult: { canceled: boolean; filePaths: string[] } = { canceled: true, filePaths: [] };

  const electronStub = {
    app: {
      isPackaged: false,
      getPath: (name: string) => {
        if (name === 'userData') return userDataDir;
        if (name === 'documents') return docsDir;
        if (name === 'downloads') return docsDir;
        if (name === 'temp') return os.tmpdir();
        return userDataDir;
      },
      getVersion: () => '1.1.82',
      setAppUserModelId: () => {},
      whenReady: () => new Promise(() => {}),
      on: () => {},
      quit: () => {},
      requestSingleInstanceLock: () => true,
      commandLine: { appendSwitch: () => {} },
    },
    BrowserWindow: class {},
    ipcMain: {
      handle: (channel: string, fn: (event: any, ...args: any[]) => any) => {
        handleHandlers.set(channel, fn);
      },
      on: (channel: string, fn: (event: any, ...args: any[]) => any) => {
        const list = onHandlers.get(channel) || [];
        list.push(fn);
        onHandlers.set(channel, list);
      },
    },
    ipcRenderer: {
      invoke: async (channel: string, ...args: any[]) => {
        const fn = handleHandlers.get(channel);
        if (!fn) throw new Error(`IPC handler não registrado: ${channel}`);
        return await fn({}, ...args);
      },
      sendSync: (channel: string, ...args: any[]) => {
        const list = onHandlers.get(channel) || [];
        const event: { returnValue: any } = { returnValue: undefined };
        for (const fn of list) fn(event, ...args);
        return event.returnValue;
      },
      send: (channel: string, ...args: any[]) => {
        const list = onHandlers.get(channel) || [];
        for (const fn of list) fn({}, ...args);
      },
      on: () => {},
      removeListener: () => {},
    },
    contextBridge: {
      exposeInMainWorld: (key: string, api: any) => {
        if (key === 'vertice') exposedApi = api;
      },
    },
    webUtils: {
      getPathForFile: () => '',
    },
    shell: {
      openPath: async () => '',
      openExternal: async () => {},
      showItemInFolder: () => {},
      writeShortcutLink: () => true,
    },
    dialog: {
      showSaveDialog: async () => saveDialogProvider(),
      showOpenDialog: async () => openDialogResult,
    },
    nativeImage: { createFromDataURL: () => ({}) },
    Notification: class {
      static isSupported() { return false; }
    },
    net: { fetch: globalThis.fetch },
    session: { defaultSession: {}, fromPartition: () => ({}) },
    Menu: { setApplicationMenu: () => {} },
    clipboard: { readText: () => '', writeText: () => {}, writeImage: () => {} },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    protocol: {
      registerSchemesAsPrivileged: () => {},
      handle: () => {},
    },
    webContents: { fromId: () => null },
    powerMonitor: {
      on: () => {},
      getSystemIdleTime: () => 0,
    },
  };

  const origLoad = (Module as any)._load;
  (Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
    if (request === 'electron') return electronStub;
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[MAIN_PATH];
    delete require.cache[PRELOAD_PATH];
    require(MAIN_PATH);
    require(PRELOAD_PATH);
  } finally {
    (Module as any)._load = origLoad;
  }

  assert.ok(exposedApi, 'preload.cjs deve expor window.vertice');

  const prevWindow = (globalThis as any).window;
  const prevStorage = (globalThis as any).localStorage;

  (globalThis as any).localStorage = makeMemoryStorage();
  (globalThis as any).window = {
    vertice: exposedApi,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const mod = await import(`${BRIDGE_URL}?testRun=${++runCounter}`);
  const bridge: Bridge = mod.bridge;
  assert.equal(bridge.native, true, 'bridge deve rodar no modo nativo ligado ao preload/main');

  return {
    bridge,
    userDataDir,
    documentsDir: docsDir,
    setSaveDialogResult: (res) => {
      saveDialogProvider = typeof res === 'function' ? res : async () => res;
    },
    setOpenDialogResult: (res) => {
      openDialogResult = res;
    },
    invokeRaw: async (channel: string, ...args: any[]) => electronStub.ipcRenderer.invoke(channel, ...args),
    cleanup: () => {
      if (prevWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = prevWindow;
      if (prevStorage === undefined) delete (globalThis as any).localStorage;
      else (globalThis as any).localStorage = prevStorage;
      delete require.cache[MAIN_PATH];
      delete require.cache[PRELOAD_PATH];
    },
  };
}

function sampleLogs(): FlashcardReviewLog[] {
  return [
    { id: 'log-1', cardId: 'card-1', rating: 3, reviewedAt: 1_710_000_000_000, prevState: 0, newState: 2, scheduledDays: 3, elapsedDays: 0 },
    { id: 'log-2', cardId: 'card-1', rating: 4, reviewedAt: 1_710_259_200_000, prevState: 2, newState: 2, scheduledDays: 10, elapsedDays: 3 },
  ];
}

describe('integração real main.cjs -> preload.cjs -> bridge.ts (correções 1.1.82)', () => {
  it('abre o app duas vezes mantendo o histórico de revisões via fc:logs:migrate e fc:logs:load', async () => {
    const dir = makeTempDir('vertice-reopen-');
    const logs = sampleLogs();
    const initialData = {
      version: 1,
      subjects: [{ id: 's1', name: 'Português', ink: 'fire', weight: 1, topics: [] }],
      flashcards: [],
      flashcardLogs: logs,
      welcomed: true,
    };
    fs.writeFileSync(path.join(dir, 'vertice-data.json'), JSON.stringify(initialData), 'utf8');

    // 1ª abertura: migra histórico legado do vertice-data.json e grava nova revisão
    const first = await bootRealMainAndBridge(dir);
    try {
      const loaded1 = await first.bridge.load();
      assert.equal(loaded1.status, 'ok');

      const rawMigrated = await first.invokeRaw('fc:logs:migrate', logs);
      assert.ok(Array.isArray(rawMigrated), 'fc:logs:migrate deve devolver uma lista pura no main');
      assert.equal(rawMigrated.length, 2);

      const migratedViaBridge = await first.bridge.fcLogsMigrate(logs);
      assert.ok(Array.isArray(migratedViaBridge));
      assert.equal(migratedViaBridge.length, 2);

      const log3: FlashcardReviewLog = {
        id: 'log-3',
        cardId: 'card-2',
        rating: 2,
        reviewedAt: 1_710_345_600_000,
        prevState: 0,
        newState: 1,
        scheduledDays: 0,
        elapsedDays: 0,
      };
      const appended = await first.bridge.fcLogsAppend(log3);
      assert.equal(appended, true);

      // Como o store faz após migrar, vertice-data.json é salvo com flashcardLogs vazio
      const saveRes = await first.bridge.save({ ...initialData, flashcardLogs: [] });
      assert.equal(saveRes.ok, true);
    } finally {
      first.cleanup();
    }

    // 2ª abertura: recarrega main + preload + bridge do zero no mesmo diretório
    const second = await bootRealMainAndBridge(dir);
    try {
      const loaded2 = await second.bridge.load();
      assert.equal(loaded2.status, 'ok');
      if (loaded2.status === 'ok') {
        assert.deepEqual(loaded2.data.flashcardLogs, []);
      }

      const rawLoaded = await second.invokeRaw('fc:logs:load');
      assert.ok(Array.isArray(rawLoaded), 'fc:logs:load deve devolver uma lista pura no main');
      assert.equal(rawLoaded.length, 3);

      const logsOnSecondOpen = await second.bridge.fcLogsLoad();
      assert.ok(Array.isArray(logsOnSecondOpen));
      assert.deepEqual(
        logsOnSecondOpen.map((l) => l.id),
        ['log-1', 'log-2', 'log-3'],
      );
    } finally {
      second.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fc:logs:load e fc:logs:migrate devolvem lista mesmo com dataWriteBlocked ativo', async () => {
    const dir = makeTempDir('vertice-blocked-logs-');
    const logs = sampleLogs();
    fs.writeFileSync(path.join(dir, 'vertice-data.json'), '{corrompido', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'flashcard-logs.jsonl'),
      logs.map((l) => JSON.stringify(l)).join('\n') + '\n',
      'utf8',
    );

    const app = await bootRealMainAndBridge(dir);
    try {
      const loadRes = await app.bridge.load();
      assert.equal(loadRes.status, 'error');

      // Agora dataWriteBlocked está true no main.cjs
      const blockedSave = await app.bridge.save({ version: 1, subjects: [] });
      assert.equal(blockedSave.ok, false);
      assert.equal(blockedSave.blocked, true);

      const rawLoad = await app.invokeRaw('fc:logs:load');
      assert.ok(Array.isArray(rawLoad));
      assert.equal(rawLoad.length, 2);

      const rawMigrate = await app.invokeRaw('fc:logs:migrate', [
        { id: 'log-extra', cardId: 'c9', rating: 3, reviewedAt: 100 },
      ]);
      assert.ok(Array.isArray(rawMigrate), 'fc:logs:migrate com dataWriteBlocked deve devolver lista');
      assert.deepEqual(rawMigrate.map((l: any) => l.id), ['log-1', 'log-2']);
    } finally {
      app.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exporta backup manual e backup semanal com histórico sem erro e reporta falhas com motivo', async () => {
    const dir = makeTempDir('vertice-export-');
    const autoDir = path.join(dir, 'weekly-out');
    const exportZipPath = path.join(dir, 'backup-manual.zip');
    const logs = sampleLogs();
    const payload = {
      version: 1,
      subjects: [{ id: 's1', name: 'Direito Penal', ink: 'fire', weight: 1, topics: [] }],
      flashcards: [],
      flashcardLogs: [],
      welcomed: true,
    };

    const app = await bootRealMainAndBridge(dir);
    try {
      await app.bridge.save(payload);
      for (const l of logs) {
        assert.equal(await app.bridge.fcLogsAppend(l), true);
      }

      // Exportação manual (.zip) com histórico real vindo do handler fc:logs:load
      app.setSaveDialogResult({ canceled: false, filePath: exportZipPath });
      const exportRes = await app.bridge.exportBackup(JSON.stringify(payload, null, 2), []);
      assert.equal(exportRes.ok, true);
      assert.ok(fs.existsSync(exportZipPath));

      const unpackedManual = await unpackBackupZip(new Uint8Array(fs.readFileSync(exportZipPath)));
      assert.ok(unpackedManual);
      assert.equal(typeof unpackedManual.flashcardLogsRaw, 'string');
      assert.match(unpackedManual.flashcardLogsRaw!, /"id":"log-1"/);
      assert.match(unpackedManual.flashcardLogsRaw!, /"id":"log-2"/);

      // Backup automático semanal (.zip) com histórico real
      const weeklyRes = await app.bridge.writeAutoBackup({
        dir: autoDir,
        json: JSON.stringify(payload, null, 2),
        pdfs: [],
        maxKeep: 8,
      });
      assert.equal(weeklyRes.ok, true);
      assert.ok(weeklyRes.filePath && fs.existsSync(weeklyRes.filePath));
      const unpackedWeekly = await unpackBackupZip(new Uint8Array(fs.readFileSync(weeklyRes.filePath!)));
      assert.ok(unpackedWeekly);
      assert.match(unpackedWeekly.flashcardLogsRaw || '', /"id":"log-2"/);

      // Cancelar diálogo de salvar não é tratado como erro
      app.setSaveDialogResult({ canceled: true });
      const cancelRes = await app.bridge.exportBackup(JSON.stringify(payload), []);
      assert.equal(cancelRes.ok, false);
      assert.equal(cancelRes.canceled, true);
      assert.equal(cancelRes.error, undefined);

      // Falha ao gravar backup manual devolve motivo explícito (nunca falha silenciosa)
      const impossiblePath = path.join(dir, 'pasta-que-nao-existe', 'sub', 'backup.zip');
      app.setSaveDialogResult({ canceled: false, filePath: impossiblePath });
      const failExport = await app.bridge.exportBackup(JSON.stringify(payload), []);
      assert.equal(failExport.ok, false);
      assert.notEqual(failExport.canceled, true);
      assert.ok(failExport.error && failExport.error.length > 0);

      // Falha ao gravar backup semanal devolve motivo explícito
      const blockerFile = path.join(dir, 'nao-e-pasta');
      fs.writeFileSync(blockerFile, 'arquivo', 'utf8');
      const failWeekly = await app.bridge.writeAutoBackup({
        dir: blockerFile,
        json: JSON.stringify(payload),
        pdfs: [],
      });
      assert.equal(failWeekly.ok, false);
      assert.ok(failWeekly.error && failWeekly.error.length > 0);
    } finally {
      app.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('restaura backup pela tela de erro preservando todo o histórico de revisões após confirmação', async () => {
    const dir = makeTempDir('vertice-recovery-restore-');
    const backupZipPath = path.join(dir, 'backup-salvo.zip');
    const logs = sampleLogs();
    const goodData = {
      version: 1,
      subjects: [{ id: 's1', name: 'Física', ink: 'fire', weight: 1, topics: [] }],
      flashcards: [],
      flashcardLogs: [],
      welcomed: true,
    };

    // 1) Gera um backup .zip real com histórico
    const producer = await bootRealMainAndBridge(dir);
    try {
      await producer.bridge.save(goodData);
      for (const l of logs) {
        await producer.bridge.fcLogsAppend(l);
      }
      producer.setSaveDialogResult({ canceled: false, filePath: backupZipPath });
      const exp = await producer.bridge.exportBackup(JSON.stringify(goodData, null, 2), []);
      assert.equal(exp.ok, true);
    } finally {
      producer.cleanup();
    }

    // 2) Simula cenário da tela de erro: vertice-data.json corrompido, sem cópias válidas em backups/ e logs locais apagados
    fs.rmSync(path.join(dir, 'backups'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'flashcard-logs.jsonl'), { force: true });
    fs.writeFileSync(path.join(dir, 'vertice-data.json'), '{dados-corrompidos', 'utf8');

    const recovery = await bootRealMainAndBridge(dir);
    try {
      const loadErr = await recovery.bridge.load();
      assert.equal(loadErr.status, 'error');

      // Confirma que o main bloqueou gravações enquanto o usuário não decide
      assert.equal((await recovery.bridge.save(goodData)).blocked, true);

      recovery.setOpenDialogResult({ canceled: false, filePaths: [backupZipPath] });

      // Cancelar confirmação não desbloqueia nem altera nada
      const preparedCancel = await recovery.bridge.importBackup();
      assert.ok(preparedCancel);
      const canceledOutcome = await executeBackupRestore(preparedCancel!, {
        confirm: async () => false,
        applyExtras: async (p) => {
          await recovery.bridge.resolveDataRecovery?.('unlock');
          return recovery.bridge.applyBackupExtras(p);
        },
        replaceData: async () => {
          assert.fail('replaceData não pode rodar quando usuário cancela');
        },
      });
      assert.equal(canceledOutcome.status, 'canceled');
      assert.equal((await recovery.bridge.save(goodData)).blocked, true);
      assert.equal(fs.readFileSync(path.join(dir, 'vertice-data.json'), 'utf8'), '{dados-corrompidos');

      // Confirmar restauração (mesma ordem de App.tsx handleImportBackupFromRecovery + store.restoreBackupData)
      const prepared = await recovery.bridge.importBackup();
      assert.ok(prepared);
      assert.equal(typeof prepared!.flashcardLogsRaw, 'string');

      let restoredInMemoryLogs: FlashcardReviewLog[] = [];
      const outcome = await executeBackupRestore(prepared!, {
        confirm: async () => true,
        applyExtras: async (p) => {
          await recovery.bridge.resolveDataRecovery?.('unlock');
          return recovery.bridge.applyBackupExtras(p);
        },
        replaceData: async (raw) => {
          const hasBackupLogs = typeof prepared!.flashcardLogsRaw === 'string';
          await recovery.bridge.resolveDataRecovery?.('unlock');
          if (hasBackupLogs) {
            restoredInMemoryLogs = await recovery.bridge.fcLogsLoad();
            const saveRes = await recovery.bridge.save({ ...raw, flashcardLogs: [] });
            assert.equal(saveRes.ok, true);
          } else {
            await recovery.bridge.fcLogsReplace((raw as any).flashcardLogs || []);
            await recovery.bridge.save(raw);
          }
        },
      });

      assert.equal(outcome.status, 'restored');
      assert.deepEqual(
        restoredInMemoryLogs.map((l) => l.id),
        ['log-1', 'log-2'],
      );

      // Arquivo corrompido foi arquivado apenas uma vez
      const archived = fs.readdirSync(dir).filter((f) => f.startsWith('vertice-data.json.corrompido-'));
      assert.equal(archived.length, 1);
    } finally {
      recovery.cleanup();
    }

    // 3) Reabre o app após restaurar e confirma que dados + histórico continuam lá
    const afterRestart = await bootRealMainAndBridge(dir);
    try {
      const loadOk = await afterRestart.bridge.load();
      assert.equal(loadOk.status, 'ok');
      if (loadOk.status === 'ok') {
        assert.equal(loadOk.data.subjects[0].name, 'Física');
      }
      const persistedLogs = await afterRestart.bridge.fcLogsLoad();
      assert.deepEqual(
        persistedLogs.map((l) => l.id),
        ['log-1', 'log-2'],
      );
    } finally {
      afterRestart.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('oferece abrir a cópia mais recente em backups/ quando vertice-data.json não existir', async () => {
    const dir = makeTempDir('vertice-missing-with-backup-');
    const backupsDir = path.join(dir, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    fs.writeFileSync(
      path.join(backupsDir, 'vertice-data-2026-04-14.json'),
      JSON.stringify({ version: 1, subjects: [{ id: 'old', name: 'Antiga', topics: [] }] }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(backupsDir, 'vertice-data-2026-04-16.json'),
      JSON.stringify({ version: 1, subjects: [{ id: 'new', name: 'Mais recente', topics: [] }] }),
      'utf8',
    );

    const app = await bootRealMainAndBridge(dir);
    try {
      const res = await app.bridge.load();
      assert.equal(res.status, 'recovered');
      if (res.status === 'recovered') {
        assert.equal(res.reason, 'missing');
        assert.equal(res.backupDate, '2026-04-16');
        assert.equal(res.data.subjects[0].name, 'Mais recente');
      }

      // Gravação permanece bloqueada até o usuário decidir
      const blocked = await app.bridge.save({ version: 1, subjects: [] });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.blocked, true);

      // Ao aceitar a cópia, desbloqueia e grava vertice-data.json
      await app.bridge.resolveDataRecovery?.('unlock');
      if (res.status === 'recovered') {
        const saved = await app.bridge.save(res.data);
        assert.equal(saved.ok, true);
      }
      assert.ok(fs.existsSync(path.join(dir, 'vertice-data.json')));
    } finally {
      app.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
