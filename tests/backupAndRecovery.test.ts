import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  buildBackupZip,
  collectPdfEntriesForBackup,
  executeBackupRestore,
  formatBackupDateBr,
  isWeeklyBackupDue,
  unpackBackupZip,
  WEEKLY_BACKUP_INTERVAL_MS,
} from '../src/lib/backup';

const require = createRequire(import.meta.url);
const dataStorage = require('../electron/dataStorage.cjs');

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X2sAAAAASUVORK5CYII=',
  'base64',
);
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BYTES.toString('base64')}`;

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('cópias automáticas diárias e recuperação segura de vertice-data.json (itens 2 e 3)', () => {
  it('cria cópia diária antes da primeira gravação do dia e mantém somente as 14 mais recentes', () => {
    const dir = makeTempDir('vertice-daily-');
    try {
      const dataFile = path.join(dir, 'vertice-data.json');
      fs.writeFileSync(dataFile, JSON.stringify({ version: 1, subjects: [{ id: 's1', name: 'Física' }] }));

      for (let day = 1; day <= 17; day++) {
        const dt = new Date(2026, 3, day, 10, 0, 0);
        const res = dataStorage.ensureDailyBackup(dir, dt, 14);
        assert.equal(res.created, true);
      }

      // Segunda gravação no mesmo dia não sobrescreve a cópia já criada
      const sameDayRes = dataStorage.ensureDailyBackup(dir, new Date(2026, 3, 17, 22, 0, 0), 14);
      assert.equal(sameDayRes.created, false);
      assert.equal(sameDayRes.reason, 'already-exists');

      const backups = dataStorage.listDailyBackups(dir);
      assert.equal(backups.length, 14);
      assert.equal(backups[0].date, '2026-04-17');
      assert.equal(backups[backups.length - 1].date, '2026-04-04');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('diferencia arquivo ausente (missing) de erro de leitura', async () => {
    const dir = makeTempDir('vertice-missing-');
    try {
      const res = await dataStorage.loadDataFile(dir, { retries: 3, retryDelayMs: 0 });
      assert.equal(res.status, 'missing');
      assert.equal(res.attempts, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tenta novamente até 3 vezes em falhas transitórias de leitura antes de desistir', async () => {
    const dir = makeTempDir('vertice-retry-');
    try {
      let calls = 0;
      const validJson = JSON.stringify({ version: 1, subjects: [{ id: 's1', name: 'Português' }] });
      const res = await dataStorage.loadDataFile(dir, {
        retries: 3,
        retryDelayMs: 0,
        readFileImpl: () => {
          calls++;
          if (calls <= 3) {
            const err: any = new Error('EBUSY: resource busy or locked');
            err.code = 'EBUSY';
            throw err;
          }
          return validJson;
        },
      });
      assert.equal(calls, 4); // 1 tentativa inicial + 3 novas tentativas
      assert.equal(res.status, 'ok');
      assert.equal(res.attempts, 4);
      assert.equal(res.data.subjects[0].name, 'Português');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('abre a cópia boa mais recente após 3 falhas sem alterar o arquivo original', async () => {
    const dir = makeTempDir('vertice-recover-');
    try {
      const originalRaw = '{corrompido-sem-fechar';
      const dataFile = path.join(dir, 'vertice-data.json');
      const backupsDir = path.join(dir, 'backups');
      fs.mkdirSync(backupsDir, { recursive: true });
      fs.writeFileSync(dataFile, originalRaw, 'utf8');

      // Cópia mais recente corrompida deve ser pulada em favor da anterior válida
      fs.writeFileSync(path.join(backupsDir, 'vertice-data-2026-04-16.json'), 'not-json', 'utf8');
      fs.writeFileSync(
        path.join(backupsDir, 'vertice-data-2026-04-15.json'),
        JSON.stringify({ version: 1, subjects: [{ id: 's2', name: 'Direito' }] }),
        'utf8',
      );
      fs.writeFileSync(
        path.join(backupsDir, 'vertice-data-2026-04-14.json'),
        JSON.stringify({ version: 1, subjects: [{ id: 's3', name: 'Antiga' }] }),
        'utf8',
      );

      let readAttempts = 0;
      const res = await dataStorage.loadDataFile(dir, {
        retries: 3,
        retryDelayMs: 0,
        readFileImpl: (p: string) => {
          readAttempts++;
          return fs.readFileSync(p, 'utf8');
        },
      });

      assert.equal(readAttempts, 4);
      assert.equal(res.status, 'recovered');
      assert.equal(res.backupDate, '2026-04-15');
      assert.equal(formatBackupDateBr(res.backupDate), '15/04/2026');
      assert.equal(res.data.subjects[0].name, 'Direito');
      // Arquivo original continua intacto
      assert.equal(fs.readFileSync(dataFile, 'utf8'), originalRaw);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('retorna erro quando nem o original nem nenhuma cópia servem, mantendo o original intocado', async () => {
    const dir = makeTempDir('vertice-err-');
    try {
      const originalRaw = '{"subjects": quebrado';
      const dataFile = path.join(dir, 'vertice-data.json');
      const backupsDir = path.join(dir, 'backups');
      fs.mkdirSync(backupsDir, { recursive: true });
      fs.writeFileSync(dataFile, originalRaw, 'utf8');
      fs.writeFileSync(path.join(backupsDir, 'vertice-data-2026-04-15.json'), '{ruim', 'utf8');

      const res = await dataStorage.loadDataFile(dir, { retries: 3, retryDelayMs: 0 });
      assert.equal(res.status, 'error');
      assert.equal(res.attempts, 4);
      assert.ok(res.error);
      assert.equal(fs.readFileSync(dataFile, 'utf8'), originalRaw);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('backup .zip com anotações de PDF e sem limite de 150 imagens (itens 4 e 6)', () => {
  it('carrega mais de 150 imagens em loadAllSummaryAssets e reporta arquivos ignorados', () => {
    const dir = makeTempDir('vertice-assets-');
    try {
      const sum1 = path.join(dir, 'resumo1');
      const sum2 = path.join(dir, 'resumo2');
      fs.mkdirSync(sum1, { recursive: true });
      fs.mkdirSync(sum2, { recursive: true });

      for (let i = 1; i <= 100; i++) {
        fs.writeFileSync(path.join(sum1, `img-${i}.png`), TINY_PNG_BYTES);
      }
      for (let i = 1; i <= 65; i++) {
        fs.writeFileSync(path.join(sum2, `img-${i}.png`), TINY_PNG_BYTES);
      }
      // Arquivo com extensão não suportada deve ser avisado em skipped
      fs.writeFileSync(path.join(sum1, 'extra.txt'), 'nao e imagem', 'utf8');

      const res = dataStorage.loadAllSummaryAssets(dir);
      const totalLoaded =
        Object.keys(res.assets.resumo1 || {}).length +
        Object.keys(res.assets.resumo2 || {}).length;
      assert.equal(totalLoaded, 165);
      assert.equal(res.skipped.length, 1);
      assert.match(res.skipped[0], /extra\.txt/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('inclui anotações dos PDFs (caminho, nome e notas) e mais de 150 imagens no .zip e restaura tudo', async () => {
    const dir = makeTempDir('vertice-zip-');
    try {
      const srcNotesDir = path.join(dir, 'src-notes');
      const dstNotesDir = path.join(dir, 'dst-notes');
      const dstAssetsDir = path.join(dir, 'dst-assets');
      fs.mkdirSync(srcNotesDir, { recursive: true });

      const pdfPath = path.join(dir, 'Apostila Fisica.pdf');
      const sampleNotes = [
        { id: 'n1', page: 3, text: 'Revisar 2a lei de Newton', color: 'amber' },
        { id: 'n2', page: 8, text: 'Fórmula de Torricelli', color: 'fire' },
      ];
      const noteFile = path.join(srcNotesDir, dataStorage.pdfKeyFor(pdfPath) + '.json');
      fs.writeFileSync(noteFile, JSON.stringify(sampleNotes), 'utf8');

      const badPdfPath = path.join(dir, 'Corrompido.pdf');
      fs.writeFileSync(path.join(srcNotesDir, dataStorage.pdfKeyFor(badPdfPath) + '.json'), '{invalido', 'utf8');

      const pdfList = collectPdfEntriesForBackup({
        pdfs: [
          { id: 'p1', path: pdfPath, name: 'Apostila Fisica', pages: 12, lastPage: 3, addedAt: 1, openedAt: 1 },
          { id: 'p2', path: badPdfPath, name: 'Corrompido', pages: 2, lastPage: 1, addedAt: 1, openedAt: 1 },
        ],
        trash: [],
      });

      const loadedNotes = dataStorage.loadAllPdfNotes(srcNotesDir, pdfList);
      assert.equal(loadedNotes.entries.length, 1);
      assert.equal(loadedNotes.entries[0].path, pdfPath);
      assert.equal(loadedNotes.entries[0].fileName, 'Apostila Fisica.pdf');
      assert.deepEqual(loadedNotes.entries[0].notes, sampleNotes);
      assert.equal(loadedNotes.skipped.length, 1);

      const allAssets: Record<string, Record<string, string>> = { sumA: {} };
      for (let i = 1; i <= 160; i++) {
        allAssets.sumA[`imagens/foto-${i}.png`] = TINY_PNG_DATA_URL;
      }

      const dataJson = JSON.stringify({ version: 1, subjects: [{ id: 's1', name: 'Física', topics: [] }] });
      const built = await buildBackupZip(dataJson, allAssets, { 'vertice-pref': '1' }, loadedNotes.entries);
      assert.equal(built.skipped.length, 0);

      const unpacked = await unpackBackupZip(built.bytes);
      assert.ok(unpacked);
      assert.equal(Object.keys(unpacked.allAssets.sumA || {}).length, 160);
      assert.equal(unpacked.pdfNotes.length, 1);
      assert.equal(unpacked.pdfNotes[0].path, pdfPath);
      assert.equal(unpacked.pdfNotes[0].fileName, 'Apostila Fisica.pdf');
      assert.deepEqual(unpacked.pdfNotes[0].notes, sampleNotes);
      assert.equal(unpacked.localPrefs?.['vertice-pref'], '1');

      const restoredNotes = dataStorage.restoreAllPdfNotes(dstNotesDir, unpacked.pdfNotes);
      assert.equal(restoredNotes.ok, true);
      assert.equal(restoredNotes.restoredCount, 1);
      const writtenNoteFile = path.join(dstNotesDir, dataStorage.pdfKeyFor(pdfPath) + '.json');
      assert.deepEqual(JSON.parse(fs.readFileSync(writtenNoteFile, 'utf8')), sampleNotes);

      const restoredAssets = dataStorage.restoreAllSummaryAssets(dstAssetsDir, unpacked.allAssets);
      assert.equal(restoredAssets.ok, true);
      assert.equal(restoredAssets.skipped.length, 0);
      assert.equal(fs.readdirSync(path.join(dstAssetsDir, 'sumA', 'imagens')).length, 160);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('grava backup automático semanal e mantém somente os 8 mais recentes', () => {
    const dir = makeTempDir('vertice-weekly-');
    try {
      for (let i = 1; i <= 10; i++) {
        const res = dataStorage.writeWeeklyAutoBackup(dir, new Uint8Array([1, 2, 3, i]), {
          maxKeep: 8,
          now: new Date(2026, 2, i, 12, 0, 0),
        });
        assert.equal(res.ok, true);
      }
      const files = fs.readdirSync(dir).filter((f) => dataStorage.WEEKLY_BACKUP_RE.test(f)).sort();
      assert.equal(files.length, 8);
      assert.equal(files[0], 'vertice-backup-auto-2026-03-03.zip');
      assert.equal(files[files.length - 1], 'vertice-backup-auto-2026-03-10.zip');

      const now = 1_700_000_000_000;
      assert.equal(isWeeklyBackupDue({ autoBackupEnabled: false, autoBackupDir: dir }, now), false);
      assert.equal(isWeeklyBackupDue({ autoBackupEnabled: true, autoBackupDir: '' }, now), false);
      assert.equal(isWeeklyBackupDue({ autoBackupEnabled: true, autoBackupDir: dir }, now), true);
      assert.equal(
        isWeeklyBackupDue({ autoBackupEnabled: true, autoBackupDir: dir, autoBackupLastAt: now - WEEKLY_BACKUP_INTERVAL_MS + 1000 }, now),
        false,
      );
      assert.equal(
        isWeeklyBackupDue({ autoBackupEnabled: true, autoBackupDir: dir, autoBackupLastAt: now - WEEKLY_BACKUP_INTERVAL_MS }, now),
        true,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('restauração de backup só escreve após confirmação (item 5)', () => {
  it('cancelar a confirmação não grava imagens, anotações de PDF, preferências nem dados', async () => {
    let extrasApplied = 0;
    let dataReplaced = 0;
    let storageReloaded = 0;

    const prepared = {
      json: JSON.stringify({ version: 1, subjects: [{ id: 's1', name: 'Biologia', topics: [] }] }),
      allAssets: { sum1: { 'img.png': TINY_PNG_DATA_URL } },
      pdfNotes: [{ path: 'C:\\estudos\\doc.pdf', fileName: 'doc.pdf', notes: [{ page: 1, text: 'oi' }] }],
      localPrefs: { 'vertice-web-v1': '{"tabs":[]}' },
      skipped: [],
    };

    const outcome = await executeBackupRestore(prepared, {
      confirm: async () => false,
      applyExtras: async () => {
        extrasApplied++;
        return { skipped: [] };
      },
      replaceData: () => {
        dataReplaced++;
      },
      reloadStorage: () => {
        storageReloaded++;
      },
    });

    assert.equal(outcome.status, 'canceled');
    assert.equal(extrasApplied, 0);
    assert.equal(dataReplaced, 0);
    assert.equal(storageReloaded, 0);
  });

  it('ao confirmar, aplica imagens, anotações, preferências e dados e devolve avisos de itens ignorados', async () => {
    const events: string[] = [];
    const prepared = {
      json: JSON.stringify({ version: 1, subjects: [{ id: 's1', name: 'Química', topics: [] }] }),
      allAssets: { sum1: { 'img.png': TINY_PNG_DATA_URL } },
      pdfNotes: [{ path: 'C:\\estudos\\doc.pdf', fileName: 'doc.pdf', notes: [{ page: 2, text: 'nota' }] }],
      localPrefs: { 'vertice-pref': 'ok' },
      skipped: ['resumos/sum1/ruim.txt: formato não suportado'],
    };

    const outcome = await executeBackupRestore(prepared, {
      confirm: async () => {
        events.push('confirm');
        return true;
      },
      applyExtras: async (p) => {
        events.push(`extras:${Object.keys(p.allAssets).length}:${p.pdfNotes.length}`);
        return { skipped: ['resumos/sum1/falha.png: erro'] };
      },
      replaceData: (parsed) => {
        events.push(`replace:${(parsed as any).subjects[0].name}`);
      },
      reloadStorage: () => {
        events.push('reload');
      },
    });

    assert.equal(outcome.status, 'restored');
    assert.deepEqual(events, ['confirm', 'extras:1:1', 'replace:Química', 'reload']);
    if (outcome.status === 'restored') {
      assert.equal(outcome.skipped.length, 2);
    }
  });

  it('rejeita arquivo inválido sem pedir confirmação nem gravar nada', async () => {
    let confirmCalls = 0;
    let applyCalls = 0;

    const outcome = await executeBackupRestore(
      { json: '{"nao": "e-backup"}', allAssets: {}, pdfNotes: [], skipped: [] },
      {
        confirm: async () => {
          confirmCalls++;
          return true;
        },
        applyExtras: async () => {
          applyCalls++;
          return { skipped: [] };
        },
        replaceData: () => {
          applyCalls++;
        },
      },
    );

    assert.equal(outcome.status, 'invalid');
    assert.equal(confirmCalls, 0);
    assert.equal(applyCalls, 0);
  });
});
