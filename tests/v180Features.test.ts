import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import JSZip from 'jszip';
import initSqlJs from 'sql.js';
import { buildBackupZip, unpackBackupZip } from '../src/lib/backup';
import {
  DEFAULT_FLASHCARD_SETTINGS,
  createInitialFlashcardFields,
  parseLearningStepsDetailed,
  scheduleCard,
} from '../src/lib/fsrs';
import { parseApkgFile } from '../src/lib/apkg';
import { useStore } from '../src/lib/store';
import { emptyData } from '../src/lib/demo';

const memStorage = new Map<string, string>();
if (typeof (globalThis as any).localStorage === 'undefined') {
  (globalThis as any).localStorage = {
    get length() { return memStorage.size; },
    key(i: number) { return Array.from(memStorage.keys())[i] ?? null; },
    getItem(k: string) { return memStorage.has(k) ? memStorage.get(k)! : null; },
    setItem(k: string, v: string) { memStorage.set(k, String(v)); },
    removeItem(k: string) { memStorage.delete(k); },
    clear() { memStorage.clear(); },
  };
}

const require = createRequire(import.meta.url);
const dataStorage = require('../electron/dataStorage.cjs');
const updater = require('../electron/updater.cjs');

const ONE_PIXEL_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const ONE_PIXEL_PNG_DATA_URL = `data:image/png;base64,${ONE_PIXEL_PNG_B64}`;

describe('v1.1.80: histórico sem limite, imagens por hash, lixeira, .apkg, passos e SHA-256', () => {
  it('grava mais de 5.000 registros de revisão em arquivo append-only sem corte, suporta exclusão por tombstone e inclui no .zip', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertice-logs-'));
    try {
      const total = 5250;
      for (let i = 0; i < total; i++) {
        dataStorage.appendFlashcardLog(dir, {
          id: `log-${i}`,
          cardId: `card-${i % 10}`,
          at: 1_700_000_000_000 + i * 1000,
          rating: 3,
          prevState: 'review',
          nextState: 'review',
          scheduledDays: 4,
          deckId: 's1',
        });
      }
      dataStorage.appendFlashcardLogDelete(dir, 'log-10');

      const { logs: loaded, raw } = dataStorage.readFlashcardLogs(dir);
      assert.equal(loaded.length, total - 1);
      assert.equal(loaded.some((l: any) => l.id === 'log-10'), false);
      assert.equal(loaded[0].id, 'log-0');
      assert.equal(loaded[loaded.length - 1].id, `log-${total - 1}`);
      assert.ok(raw.includes('log-5249'));

      const { bytes } = await buildBackupZip(
        JSON.stringify({ version: 1, subjects: [] }),
        {},
        undefined,
        undefined,
        { flashcardLogsRaw: raw },
      );
      const unpacked = await unpackBackupZip(bytes);
      assert.ok(unpacked);
      assert.equal(unpacked.flashcardLogsRaw, raw);

      const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'vertice-logs-restore-'));
      try {
        dataStorage.replaceFlashcardLogs(dir2, unpacked.flashcardLogsRaw || '');
        const { logs: restored } = dataStorage.readFlashcardLogs(dir2);
        assert.equal(restored.length, total - 1);
      } finally {
        fs.rmSync(dir2, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('salva imagens de flashcards por conteúdo (hash), cria cópia de segurança antes de migrar e inclui no backup .zip', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertice-fcimg-'));
    try {
      const dataFile = path.join(dir, 'vertice-data.json');
      const initial = {
        version: 1,
        flashcards: [
          {
            id: 'fc1',
            kind: 'basic',
            front: `<p>Veja <img src="${ONE_PIXEL_PNG_DATA_URL}" alt="a" /></p>`,
            back: `<img src="${ONE_PIXEL_PNG_DATA_URL}" alt="b" />`,
            extra: '',
            tags: [],
          },
          {
            id: 'fc2',
            kind: 'occlusion',
            front: '',
            back: '',
            occlusion: {
              image: ONE_PIXEL_PNG_DATA_URL,
              naturalWidth: 1,
              naturalHeight: 1,
              mode: 'hide-all',
              boxes: [],
            },
            tags: [],
          },
        ],
      };
      fs.writeFileSync(dataFile, JSON.stringify(initial), 'utf8');

      const mig = dataStorage.migrateFlashcardImagesInData(dir, initial);
      assert.equal(mig.changed, true);
      assert.equal(mig.migratedCards, 2);
      assert.ok(mig.backupPath && fs.existsSync(mig.backupPath));

      // Mesma imagem referenciada 3x -> 1 único arquivo na pasta flashcards-imagens
      const imagesRes = dataStorage.loadAllFlashcardImages(dataStorage.flashcardImagesDir(dir));
      const imagesMap = imagesRes.images;
      const fileNames = Object.keys(imagesMap);
      assert.equal(fileNames.length, 1);
      assert.match(fileNames[0], /^[0-9a-f]{64}\.png$/);

      const expectedUrl = `vertice-fc-img://img/${fileNames[0]}`;
      assert.ok(mig.data.flashcards[0].front.includes(expectedUrl));
      assert.ok(mig.data.flashcards[0].back.includes(expectedUrl));
      assert.equal(mig.data.flashcards[1].occlusion.image, expectedUrl);

      // Backup e restauração de imagens de flashcards no .zip
      const { bytes } = await buildBackupZip(
        JSON.stringify(mig.data),
        {},
        undefined,
        undefined,
        { flashcardImages: imagesMap },
      );
      const unpacked = await unpackBackupZip(bytes);
      assert.ok(unpacked);
      assert.equal(Object.keys(unpacked.flashcardImages || {}).length, 1);
      assert.equal(unpacked.flashcardImages?.[fileNames[0]], imagesMap[fileNames[0]]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('envia flashcards e questões excluídos para a Lixeira e permite restaurar intactos', () => {
    useStore.setState({
      data: {
        ...emptyData(),
        subjects: [{ id: 's1', name: 'Direito Penal', ink: 'azul', weight: 1, topics: [] }],
      },
      ready: true,
    });

    const [cardId] = useStore.getState().addFlashcard({
      kind: 'basic',
      front: 'Qual o conceito de crime?',
      back: 'Fato típico, ilícito e culpável.',
      subjectId: 's1',
      tags: ['penal'],
    });
    const [qId] = useStore.getState().addQuestions([{
      stem: 'A lei penal retroage para beneficiar o réu.',
      format: 'ce',
      options: [{ id: 'C', text: 'Certo' }, { id: 'E', text: 'Errado' }],
      correctOptionId: 'C',
      subjectId: 's1',
    }]);

    useStore.getState().removeFlashcard(cardId);
    useStore.getState().removeQuestion(qId);

    let st = useStore.getState().data;
    assert.equal((st.flashcards || []).length, 0);
    assert.equal((st.questions || []).length, 0);
    assert.equal((st.trash || []).length, 2);

    const fcTrash = (st.trash || []).find((t) => t.kind === 'flashcard');
    const qTrash = (st.trash || []).find((t) => t.kind === 'question');
    assert.ok(fcTrash);
    assert.ok(qTrash);

    assert.equal(useStore.getState().restoreTrashItem(fcTrash.id), true);
    assert.equal(useStore.getState().restoreTrashItem(qTrash.id), true);

    st = useStore.getState().data;
    assert.equal((st.flashcards || []).length, 1);
    assert.equal(st.flashcards![0].front, 'Qual o conceito de crime?');
    assert.equal((st.questions || []).length, 1);
    assert.equal(st.questions![0].stem, 'A lei penal retroage para beneficiar o réu.');
    assert.equal((st.trash || []).length, 0);
  });

  it('importa .apkg preservando guid, agendamento (intervalo, vencimento, repetições, lapsos) e atualizando duplicadas sem perder progresso', async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    const colCrt = Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / 1000);
    const decks = JSON.stringify({
      '1': { id: 1, name: 'Default' },
      '10': { id: 10, name: 'Concursos::Física' },
    });
    const models = JSON.stringify({
      '100': {
        id: 100,
        name: 'Basic',
        type: 0,
        flds: [{ name: 'Front', ord: 0 }, { name: 'Back', ord: 1 }],
        tmpls: [{ name: 'Card 1', ord: 0, qfmt: '{{Front}}', afmt: '{{FrontSide}}<hr id=answer>{{Back}}' }],
      },
    });
    db.run('CREATE TABLE col (id INTEGER PRIMARY KEY, crt INTEGER, models TEXT, decks TEXT)');
    db.run('INSERT INTO col VALUES (1, ?, ?, ?)', [colCrt, models, decks]);
    db.run('CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT, mid INTEGER, tags TEXT, flds TEXT)');
    db.run(
      'CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER, ord INTEGER, type INTEGER, queue INTEGER, due INTEGER, ivl INTEGER, factor INTEGER, reps INTEGER, lapses INTEGER, odid INTEGER)',
    );
    db.run('INSERT INTO notes VALUES (1, ?, 100, ?, ?)', ['guid-fis-1', ' fisica ', 'Segunda Lei de Newton?\x1fF = m·a']);
    // Card revisado: type=2 (review), due=50 dias após colCrt, ivl=21 dias, reps=9, lapses=2
    db.run('INSERT INTO cards VALUES (11, 1, 10, 0, 2, 2, 50, 21, 2500, 9, 2, 0)');

    const zip = new JSZip();
    zip.file('collection.anki21', db.export());
    db.close();
    const apkgBytes = await zip.generateAsync({ type: 'uint8array' });

    const parsed = await parseApkgFile(apkgBytes);
    assert.equal(parsed.cards.length, 1);
    assert.equal(parsed.hasScheduling, true);
    assert.equal(parsed.cards[0].guid, 'guid-fis-1');
    assert.ok(parsed.cards[0].scheduling);
    assert.equal(parsed.cards[0].scheduling!.state, 'review');
    assert.equal(parsed.cards[0].scheduling!.scheduledDays, 21);
    assert.equal(parsed.cards[0].scheduling!.reps, 9);
    assert.equal(parsed.cards[0].scheduling!.lapses, 2);
    assert.equal(parsed.cards[0].scheduling!.dueAt, (colCrt + 50 * 86400) * 1000);

    // Importar na store com agendamento
    useStore.setState({ data: emptyData(), ready: true });
    const r1 = useStore.getState().importFlashcardsBatch(
      [
        {
          guid: parsed.cards[0].guid,
          kind: parsed.cards[0].kind,
          front: parsed.cards[0].front,
          back: parsed.cards[0].back,
          tags: parsed.cards[0].tags,
          scheduling: parsed.cards[0].scheduling,
        },
      ],
      { duplicateMode: 'update', importScheduling: true },
    );
    assert.equal(r1.created, 1);
    const saved1 = useStore.getState().data.flashcards![0];
    assert.equal(saved1.guid, 'guid-fis-1');
    assert.equal(saved1.state, 'review');
    assert.equal(saved1.scheduledDays, 21);
    assert.equal(saved1.reps, 9);
    assert.equal(saved1.lapses, 2);

    // Reimportar mesmo guid com texto atualizado -> mantém progresso (reps=9, lapses=2, scheduledDays=21)
    const r2 = useStore.getState().importFlashcardsBatch(
      [
        {
          guid: 'guid-fis-1',
          kind: 'basic',
          front: 'Segunda Lei de Newton (revisada)?',
          back: 'F = m · a (em N)',
          tags: ['fisica', 'mecanica'],
        },
      ],
      { duplicateMode: 'update', importScheduling: false },
    );
    assert.equal(r2.created, 0);
    assert.equal(r2.updated, 1);
    const saved2 = useStore.getState().data.flashcards![0];
    assert.equal(saved2.front, 'Segunda Lei de Newton (revisada)?');
    assert.equal(saved2.reps, 9);
    assert.equal(saved2.lapses, 2);
    assert.equal(saved2.scheduledDays, 21);

    // Reimportar mesmo guid em modo 'skip' -> pula sem alterar
    const r3 = useStore.getState().importFlashcardsBatch(
      [
        {
          guid: 'guid-fis-1',
          kind: 'basic',
          front: 'Outro texto',
          back: 'Outra resposta',
        },
      ],
      { duplicateMode: 'skip', importScheduling: false },
    );
    assert.equal(r3.skipped, 1);
    assert.equal(useStore.getState().data.flashcards![0].front, 'Segunda Lei de Newton (revisada)?');
  });

  it('aceita passos de aprendizagem com m, h e d, rejeita inválidos e agenda passo em dias corretamente', () => {
    const ok = parseLearningStepsDetailed('10m 2h 1d');
    assert.equal(ok.valid, true);
    assert.deepEqual(ok.minutes, [10, 120, 1440]);
    assert.equal(ok.normalized, '10m 2h 1d');

    const bad = parseLearningStepsDetailed('10m abc 5x');
    assert.equal(bad.valid, false);
    assert.ok(bad.error);

    const now = new Date(2026, 4, 10, 10, 0, 0).getTime();
    const card = {
      id: 'c-step',
      kind: 'basic' as const,
      front: 'P',
      back: 'R',
      tags: [],
      ...createInitialFlashcardFields(now),
    };
    const settings = { ...DEFAULT_FLASHCARD_SETTINGS, learningSteps: '10m 1d' };
    const afterFirst = scheduleCard(card, 3, now, settings);
    assert.equal(afterFirst.state, 'learning');
    assert.equal(afterFirst.step, 1);
    // Passo 1d agenda para o dia seguinte (alinhado ao início do dia)
    const dueDate = new Date(afterFirst.dueAt);
    assert.equal(dueDate.getDate(), 11);
  });

  it('valida SHA-256 do instalador antes de instalar e recusa hash divergente', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertice-sha-'));
    try {
      const exePath = path.join(dir, 'Vertice-Setup-1.1.80.exe');
      fs.writeFileSync(exePath, Buffer.from('instalador-vertice-teste'));

      const realHash = await updater.computeFileSha256(exePath);
      assert.match(realHash, /^[0-9a-f]{64}$/);
      assert.equal(
        updater.parseSha256Text(`${realHash}  Vertice-Setup-1.1.80.exe\n`, 'Vertice-Setup-1.1.80.exe'),
        realHash,
      );

      const okRes = await updater.verifyFileSha256(exePath, realHash);
      assert.equal(okRes.ok, true);

      const badRes = await updater.verifyFileSha256(exePath, '0'.repeat(64));
      assert.equal(badRes.ok, false);
      assert.equal(badRes.actual, realHash);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('localiza PDF movido atualizando o caminho e levando as anotações junto', async () => {
    const oldPath = 'C:\\Estudos\\antigo.pdf';
    const newPath = 'C:\\Estudos\\Movido\\novo.pdf';
    localStorage.setItem('vertice-pdf:' + oldPath, JSON.stringify([{ id: 'n1', page: 2, kind: 'hl', color: '#ff0', rects: [] }]));

    useStore.setState({
      data: {
        ...emptyData(),
        pdfs: [{ id: 'pdf1', name: 'antigo.pdf', path: oldPath, addedAt: Date.now(), pages: 10, lastPage: 2, notes: 1 }],
      },
      ready: true,
    });

    const ok = await useStore.getState().relocatePdf('pdf1', newPath);
    assert.equal(ok, true);
    const updated = useStore.getState().data.pdfs!.find((p) => p.id === 'pdf1');
    assert.equal(updated?.path, newPath);
    assert.equal(updated?.notes, 1);
    const migrated = JSON.parse(localStorage.getItem('vertice-pdf:' + newPath) || '[]');
    assert.equal(migrated.length, 1);
    assert.equal(migrated[0].id, 'n1');
  });
});
