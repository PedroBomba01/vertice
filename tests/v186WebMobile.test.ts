import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  createMemoryWebDbBackend,
  createWebStorage,
  WEB_DATA_KEY,
  WEB_FC_LOGS_KEY,
  WEB_PDF_NOTES_PREFIX,
  WEB_SUMMARY_ASSET_PREFIX,
  type StorageLike,
} from '../src/lib/webDb';
import {
  clearWebFcImageCache,
  dataUrlToFcImageEntry,
  resolveFlashcardImageSrc,
  resolveFlashcardImagesInHtml,
} from '../src/lib/fcImageCache';
import { buildBackupZip, unpackBackupZip } from '../src/lib/backup';
import {
  applyWebBackupExtrasWithStorage,
  buildWebBackupWithStorage,
} from '../src/lib/bridge';
import { renderFlashcardHtml } from '../src/lib/fsrs';
import {
  CURRENT_SYNC_SCHEMA_VERSION,
  migrateDataForSync,
  needsSyncMigration,
  stampSyncChanges,
} from '../src/lib/syncMeta';
import { emptyData } from '../src/lib/demo';
import type { Data, Flashcard, Subject, Task } from '../src/lib/types';

function createMockStorage(initial: Record<string, string> = {}): StorageLike & { dump: () => Record<string, string> } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
    removeItem(k: string) {
      map.delete(k);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

// PNG 1x1 transparente válido
const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/* ==========================================================================
   Item 7 — Persistência IndexedDB no modo web, migração segura e cota
   ========================================================================== */

test('Item 7: migra dados, histórico, imagens de resumos e notas de PDF do localStorage para IndexedDB e apaga antigo só após conferir', async () => {
  const legacyData = { ...emptyData(), version: 2, subjects: [{ id: 's1', name: 'Português', ink: 'amber', weight: 2, topics: [] }] };
  const legacyLogs = JSON.stringify({ id: 'l1', cardId: 'c1', rating: 3, at: 1700000000000 });
  const legacySummaryAssets = { 'img1.png': SAMPLE_PNG_DATA_URL };
  const legacyPdfNotes = [{ id: 'n1', page: 2, text: 'Art. 37' }];

  const ls = createMockStorage({
    [WEB_DATA_KEY]: JSON.stringify(legacyData),
    [WEB_FC_LOGS_KEY]: legacyLogs,
    [`${WEB_SUMMARY_ASSET_PREFIX}sum123`]: JSON.stringify(legacySummaryAssets),
    [`${WEB_PDF_NOTES_PREFIX}C:\\estudos\\const.pdf`]: JSON.stringify(legacyPdfNotes),
    'vertice-unrelated-pref': 'keep-me',
  });

  let persistCalled = false;
  const backend = createMemoryWebDbBackend();
  const storage = createWebStorage(backend, {
    storage: ls,
    navigatorStorage: {
      persist: async () => {
        persistCalled = true;
        return true;
      },
      estimate: async () => ({ usage: 1024, quota: 100 * 1024 * 1024 }),
    },
  });

  const persisted = await storage.requestPersistence();
  assert.equal(persisted, true);
  assert.equal(persistCalled, true);

  const mig = await storage.migrateFromLocalStorage();
  assert.equal(mig.migrated, true);
  assert.equal(mig.verified, true);
  assert.equal(mig.keysMigrated, 4);
  assert.equal(mig.keysRemoved, 4);

  // Chaves antigas removidas após verificação; chave não relacionada preservada
  assert.equal(ls.getItem(WEB_DATA_KEY), null);
  assert.equal(ls.getItem(WEB_FC_LOGS_KEY), null);
  assert.equal(ls.getItem(`${WEB_SUMMARY_ASSET_PREFIX}sum123`), null);
  assert.equal(ls.getItem(`${WEB_PDF_NOTES_PREFIX}C:\\estudos\\const.pdf`), null);
  assert.equal(ls.getItem('vertice-unrelated-pref'), 'keep-me');

  // Dados conferem no IndexedDB
  assert.deepEqual(await storage.loadMainData(), JSON.parse(JSON.stringify(legacyData)));
  assert.equal(await storage.loadFlashcardLogsRaw(), legacyLogs);
  assert.deepEqual(await storage.loadSummaryAssets('sum123'), legacySummaryAssets);
  assert.deepEqual(await storage.loadPdfNotes('C:\\estudos\\const.pdf'), legacyPdfNotes);
});

test('Item 7: aborta remoção do localStorage se a conferência da cópia falhar', async () => {
  const legacyData = { ...emptyData(), version: 2 };
  const ls = createMockStorage({
    [WEB_DATA_KEY]: JSON.stringify(legacyData),
  });

  const backend = createMemoryWebDbBackend({ corruptReadKey: 'main' });
  const storage = createWebStorage(backend, { storage: ls });

  const mig = await storage.migrateFromLocalStorage();
  assert.equal(mig.verified, false);
  assert.equal(mig.keysRemoved, 0);
  // Dados originais permanecem intactos no localStorage
  assert.equal(ls.getItem(WEB_DATA_KEY), JSON.stringify(legacyData));
});

test('Item 7: avisa o usuário ao faltar espaço (QuotaExceededError e estimativa >= 90%)', async () => {
  const warnings: string[] = [];
  const backend = createMemoryWebDbBackend({ quotaBytes: 200 });
  const storage = createWebStorage(backend, {
    storage: createMockStorage(),
    navigatorStorage: {
      estimate: async () => ({ usage: 95, quota: 100 }),
    },
    onQuotaError: (msg) => warnings.push(msg),
  });

  const bigPayload = { data: 'x'.repeat(500) };
  const writeRes = await storage.saveMainData(bigPayload);
  assert.equal(writeRes.ok, false);
  assert.equal(writeRes.quotaExceeded, true);
  assert.ok(warnings.some((w) => /espaço/i.test(w)));

  const space = await storage.checkSpaceWarning();
  assert.equal(space.low, true);
  assert.ok(warnings.length >= 2);
});

/* ==========================================================================
   Item 8 — Backup web com flashcardImages e renderização de vertice-fc-img://
   ========================================================================== */

test('Item 8: backup .zip do PC abre completo no celular (imagens vertice-fc-img://) e exporta de volta sem perdas', async () => {
  clearWebFcImageCache();

  // 1. Simula um cartão com referência vertice-fc-img:// vinda do PC
  const saved = dataUrlToFcImageEntry(SAMPLE_PNG_DATA_URL);
  assert.ok(saved);
  const fcImgUrl = saved!.ref;
  const fcFileName = saved!.fileName;

  const pcData: Data = {
    ...emptyData(),
    flashcards: [
      {
        id: 'fc-1',
        deck: 'Direito Administrativo',
        type: 'basic',
        front: `<p>Veja a figura:</p><img src="${fcImgUrl}" class="fc-img" />`,
        back: '<p>Ato vinculado.</p>',
        state: 'new',
        due: Date.now(),
        interval: 0,
        reps: 0,
        lapses: 0,
        createdAt: 1700000000000,
      } as Flashcard,
    ],
  };

  const pcLogsRaw = JSON.stringify({ id: 'log-1', cardId: 'fc-1', rating: 3, at: 1700000100000 }) + '\n';
  const pcZip = await buildBackupZip(
    JSON.stringify(pcData),
    { sumA: { 'diagrama.png': SAMPLE_PNG_DATA_URL } },
    undefined,
    undefined,
    {
      flashcardImages: { [fcFileName]: SAMPLE_PNG_DATA_URL },
      flashcardLogsRaw: pcLogsRaw,
    },
  );
  assert.deepEqual(pcZip.skipped, []);

  // 2. Limpa o cache para simular chegada num celular limpo
  clearWebFcImageCache();
  assert.equal(resolveFlashcardImageSrc(fcImgUrl), fcImgUrl);

  // 3. Descompacta e aplica no armazenamento IndexedDB do celular
  const unpacked = await unpackBackupZip(pcZip.bytes);
  assert.ok(unpacked, 'ZIP deve abrir com sucesso');
  assert.ok(unpacked!.flashcardImages?.[fcFileName], 'ZIP deve conter flashcardImages');

  const mobileBackend = createMemoryWebDbBackend();
  const mobileStorage = createWebStorage(mobileBackend, { storage: createMockStorage() });

  const applied = await applyWebBackupExtrasWithStorage(unpacked!, mobileStorage);
  assert.deepEqual(applied.skipped, []);

  // 4. Verifica que o navegador resolve vertice-fc-img:// em data URL na imagem e no HTML do card
  assert.equal(resolveFlashcardImageSrc(fcImgUrl), SAMPLE_PNG_DATA_URL);
  const resolvedHtml = resolveFlashcardImagesInHtml(pcData.flashcards![0].front);
  assert.ok(resolvedHtml.includes('data:image/png;base64,'));
  assert.ok(!resolvedHtml.includes('vertice-fc-img://'));

  const renderedCardHtml = renderFlashcardHtml(pcData.flashcards![0].front);
  assert.ok(renderedCardHtml.includes('data:image/png;base64,'));

  // 5. Exporta um novo .zip a partir do celular e confirma que volta completo para o PC
  const exported = await buildWebBackupWithStorage(JSON.stringify(pcData), mobileStorage);
  assert.equal(exported.isZip, true);
  assert.deepEqual(exported.skipped, []);

  const roundtrip = await unpackBackupZip(exported.bytes);
  assert.ok(roundtrip);
  assert.equal(roundtrip!.flashcardImages?.[fcFileName], SAMPLE_PNG_DATA_URL);
  assert.equal(roundtrip!.allAssets?.sumA?.['diagrama.png'], SAMPLE_PNG_DATA_URL);
  assert.ok((roundtrip!.flashcardLogsRaw || '').includes('log-1'));
  assert.deepEqual(JSON.parse(roundtrip!.json), JSON.parse(JSON.stringify(pcData)));
});

/* ==========================================================================
   Item 11 — Preparação para sincronização futura (id, updatedAt, deletedAt)
   ========================================================================== */

test('Item 11: migração de sync cria cópia de segurança antes, cancela se backup falhar e não perde dados', async () => {
  const legacy: Data = {
    ...emptyData(),
    subjects: [
      {
        id: 'subj-1',
        name: 'Direito Constitucional',
        ink: 'fire',
        weight: 2,
        topics: [{ id: 'top-1', name: 'Direitos Fundamentais', done: true, doneAt: 1700001000000 }],
      } as Subject,
    ],
    tasks: [
      { id: 'task-1', title: 'Revisar art. 5º', done: false, createdAt: 1700002000000 } as Task,
    ],
    flashcards: [
      {
        id: 'card-1',
        deck: 'Constitucional',
        type: 'basic',
        front: 'Frente',
        back: 'Verso',
        state: 'new',
        due: 1700003000000,
        interval: 0,
        reps: 0,
        lapses: 0,
        createdAt: 1700003000000,
      } as Flashcard,
    ],
  };

  assert.equal(needsSyncMigration(legacy), true);

  // Caso 1: se a cópia de segurança falhar, não altera os dados
  const failed = await migrateDataForSync(legacy, {
    createBackup: async () => false,
  });
  assert.equal(failed.migrated, false);
  assert.equal(failed.backupCreated, false);
  assert.equal(failed.data, legacy);

  // Caso 2: cópia de segurança criada com sucesso ANTES de migrar
  let backupSnapshot: Data | null = null;
  const fixedNow = 1750000000000;
  const ok = await migrateDataForSync(legacy, {
    now: fixedNow,
    createBackup: async (snap) => {
      backupSnapshot = snap;
      // Garante que o snapshot capturado é anterior à migração
      assert.equal(snap.syncSchemaVersion, undefined);
      return true;
    },
  });

  assert.equal(ok.migrated, true);
  assert.equal(ok.backupCreated, true);
  assert.ok(backupSnapshot !== null);
  assert.equal(ok.data.syncSchemaVersion, CURRENT_SYNC_SCHEMA_VERSION);
  assert.equal(needsSyncMigration(ok.data), false);

  // Todos os itens têm id, updatedAt válido e deletedAt: null, preservando todos os campos originais
  const subj = ok.data.subjects[0];
  assert.equal(subj.id, 'subj-1');
  assert.equal(subj.name, 'Direito Constitucional');
  assert.equal(subj.updatedAt, fixedNow);
  assert.equal(subj.deletedAt, null);

  const top = subj.topics[0];
  assert.equal(top.id, 'top-1');
  assert.equal(top.done, true);
  assert.equal(top.updatedAt, 1700001000000);
  assert.equal(top.deletedAt, null);

  const task = ok.data.tasks[0];
  assert.equal(task.id, 'task-1');
  assert.equal(task.title, 'Revisar art. 5º');
  assert.equal(task.updatedAt, 1700002000000);
  assert.equal(task.deletedAt, null);

  const card = ok.data.flashcards![0];
  assert.equal(card.id, 'card-1');
  assert.equal(card.updatedAt, 1700003000000);
  assert.equal(card.deletedAt, null);
});

test('Item 11: stampSyncChanges atualiza updatedAt em edições, grava tombstone em exclusões e limpa ao restaurar', async () => {
  const baseRes = await migrateDataForSync(
    {
      ...emptyData(),
      subjects: [
        {
          id: 's1',
          name: 'Informática',
          ink: 'water',
          weight: 1,
          topics: [{ id: 't1', name: 'Redes', done: false }],
        } as Subject,
      ],
      tasks: [{ id: 'tk1', title: 'Fazer simulado', done: false, createdAt: 1700000000000 } as Task],
    },
    { now: 1700000000000, createBackup: () => true },
  );

  const t1 = 1710000000000;
  const edited = stampSyncChanges(
    baseRes.data,
    {
      ...baseRes.data,
      tasks: [{ ...baseRes.data.tasks[0], title: 'Fazer simulado completo' }],
    },
    t1,
  );
  assert.equal(edited.tasks[0].updatedAt, t1);
  assert.equal(edited.tasks[0].deletedAt, null);
  assert.equal(edited.syncTombstones?.length ?? 0, 0);

  // Excluir a tarefa e a matéria (com assunto filho) gera marcas de exclusão
  const t2 = 1720000000000;
  const deleted = stampSyncChanges(
    edited,
    {
      ...edited,
      tasks: [],
      subjects: [],
    },
    t2,
  );
  const tombKeys = new Set((deleted.syncTombstones || []).map((tb) => `${tb.entity}:${tb.id}`));
  assert.ok(tombKeys.has('task:tk1'));
  assert.ok(tombKeys.has('subject:s1'));
  assert.ok(tombKeys.has('topic:t1'));
  for (const tb of deleted.syncTombstones || []) {
    assert.equal(tb.deletedAt, t2);
    assert.equal(tb.updatedAt, t2);
  }

  // Restaurar a tarefa limpa o tombstone dela e marca deletedAt: null
  const t3 = 1730000000000;
  const restored = stampSyncChanges(
    deleted,
    {
      ...deleted,
      tasks: [{ ...edited.tasks[0] }],
    },
    t3,
  );
  assert.equal(restored.tasks[0].deletedAt, null);
  assert.equal(restored.tasks[0].updatedAt, t3);
  const restoredKeys = new Set((restored.syncTombstones || []).map((tb) => `${tb.entity}:${tb.id}`));
  assert.equal(restoredKeys.has('task:tk1'), false);
  assert.equal(restoredKeys.has('subject:s1'), true);
});

/* ==========================================================================
   v1.1.87 — Correções da versão celular e segurança do backup pré-migração
   ========================================================================== */

test('v1.1.87 Item 14: abrir o app 3 vezes com flashcardLogs do JSONL migra só na 1ª e nunca sobrescreve o backup pré-migração', async () => {
  const legacyData: Data = {
    ...emptyData(),
    subjects: [
      {
        id: 'subj-orig',
        name: 'Direito Penal',
        ink: 'fire',
        weight: 2,
        topics: [{ id: 'top-orig', title: 'Aplicação da Lei Penal', done: true, doneAt: 1700000500000 }],
      } as Subject,
    ],
    tasks: [
      { id: 'task-orig', title: 'Resolver questões da banca', done: false, createdAt: 1700000600000 } as Task,
    ],
    flashcards: [
      {
        id: 'fc-orig',
        deck: 'Penal',
        kind: 'basic',
        front: 'Anterioridade',
        back: 'Art. 5º, XXXIX',
        state: 'review',
        due: 1700000700000,
        interval: 4,
        reps: 2,
        lapses: 0,
        createdAt: 1700000700000,
      } as Flashcard,
    ],
  };

  // Logs carregados de flashcard-logs.jsonl sem updatedAt/deletedAt (como no app real)
  const rawLogsJsonl =
    JSON.stringify({ id: 'log-a', cardId: 'fc-orig', rating: 3, at: 1700000800000 }) +
    '\n' +
    JSON.stringify({ id: 'log-b', cardId: 'fc-orig', rating: 4, at: 1700000900000 }) +
    '\n';

  const backend = createMemoryWebDbBackend();
  const storage = createWebStorage(backend, { storage: createMockStorage() });
  await storage.saveMainData(legacyData);
  await storage.saveFlashcardLogsRaw(rawLogsJsonl);

  let migrationsExecuted = 0;
  let originalBackupSerialized = '';

  // Simula o ciclo de inicialização de store.init() 3 vezes seguidas
  for (let boot = 1; boot <= 3; boot++) {
    const diskMain = (await storage.loadMainData()) as Data;
    const logsRaw = await storage.loadFlashcardLogsRaw();
    const parsedLogs = logsRaw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line));

    const hydrated: Data = {
      ...emptyData(),
      ...diskMain,
      flashcardLogs: parsedLogs,
    };

    if (needsSyncMigration(hydrated)) {
      migrationsExecuted++;
      const res = await migrateDataForSync(hydrated, {
        now: 1760000000000 + boot * 1000,
        createBackup: (snap) => storage.savePreMigrationBackup('pre-sync-v1', snap),
      });
      assert.equal(res.migrated, true);
      assert.equal(res.backupCreated, true);
      // Persiste como stripLogsForDisk faz (sem flashcardLogs no JSON principal)
      await storage.saveMainData({ ...res.data, flashcardLogs: [] });
    }

    const currentBackup = await storage.loadPreMigrationBackup('pre-sync-v1');
    assert.ok(currentBackup, `Backup pré-migração deve existir após a abertura ${boot}`);

    if (boot === 1) {
      originalBackupSerialized = JSON.stringify(currentBackup);
      assert.equal((currentBackup as Data).syncSchemaVersion, undefined);
      assert.equal((currentBackup as Data).subjects[0].name, 'Direito Penal');
    } else {
      assert.equal(
        JSON.stringify(currentBackup),
        originalBackupSerialized,
        `Backup pré-migração não pode mudar na abertura ${boot}`,
      );
    }
  }

  assert.equal(migrationsExecuted, 1, 'Migração deve rodar apenas na primeira abertura');

  // Mesmo uma chamada direta posterior para savePreMigrationBackup nunca pode sobrescrever o backup existente
  const overwriteAttempt = await storage.savePreMigrationBackup('pre-sync-v1', {
    ...emptyData(),
    syncSchemaVersion: CURRENT_SYNC_SCHEMA_VERSION,
    subjects: [],
  });
  assert.equal(overwriteAttempt, true);
  assert.equal(
    JSON.stringify(await storage.loadPreMigrationBackup('pre-sync-v1')),
    originalBackupSerialized,
    'savePreMigrationBackup nunca deve sobrescrever um backup já gravado',
  );
});

test('v1.1.87 Item 2: toda classe referenciada em src/styles/mobile.css existe em algum .tsx de src/', () => {
  const rootDir = process.cwd();
  const mobileCssPath = path.join(rootDir, 'src', 'styles', 'mobile.css');
  const cssRaw = fs.readFileSync(mobileCssPath, 'utf8');

  // Remove comentários e strings literais para inspecionar apenas seletores CSS reais
  const cssNoComments = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');

  // Extrai todas as partes de seletor (antes de '{', fora de blocos de declarações)
  const selectors: string[] = [];
  let depth = 0;
  let buf = '';
  for (let i = 0; i < cssNoComments.length; i++) {
    const ch = cssNoComments[i];
    if (ch === '{') {
      if (depth === 0) {
        const trimmed = buf.trim();
        if (trimmed && !trimmed.startsWith('@')) {
          selectors.push(trimmed);
        }
      }
      depth++;
      buf = '';
    } else if (ch === '}') {
      depth = Math.max(0, depth - 1);
      buf = '';
    } else if (depth === 0) {
      buf += ch;
    }
  }

  const cssClasses = new Set<string>();
  for (const sel of selectors) {
    // Remove atributos [ ... ] para não confundir valores dentro de colchetes
    const cleanSel = sel.replace(/\[[^\]]*\]/g, '');
    for (const m of cleanSel.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
      cssClasses.add(m[1]);
    }
  }
  assert.ok(cssClasses.size > 0, 'mobile.css deve conter classes CSS');

  // Coleta todo o conteúdo de src/**/*.tsx
  const tsxFiles: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.tsx')) tsxFiles.push(full);
    }
  };
  walk(path.join(rootDir, 'src'));
  assert.ok(tsxFiles.length > 0, 'Deve encontrar arquivos .tsx em src/');

  const allTsxText = tsxFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

  const missing: string[] = [];
  for (const cls of [...cssClasses].sort()) {
    const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![a-zA-Z0-9_-])${escaped}(?![a-zA-Z0-9_-])`);
    if (!re.test(allTsxText)) {
      missing.push(cls);
    }
  }

  assert.deepEqual(
    missing,
    [],
    `Classes em src/styles/mobile.css não encontradas em nenhum .tsx de src/: ${missing.join(', ')}`,
  );
});

