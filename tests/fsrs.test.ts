import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FLASHCARD_SETTINGS,
  applyBatchTagEdits,
  buildDailyReviewSeries,
  buildDeckHierarchy,
  buildReviewQueue,
  calendarDaysBetween,
  canDropDeck,
  clampFlashcardImageWidth,
  createInitialFlashcardFields,
  createReviewOrderMaps,
  dedupeTags,
  extractClozeIndices,
  extractClozeTerms,
  extractOcclusionGroups,
  flashcardColorVars,
  flashcardImageHtml,
  formatIntervalPt,
  groupFlashcardsForBrowse,
  hasFlashcardContent,
  indexTodayLogsByDeck,
  isBuriedToday,
  isSafeFlashcardImageDataUrl,
  markdownToFlashcardHtml,
  moveDeckInLayout,
  nextIntervalDays,
  normalizeTagPath,
  parseFlashcardImageWidth,
  parseTagInput,
  previewRatings,
  removeClozeCardFromList,
  removeClozeIndexFromHtml,
  removeOcclusionGroupFromData,
  removeTagPathFromList,
  renameTagPathInList,
  renderAllClozesHtml,
  renderClozeHtml,
  renderFlashcardHtml,
  renderInteractiveFlashcardHtml,
  resolveDeckFlashcardSettings,
  resolveFlashcardSettings,
  retrievability,
  sanitizeDeckLayout,
  sanitizeFlashcardHtml,
  sanitizeFlashcardOcclusion,
  scheduleCard,
  stripClozeHighlightFromHtml,
  stripHtmlToText,
  todayCountsForDecks,
  tomorrowKey,
  updateFlashcardImageWidthInHtml,
} from '../src/lib/fsrs';
import { dayKey } from '../src/lib/util';
import { buildFormattedClozeHtml } from '../src/lib/richCloze';
import JSZip from 'jszip';
import initSqlJs from 'sql.js';
import {
  buildAnkiSemanticCss,
  exportFlashcardsToAnkiTxt,
  exportFlashcardsToJson,
  parseAnkiImport,
  parseImportedFlashcards,
  resolveAnkiNoteFields,
} from '../src/lib/ankiTransfer';
import { parseApkgFile } from '../src/lib/apkg';
import {
  buildAutoContextTag,
  detectStudyContextFromWebSignals,
  detectSubjectFromWebSignals,
  hasMatchingAutoTag,
  syncTagTextWithStudyTarget,
} from '../src/lib/studyDetect';
import { unwrapInlineWrappersAroundLists } from '../src/lib/richList';
import type { Flashcard, FlashcardReviewLog, Subject } from '../src/lib/types';

const NOW = new Date(2026, 6, 15, 10, 0, 0).getTime();
const DAY_MS = 24 * 60 * 60 * 1000;

function makeCard(overrides: Partial<Flashcard> = {}): Flashcard {
  return {
    id: 'fc-1',
    kind: 'basic',
    front: 'Qual o prazo da <b>prisão temporária</b>?',
    back: '<b>5 dias</b>, prorrogável por igual período (<i>30 dias</i> em crimes <u>hediondos</u>).',
    subjectId: 'sub-1',
    ...createInitialFlashcardFields(NOW),
    ...overrides,
  };
}

describe('motor FSRS-5 de flashcards', () => {
  it('inicia card novo com passos de aprendizagem e gradua no Fácil', () => {
    const card = makeCard();
    const previews = previewRatings(card, NOW);

    assert.equal(previews[1].state, 'learning');
    assert.equal(previews[2].state, 'learning');
    assert.equal(previews[3].state, 'learning');
    assert.equal(previews[4].state, 'review');

    assert.ok(previews[1].intervalMs < previews[2].intervalMs);
    assert.ok(previews[2].intervalMs < previews[3].intervalMs);
    assert.ok(previews[3].intervalMs < previews[4].intervalMs);
    assert.ok(previews[4].scheduledDays >= 1);
  });

  it('gradua card de aprendizagem para revisão e aplica lapso corretamente', () => {
    const card = makeCard();
    const step1 = scheduleCard(card, 3, NOW);
    assert.equal(step1.state, 'learning');

    const learningCard: Flashcard = {
      ...card,
      state: step1.state,
      dueAt: step1.dueAt,
      stability: step1.stability,
      difficulty: step1.difficulty,
      reps: step1.reps,
      lapses: step1.lapses,
      step: step1.step,
      lastReviewAt: step1.lastReviewAt,
    };

    const graduated = scheduleCard(learningCard, 3, step1.dueAt);
    assert.equal(graduated.state, 'review');
    assert.ok(graduated.scheduledDays >= 1);

    const reviewCard: Flashcard = {
      ...learningCard,
      state: graduated.state,
      dueAt: graduated.dueAt,
      stability: graduated.stability,
      difficulty: graduated.difficulty,
      scheduledDays: graduated.scheduledDays,
      reps: graduated.reps,
      lapses: graduated.lapses,
      step: graduated.step,
      lastReviewAt: graduated.lastReviewAt,
    };

    const afterDue = reviewCard.dueAt + DAY_MS;
    const reviewPreviews = previewRatings(reviewCard, afterDue);
    assert.equal(reviewPreviews[1].state, 'relearning');
    assert.equal(reviewPreviews[1].lapses, 1);
    assert.equal(reviewPreviews[2].state, 'review');
    assert.equal(reviewPreviews[3].state, 'review');
    assert.equal(reviewPreviews[4].state, 'review');

    // Ordenação estrita: Difícil < Bom < Fácil
    assert.ok(reviewPreviews[2].scheduledDays < reviewPreviews[3].scheduledDays);
    assert.ok(reviewPreviews[3].scheduledDays < reviewPreviews[4].scheduledDays);
  });

  it('respeita a retenção desejada no cálculo de intervalo', () => {
    const days90 = nextIntervalDays(10, 0.9);
    const days95 = nextIntervalDays(10, 0.95);
    const days80 = nextIntervalDays(10, 0.8);

    assert.ok(days95 < days90, 'Retenção maior exige intervalos menores');
    assert.ok(days90 < days80, 'Retenção menor permite intervalos maiores');
    assert.ok(retrievability(0, 10) === 1);
    assert.ok(retrievability(10, 10) < 0.95 && retrievability(10, 10) > 0.85);
    assert.equal(formatIntervalPt(10 * 60 * 1000), '10 min');
    assert.equal(formatIntervalPt(3 * DAY_MS), '3 dias');
  });

  it('monta fila respeitando limites diários, suspensos e irmãos enterrados', () => {
    const cards: Flashcard[] = [
      makeCard({ id: 'due-rev', state: 'review', dueAt: NOW - DAY_MS }),
      makeCard({ id: 'future-rev', state: 'review', dueAt: NOW + 3 * DAY_MS }),
      makeCard({ id: 'learn-now', state: 'learning', dueAt: NOW - 60000 }),
      makeCard({ id: 'new-1', state: 'new', createdAt: NOW - 5000 }),
      makeCard({ id: 'new-2', state: 'new', createdAt: NOW - 4000 }),
      makeCard({ id: 'suspended', state: 'new', suspended: true }),
      makeCard({ id: 'buried', state: 'new', buriedUntil: tomorrowKey(NOW) }),
    ];

    const logs: FlashcardReviewLog[] = [
      {
        id: 'log-1',
        cardId: 'prev-new',
        rating: 3,
        prevState: 'new',
        nextState: 'learning',
        scheduledDays: 0,
        reviewedAt: NOW - 30 * 60 * 1000,
      },
    ];

    const breakdown = buildReviewQueue(
      cards,
      logs,
      { ...DEFAULT_FLASHCARD_SETTINGS, dailyNewLimit: 2, dailyReviewLimit: 50 },
      NOW,
    );

    // 1 novo já foi feito hoje, logo só entra 1 novo dos 2 disponíveis
    assert.equal(breakdown.learningCount, 1);
    assert.equal(breakdown.reviewCount, 1);
    assert.equal(breakdown.newCount, 1);
    assert.deepEqual(
      breakdown.queue.map((c) => c.id),
      ['learn-now', 'due-rev', 'new-1'],
    );
  });
});

describe('cloze, sanitização semântica e transferência Anki', () => {
  it('extrai índices de Cloze e renderiza frente/verso corretamente', () => {
    const text = 'A {{c1::<b>Constituição</b>}} prevê {{c2::<i>habeas corpus</i>::remédio}}.';
    assert.deepEqual(extractClozeIndices(text), [1, 2]);

    const frontC2 = renderClozeHtml(text, 2, false);
    assert.ok(frontC2.includes('<b>Constituição</b>'));
    assert.ok(frontC2.includes('[remédio]'));
    assert.ok(!frontC2.includes('habeas corpus'));

    const backC2 = renderClozeHtml(text, 2, true);
    assert.ok(backC2.includes('fc-cloze revealed'));
    assert.ok(backC2.includes('<i>habeas corpus</i>'));
  });

  it('sanitiza HTML removendo scripts e preservando <b>, <i>, <u>', () => {
    const clean = sanitizeFlashcardHtml('<b>ok</b> <i>azul</i> <u>erro</u><script>alert(1)</script>');
    assert.ok(clean.includes('<b>ok</b>'));
    assert.ok(clean.includes('<i>azul</i>'));
    assert.ok(clean.includes('<u>erro</u>'));
    assert.ok(!clean.includes('script'));

    const fromMd = markdownToFlashcardHtml('**negrito** *itálico* __sublinhado__');
    assert.ok(fromMd.includes('<b>negrito</b>'));
    assert.ok(fromMd.includes('<i>itálico</i>'));
    assert.ok(fromMd.includes('<u>sublinhado</u>'));
  });

  it('exporta e reimporta cards no formato TSV do Anki e JSON do Vértice', () => {
    const cards: Flashcard[] = [
      makeCard({
        id: 'c1',
        kind: 'basic',
        front: 'O que é <b>ato vinculado</b>?',
        back: 'Aquele sem <i>margem de escolha</i>, sob pena de <u>nulidade</u>.',
        tags: ['administrativo', 'atos'],
      }),
      makeCard({
        id: 'c2',
        kind: 'cloze',
        noteId: 'n1',
        clozeIndex: 1,
        front: 'Prazo da prescrição quinquenal: {{c1::<b>5 anos</b>}}.',
        back: '',
        extra: 'Decreto 20.910/32',
      }),
    ];

    const subjects = [{ id: 'sub-1', name: 'Direito Administrativo', ink: 'azul' as const, topics: [] }];
    const txt = exportFlashcardsToAnkiTxt(cards, subjects);
    assert.ok(txt.includes('#separator:tab'));
    assert.ok(txt.includes('#html:true'));

    const parsedTxt = parseImportedFlashcards(txt);
    assert.equal(parsedTxt.length, 2);
    assert.equal(parsedTxt[0].kind, 'basic');
    assert.ok(parsedTxt[0].front.includes('<b>ato vinculado</b>'));
    assert.equal(parsedTxt[1].kind, 'cloze');
    assert.ok(parsedTxt[1].front.includes('{{c1::<b>5 anos</b>}}'));

    const json = exportFlashcardsToJson(cards);
    const parsedJson = parseImportedFlashcards(json);
    assert.equal(parsedJson.length, 2);
    assert.equal(parsedJson[1].extra, 'Decreto 20.910/32');

    const css = buildAnkiSemanticCss(DEFAULT_FLASHCARD_SETTINGS);
    assert.ok(css.includes('.card b, .card strong'));
    assert.ok(css.includes('.card i, .card em'));
    assert.ok(css.includes('.card u {'));
  });

  it('importa exportação real do Anki com subbaralhos, GUID, tipo de nota, campos multilinhas e estilos inline', () => {
    const ankiExport = [
      '#separator:tab',
      '#html:true',
      '#guid column:1',
      '#notetype column:2',
      '#deck column:3',
      '#tags column:6',
      'aB3xY9kL1m\tBásico\tCONCURSOS::Combate a incêndio\t"Qual a classe do incêndio em&nbsp;<span style=""font-weight: 700;"">líquidos inflamáveis</span>?\nEx.: gasolina"\t"<div><b>Classe B</b> — abafamento com <i>espuma</i> ou <u>pó químico</u>.</div><div><br></div><div>Não usar jato pleno de água.</div>"\tincendio classe_b',
      'zQ8pR4nM2v\tCloze\tCONCURSOS::Direito Constitucional\t"A {{c1::<span style=""font-style: italic;"">casa</span>}} é asilo <span style=""text-decoration: underline;"">inviolável</span> do indivíduo."\t"Art. 5º, XI, CF/88"\tcf88',
      'mN7tW1cV9x\tBasic\tCONCURSOS::Português\t"<style>.card{color:red}</style>O que é crase?"\t"Fusão de <b>a + a</b>"\tgramatica',
    ].join('\n');

    const res = parseAnkiImport(ankiExport);
    assert.equal(res.format, 'anki-txt');
    assert.equal(res.hasDeckColumn, true);
    assert.equal(res.cards.length, 3);
    assert.equal(res.skippedCount, 0);

    // Subbaralhos detectados sem o prefixo comum "CONCURSOS::"
    assert.deepEqual(
      res.detectedDecks.map((d) => ({ sub: d.suggestedSubject, n: d.count })),
      [
        { sub: 'Combate a incêndio', n: 1 },
        { sub: 'Direito Constitucional', n: 1 },
        { sub: 'Português', n: 1 },
      ],
    );

    // Card 1: GUID, notetype e deck NÃO vazam para front/back; multiline, &nbsp; e span bold normalizados
    const c1 = res.cards[0];
    assert.equal(c1.kind, 'basic');
    assert.equal(c1.deckSubject, 'Combate a incêndio');
    assert.ok(!c1.front.includes('aB3xY9kL1m'));
    assert.ok(!c1.front.includes('&nbsp;'));
    assert.ok(c1.front.includes('<b>líquidos inflamáveis</b>'));
    assert.ok(c1.front.includes('Ex.: gasolina'));
    assert.ok(c1.back.includes('<b>Classe B</b>'));
    assert.ok(c1.back.includes('<i>espuma</i>'));
    assert.ok(c1.back.includes('<u>pó químico</u>'));
    assert.deepEqual(c1.tags, ['incendio', 'classe_b']);

    // Card 2: Cloze com estilo inline convertido em <i> e <u> + campo Extra preservado
    const c2 = res.cards[1];
    assert.equal(c2.kind, 'cloze');
    assert.equal(c2.deckSubject, 'Direito Constitucional');
    assert.ok(c2.front.includes('{{c1::<i>casa</i>}}'));
    assert.ok(c2.front.includes('<u>inviolável</u>'));
    assert.equal(c2.extra, 'Art. 5º, XI, CF/88');

    // Card 3: bloco <style> removido sem vazar CSS no texto
    const c3 = res.cards[2];
    assert.equal(c3.deckSubject, 'Português');
    assert.ok(!c3.front.includes('.card'));
    assert.equal(c3.front, 'O que é crase?');
  });

  it('separa corretamente resposta em exportação "Cartões em texto simples" com <hr id=answer>', () => {
    const cardsTxt = [
      '#separator:tab',
      '#html:true',
      'O que é <b>calor latente</b>?\tO que é <b>calor latente</b>?<hr id=answer>Calor usado na <i>mudança de estado</i> sem variar a temperatura.',
    ].join('\n');

    const res = parseAnkiImport(cardsTxt);
    assert.equal(res.cards.length, 1);
    assert.equal(res.cards[0].front, 'O que é <b>calor latente</b>?');
    assert.equal(res.cards[0].back, 'Calor usado na <i>mudança de estado</i> sem variar a temperatura.');
  });

  it('bloqueia conteúdo binário (.apkg lido como texto) sem criar cards corrompidos', () => {
    const binaryText = 'PK\x03\x04\x14\x00\x00\x00\x08\x00\ufffd\ufffd\ufffd\ufffdcol\tgarbage\nfoo\tbar';
    const res = parseAnkiImport(binaryText);
    assert.equal(res.cards.length, 0);
    assert.ok(res.error && res.error.includes('.apkg'));
  });

  it('importa pacote nativo .apkg do Anki (schema v18 com subbaralhos e schema clássico anki21)', async () => {
    const SQL = await initSqlJs();

    // 1) Schema moderno (tabela decks usando \x1f como separador de subbaralhos + notetypes)
    const db18 = new SQL.Database();
    db18.run(`
      CREATE TABLE decks (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE notetypes (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT, mid INTEGER, tags TEXT, flds TEXT);
      CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER);
    `);
    db18.run(`INSERT INTO decks VALUES (10, 'CONCURSOS\x1fCombate a incêndio'), (20, 'CONCURSOS\x1fDireito Constitucional');`);
    db18.run(`INSERT INTO notetypes VALUES (100, 'Básico'), (200, 'Cloze');`);
    db18.run(
      `INSERT INTO notes VALUES
        (1, 'g1', 100, ' cbmerj fogo ', 'O que é <b>flashover</b>?\x1fIgnição <i>generalizada</i> de todos os materiais <u>combustíveis</u>.'),
        (2, 'g2', 200, ' cf88 ', 'A {{c1::<b>soberania</b>}} é fundamento da República.\x1fArt. 1º, I, CF/88');`,
    );
    db18.run(`INSERT INTO cards VALUES (1001, 1, 10), (1002, 2, 20);`);

    const zip18 = new JSZip();
    zip18.file('collection.anki21b', db18.export());
    db18.close();
    const apkg18 = await zip18.generateAsync({ type: 'uint8array' });

    const res18 = await parseApkgFile(apkg18);
    assert.equal(res18.error, undefined);
    assert.equal(res18.format, 'apkg');
    assert.equal(res18.hasDeckColumn, true);
    assert.equal(res18.cards.length, 2);
    assert.deepEqual(
      res18.detectedDecks.map((d) => ({ sub: d.suggestedSubject, n: d.count })),
      [
        { sub: 'Combate a incêndio', n: 1 },
        { sub: 'Direito Constitucional', n: 1 },
      ],
    );
    assert.equal(res18.cards[0].deckSubject, 'Combate a incêndio');
    assert.ok(res18.cards[0].front.includes('<b>flashover</b>'));
    assert.ok(res18.cards[0].back.includes('<u>combustíveis</u>'));
    assert.deepEqual(res18.cards[0].tags, ['cbmerj', 'fogo']);
    assert.equal(res18.cards[1].kind, 'cloze');
    assert.equal(res18.cards[1].deckSubject, 'Direito Constitucional');
    assert.equal(res18.cards[1].extra, 'Art. 1º, I, CF/88');
    assert.deepEqual(res18.cards[1].tags, ['cf88']);

    // 2) Schema clássico (collection.anki21 com JSON em col.decks e col.models)
    const db21 = new SQL.Database();
    db21.run(`
      CREATE TABLE col (id INTEGER PRIMARY KEY, decks TEXT, models TEXT);
      CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT, mid INTEGER, tags TEXT, flds TEXT);
      CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER);
    `);
    const decksJson = JSON.stringify({
      30: { name: 'CONCURSOS::Português' },
    });
    const modelsJson = JSON.stringify({
      300: { name: 'Basic', type: 0 },
    });
    db21.run(`INSERT INTO col VALUES (1, ?, ?);`, [decksJson, modelsJson]);
    db21.run(`INSERT INTO notes VALUES (5, 'g5', 300, ' crase ', 'Antes de verbo usa-se crase?\x1f<u>Não</u>, pois verbo não admite artigo.');`);
    db21.run(`INSERT INTO cards VALUES (5001, 5, 30);`);

    const zip21 = new JSZip();
    zip21.file('collection.anki21', db21.export());
    db21.close();
    const apkg21 = await zip21.generateAsync({ type: 'uint8array' });

    const res21 = await parseApkgFile(apkg21);
    assert.equal(res21.error, undefined);
    assert.equal(res21.cards.length, 1);
    assert.equal(res21.cards[0].deckSubject, 'Português');
    assert.ok(res21.cards[0].back.includes('<u>Não</u>'));
  });

  it('separa campo de Título/Cabeçalho como header e reconhece Cloze ou Pergunta no campo seguinte', async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(`
      CREATE TABLE decks (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE notetypes (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE fields (ntid INTEGER, ord INTEGER, name TEXT);
      CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT, mid INTEGER, tags TEXT, flds TEXT);
      CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER);
    `);
    db.run(`INSERT INTO decks VALUES (10, 'CONCURSOS\x1fDireito Constitucional'), (20, 'CONCURSOS\x1fCombate a incêndio');`);
    db.run(`INSERT INTO notetypes VALUES (100, 'Cloze Concursos'), (200, 'Básico com Cabeçalho');`);
    db.run(`INSERT INTO fields VALUES
      (100, 0, 'Título'), (100, 1, 'Texto'), (100, 2, 'Observação'),
      (200, 0, 'Cabeçalho'), (200, 1, 'Frente'), (200, 2, 'Verso'), (200, 3, 'Extra');`);
    db.run(
      `INSERT INTO notes VALUES
        (1, 'g1', 100, ' Direito::Art1 principio_fundamental ', 'Princípios Fundamentais\x1f(Art. 1º) A <b>República</b> tem como {{c1::soberania}} e {{c2::<i>Estados</i>}}.\x1fMNEUMÔNICO -> <i>So Ci Di Va Plu</i>'),
        (2, 'g2', 200, ' incendio::tetraedro ', 'Combustão\x1fQuais os <b>4 elementos</b> do tetraedro do fogo?\x1fCombustível, comburente, calor e <u>reação em cadeia</u>.\x1fNBR 13860');`,
    );
    db.run(`INSERT INTO cards VALUES (101, 1, 10), (102, 2, 20);`);

    const zip = new JSZip();
    zip.file('collection.anki21b', db.export());
    db.close();
    const apkg = await zip.generateAsync({ type: 'uint8array' });

    const res = await parseApkgFile(apkg);
    assert.equal(res.error, undefined);
    assert.equal(res.cards.length, 2);

    // Card 1: Cloze no campo 1, Título no campo 0 → vira Cloze com header = "Princípios Fundamentais"
    const c1 = res.cards[0];
    assert.equal(c1.kind, 'cloze');
    assert.equal(c1.header, 'Princípios Fundamentais');
    assert.ok(c1.front.includes('{{c1::soberania}}'));
    assert.equal(c1.back, '');
    assert.ok(c1.extra?.includes('So Ci Di Va Plu'));
    assert.deepEqual(c1.tags, ['Direito::Art1', 'principio_fundamental']);

    // Card 2: Básico com Cabeçalho no campo 0, Frente no 1, Verso no 2, Extra no 3
    const c2 = res.cards[1];
    assert.equal(c2.kind, 'basic');
    assert.equal(c2.header, 'Combustão');
    assert.ok(c2.front.includes('tetraedro do fogo'));
    assert.ok(c2.back.includes('<u>reação em cadeia</u>'));
    assert.equal(c2.extra, 'NBR 13860');
    assert.deepEqual(c2.tags, ['incendio::tetraedro']);
  });

  it('resolve e limita fontScale, cardStyle e overrides por baralho nas configurações', () => {
    const def = resolveFlashcardSettings(undefined);
    assert.equal(def.fontScale, 1);
    assert.equal(def.cardStyle, 'paper');
    assert.equal(resolveFlashcardSettings({ fontScale: 1.2 }).fontScale, 1.2);
    assert.equal(resolveFlashcardSettings({ fontScale: 0.2 }).fontScale, 0.6);
    assert.equal(resolveFlashcardSettings({ fontScale: 3 }).fontScale, 2.2);
    assert.equal(resolveFlashcardSettings({ cardStyle: 'theme' }).cardStyle, 'theme');

    const vars = flashcardColorVars(resolveFlashcardSettings({ fontScale: 1.3 }), 'dark');
    assert.equal(vars['--fc-font-scale'], '1.3');

    const nonSemanticLight = flashcardColorVars(
      resolveFlashcardSettings({ semanticColors: false }),
      'light',
    );
    assert.equal(nonSemanticLight['--fc-bold-color'], '#0f172a');
    assert.equal(nonSemanticLight['--fc-italic-color'], '#17243a');

    const withDeck = resolveFlashcardSettings({
      dailyNewLimit: 20,
      deckOverrides: { 'sub-1': { dailyNewLimit: 45, desiredRetention: 0.94 } },
    });
    const resolvedDeck = resolveDeckFlashcardSettings(withDeck, 'sub-1');
    assert.equal(resolvedDeck.dailyNewLimit, 45);
    assert.equal(resolvedDeck.desiredRetention, 0.94);
    assert.equal(resolveDeckFlashcardSettings(withDeck, 'other').dailyNewLimit, 20);
  });

  it('permite apenas imagens base64 seguras nos flashcards e valida conteúdo somente-imagem', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    assert.equal(isSafeFlashcardImageDataUrl(png), true);
    assert.equal(isSafeFlashcardImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
    assert.equal(isSafeFlashcardImageDataUrl('https://evil.example/a.png'), false);
    assert.equal(isSafeFlashcardImageDataUrl('javascript:alert(1)'), false);

    const imgHtml = flashcardImageHtml(png, 'Esquema');
    assert.ok(imgHtml.includes('<img class="fc-img"'));
    assert.equal(hasFlashcardContent(imgHtml), true);

    const sanitized = sanitizeFlashcardHtml(
      `${imgHtml}<img src="data:image/svg+xml;base64,PHN2Zz4="><img src="https://x.test/1.png">`,
    );
    assert.ok(sanitized.includes(png));
    assert.ok(!sanitized.includes('svg+xml'));
    assert.ok(!sanitized.includes('https://x.test'));
  });

  it('preserva largura percentual segura nas imagens, bloqueia CSS arbitrário e mantém índice em Cloze', () => {
    const pngA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const pngB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    assert.equal(clampFlashcardImageWidth(4), 10);
    assert.equal(clampFlashcardImageWidth(180), 100);
    assert.equal(parseFlashcardImageWidth('width: 65%;'), 65);
    assert.equal(parseFlashcardImageWidth('width: 5%; position: fixed'), 10);
    assert.equal(parseFlashcardImageWidth('color: red'), null);

    // Sanitização mantém apenas width percentual na <img> e remove style de outras tags e propriedades extras
    const dirty = `<div style="background:red"><b style="font-size:99px">Ok</b><img src="${pngA}" alt="Print" style="width: 55%; position: fixed; z-index: 999"></div>`;
    const clean = sanitizeFlashcardHtml(dirty);
    assert.ok(clean.includes('style="width: 55%"'));
    assert.ok(!clean.includes('position'));
    assert.ok(!clean.includes('background'));
    assert.ok(!clean.includes('font-size'));

    // Atualização por índice em card Cloze com duas imagens e LaTeX sem corromper marcações
    const clozeRaw = `{{c1::Oculta ${flashcardImageHtml(pngA, 'A')}}} e \\(0 < x < 10\\) com ${flashcardImageHtml(pngB, 'B')}`;
    const hiddenInteractive = renderInteractiveFlashcardHtml(clozeRaw, { activeIndex: 1, reveal: false });
    assert.ok(!hiddenInteractive.includes('data-fc-idx="0"'), 'Imagem oculta no cloze não deve aparecer antes de revelar');
    assert.ok(hiddenInteractive.includes('data-fc-idx="1"'), 'Segunda imagem deve manter seu índice bruto 1');

    const resized = updateFlashcardImageWidthInHtml(clozeRaw, 1, 70);
    assert.ok(resized.includes(`{{c1::Oculta ${flashcardImageHtml(pngA, 'A')}}}`), 'Primeira imagem e Cloze intactos');
    assert.ok(resized.includes('\\(0 < x < 10\\)'), 'Fórmula LaTeX intacta');
    assert.ok(resized.includes(`src="${pngB}" alt="B" style="width: 70%"`));

    // Restaurar para automático (null) remove o atributo style
    const restored = updateFlashcardImageWidthInHtml(resized, 1, null);
    assert.ok(!restored.includes('style='));

    // Round-trip JSON preserva tamanho customizado da imagem
    const savedCard = makeCard({ id: 'img-sz', front: flashcardImageHtml(pngA, 'Esquema', 45), back: 'Resposta' });
    const reimported = parseAnkiImport(exportFlashcardsToJson([savedCard]));
    assert.equal(reimported.cards.length, 1);
    assert.ok(reimported.cards[0].front.includes('style="width: 45%"'));
  });

  it('agrupa cards Cloze irmãos em 1 nota no Explorar e renderiza todas as omissões juntas', () => {
    const clozeFront = 'A {{c1::<b>soberania</b>}} e a {{c2::<i>cidadania</i>}} são fundamentos.';
    const allHtml = renderAllClozesHtml(clozeFront);
    assert.ok(allHtml.includes('<b>soberania</b>'));
    assert.ok(allHtml.includes('<i>cidadania</i>'));
    assert.ok(!allHtml.includes('{{c1::'));
    assert.ok(!allHtml.includes('{{c2::'));

    const cards: Flashcard[] = [
      makeCard({ id: 'cl-2', kind: 'cloze', noteId: 'note-1', clozeIndex: 2, front: clozeFront, back: '', reps: 2, tags: ['cf88'] }),
      makeCard({ id: 'cl-1', kind: 'cloze', noteId: 'note-1', clozeIndex: 1, front: clozeFront, back: '', reps: 3, tags: ['art1'] }),
      makeCard({ id: 'bas-1', kind: 'basic', front: 'Pergunta simples', back: 'Resposta simples' }),
    ];

    const groups = groupFlashcardsForBrowse(cards);
    assert.equal(groups.length, 2);
    const clozeGroup = groups[0];
    assert.equal(clozeGroup.kind, 'cloze');
    assert.equal(clozeGroup.primary.id, 'cl-1');
    assert.deepEqual(clozeGroup.clozeIndices, [1, 2]);
    assert.equal(clozeGroup.totalReps, 5);
    assert.ok(clozeGroup.tags.includes('cf88') && clozeGroup.tags.includes('art1'));
    assert.ok(clozeGroup.searchText.includes('soberania'));
    assert.ok(clozeGroup.searchText.includes('cidadania'));
  });

  it('remove apenas uma omissão específica (ex.: c4) mantendo o texto e os demais cartões intactos', () => {
    const front = 'A {{c1::<b>soberania</b>}}, a {{c2::cidadania}}, a {{c3::dignidade}} e os {{c4::<i>valores sociais</i>::dica}} são {{c4::fundamentos}}.';
    assert.deepEqual(extractClozeTerms(front, 4), ['valores sociais', 'fundamentos']);
    assert.deepEqual(extractClozeTerms(front, 1), ['soberania']);

    const withoutC4 = removeClozeIndexFromHtml(front, 4);
    assert.equal(
      withoutC4,
      'A {{c1::<b>soberania</b>}}, a {{c2::cidadania}}, a {{c3::dignidade}} e os <i>valores sociais</i> são fundamentos.',
    );
    assert.deepEqual(extractClozeIndices(withoutC4), [1, 2, 3]);

    const cards: Flashcard[] = [
      makeCard({ id: 'cl-1', kind: 'cloze', noteId: 'n-art1', clozeIndex: 1, front, back: '', state: 'review', reps: 4, stability: 12 }),
      makeCard({ id: 'cl-2', kind: 'cloze', noteId: 'n-art1', clozeIndex: 2, front, back: '', state: 'learning', reps: 1 }),
      makeCard({ id: 'cl-3', kind: 'cloze', noteId: 'n-art1', clozeIndex: 3, front, back: '', state: 'new', reps: 0 }),
      makeCard({ id: 'cl-4', kind: 'cloze', noteId: 'n-art1', clozeIndex: 4, front, back: '', state: 'new', reps: 0 }),
      makeCard({ id: 'other-1', kind: 'basic', front: 'Outro card', back: 'Outra resposta' }),
    ];

    const afterRemoveC4 = removeClozeCardFromList(cards, 'cl-4', NOW + 5000);
    assert.equal(afterRemoveC4.length, 4);
    assert.equal(afterRemoveC4.find((c) => c.id === 'cl-4'), undefined);

    const remainingClozes = afterRemoveC4.filter((c) => c.noteId === 'n-art1');
    assert.deepEqual(remainingClozes.map((c) => c.clozeIndex), [1, 2, 3]);
    for (const c of remainingClozes) {
      assert.equal(c.front, withoutC4);
      assert.ok(!c.front.includes('{{c4::'));
      assert.ok(c.front.includes('<i>valores sociais</i>'));
    }
    // Progresso FSRS dos irmãos preservado
    const c1 = remainingClozes.find((c) => c.id === 'cl-1')!;
    assert.equal(c1.state, 'review');
    assert.equal(c1.reps, 4);
    assert.equal(c1.stability, 12);

    // Card de outra nota não foi alterado
    assert.equal(afterRemoveC4.find((c) => c.id === 'other-1')?.front, 'Outro card');

    // Remover o último cloze restante remove o cartão completamente
    const singleCloze = [makeCard({ id: 'solo', kind: 'cloze', noteId: 'n-solo', clozeIndex: 1, front: '{{c1::único}}', back: '' })];
    assert.equal(removeClozeCardFromList(singleCloze, 'solo', NOW).length, 0);
  });

  it('agrega revisões por dia para o gráfico respeitando período e filtro por matéria', () => {
    const logs: FlashcardReviewLog[] = [
      // Hoje (sub-1): 2 certas, 1 erro -> 67%
      { id: 'l1', cardId: 'c1', subjectId: 'sub-1', rating: 3, prevState: 'review', nextState: 'review', scheduledDays: 4, reviewedAt: NOW - 60_000 },
      { id: 'l2', cardId: 'c2', subjectId: 'sub-1', rating: 4, prevState: 'new', nextState: 'review', scheduledDays: 3, reviewedAt: NOW - 30_000 },
      { id: 'l3', cardId: 'c3', subjectId: 'sub-1', rating: 1, prevState: 'review', nextState: 'relearning', scheduledDays: 0, reviewedAt: NOW - 10_000 },
      // Hoje (sub-2): 1 certa
      { id: 'l4', cardId: 'c4', subjectId: 'sub-2', rating: 2, prevState: 'learning', nextState: 'learning', scheduledDays: 0, reviewedAt: NOW - 5_000 },
      // 3 dias atrás (sub-1): 1 certa -> 100%
      { id: 'l5', cardId: 'c5', subjectId: 'sub-1', rating: 3, prevState: 'review', nextState: 'review', scheduledDays: 8, reviewedAt: NOW - 3 * DAY_MS },
      // 20 dias atrás (fora de 14 dias)
      { id: 'l6', cardId: 'c6', subjectId: 'sub-1', rating: 3, prevState: 'review', nextState: 'review', scheduledDays: 10, reviewedAt: NOW - 20 * DAY_MS },
    ];

    const all14 = buildDailyReviewSeries(logs, 14, NOW);
    assert.equal(all14.length, 14);
    assert.equal(all14[13].total, 4);
    assert.equal(all14[13].passed, 3);
    assert.equal(all14[13].accuracy, 75);
    assert.equal(all14[10].total, 1);
    assert.equal(all14[10].accuracy, 100);
    assert.equal(all14[0].total, 0);
    assert.equal(all14[0].accuracy, null);

    const sub1Only = buildDailyReviewSeries(logs, 14, NOW, 'sub-1');
    assert.equal(sub1Only[13].total, 3);
    assert.equal(sub1Only[13].passed, 2);
    assert.equal(sub1Only[13].accuracy, 67);
    assert.equal(sub1Only[10].total, 1);

    const all30 = buildDailyReviewSeries(logs, 30, NOW);
    assert.equal(all30.length, 30);
    assert.equal(all30.reduce((s, p) => s + p.total, 0), 6);
  });

  it('organiza hierarquia de baralhos, permite aninhar, reordenar e impede ciclos', () => {
    const items = [
      { id: 'd1', name: 'Direito' },
      { id: 'd2', name: 'Constitucional' },
      { id: 'd3', name: 'Português' },
      { id: 'd4', name: 'Crase' },
    ];

    // 1) Reordena d3 antes de d1
    const afterReorder = moveDeckInLayout(['d1', 'd2', 'd3', 'd4'], undefined, 'd3', 'd1', 'before');
    let tree = buildDeckHierarchy(items, afterReorder);
    assert.deepEqual(tree.visible.map((n) => n.item.id), ['d3', 'd1', 'd2', 'd4']);

    // 2) Coloca d2 dentro de d1 e d4 dentro de d3
    const nested1 = moveDeckInLayout(tree.orderedIds, afterReorder, 'd2', 'd1', 'inside');
    const nested2 = moveDeckInLayout(tree.orderedIds, nested1, 'd4', 'd3', 'inside');
    tree = buildDeckHierarchy(items, nested2);
    assert.deepEqual(
      tree.visible.map((n) => `${n.item.id}:${n.depth}`),
      ['d3:0', 'd4:1', 'd1:0', 'd2:1'],
    );
    assert.deepEqual(tree.byId.get('d1')?.descendantIds, ['d2']);
    assert.deepEqual(tree.byId.get('d3')?.descendantIds, ['d4']);

    // 3) Aninhamento multinível: d4 dentro de d2 (d1 -> d2 -> d4)
    const nested3 = moveDeckInLayout(tree.orderedIds, nested2, 'd4', 'd2', 'inside');
    tree = buildDeckHierarchy(items, nested3);
    assert.deepEqual(
      tree.visible.map((n) => `${n.item.id}:${n.depth}`),
      ['d3:0', 'd1:0', 'd2:1', 'd4:2'],
    );
    assert.deepEqual(tree.byId.get('d1')?.descendantIds, ['d2', 'd4']);

    // 4) Bloqueia soltar pai (d1) dentro ou ao lado de seu próprio descendente (d4)
    assert.equal(canDropDeck(tree.orderedIds, nested3, 'd1', 'd4', 'inside'), false);
    assert.equal(canDropDeck(tree.orderedIds, nested3, 'd1', 'd2', 'after'), false);
    assert.equal(canDropDeck(tree.orderedIds, nested3, 'd2', 'd4', 'inside'), false);

    // 5) Recolher d1 oculta d2 e d4 de visible, mantendo em all e descendantIds
    const withCollapse = { ...nested3, d1: { ...nested3.d1, collapsed: true } };
    const collapsedTree = buildDeckHierarchy(items, withCollapse);
    assert.deepEqual(collapsedTree.visible.map((n) => n.item.id), ['d3', 'd1']);
    assert.deepEqual(collapsedTree.all.map((n) => n.item.id), ['d3', 'd1', 'd2', 'd4']);
    assert.deepEqual(collapsedTree.byId.get('d1')?.descendantIds, ['d2', 'd4']);

    // 6) Ao soltar um baralho dentro de d1 recolhido, d1 expande automaticamente
    const droppedIntoCollapsed = moveDeckInLayout(collapsedTree.orderedIds, withCollapse, 'd3', 'd1', 'inside');
    assert.equal(droppedIntoCollapsed.d1.collapsed, undefined);
    const expandedTree = buildDeckHierarchy(items, droppedIntoCollapsed);
    assert.equal(expandedTree.visible.some((n) => n.item.id === 'd3' && n.depth === 1), true);

    // 7) Move d4 de volta para o nível principal ('root')
    const backToRoot = moveDeckInLayout(expandedTree.orderedIds, droppedIntoCollapsed, 'd4', '', 'root');
    assert.equal(backToRoot.d4.parentId, undefined);

    // 8) Sanitização quebra ciclos e resolveFlashcardSettings preserva deckLayout
    const cyclic = sanitizeDeckLayout({
      a: { parentId: 'b', order: 0 },
      b: { parentId: 'a', order: 0 },
      self: { parentId: 'self', order: 1 },
    });
    assert.ok(cyclic);
    assert.equal(cyclic.self.parentId, undefined);
    const resolved = resolveFlashcardSettings({ deckLayout: backToRoot });
    assert.deepEqual(resolved.deckLayout, backToRoot);
  });

  it('renderiza fórmulas LaTeX/MathJax (KaTeX + química mhchem), protege < em desigualdades e preserva R$', () => {
    // Inline \( ... \) e bloco \[ ... \] e [$] ... [/$]
    const inlineMath = renderFlashcardHtml('Potência: \\((a^n)^m = a^{n \\cdot m}\\)');
    assert.ok(inlineMath.includes('katex'), 'Deve renderizar HTML do KaTeX');
    assert.ok(!inlineMath.includes('\\((a^n)'), 'Não deve exibir delimitadores crus \\( ... \\)');

    const blockMath = renderFlashcardHtml('\\[F = G \\frac{M \\cdot m}{d^{2}}\\]');
    assert.ok(blockMath.includes('katex-display'), 'Equação em bloco deve usar katex-display');

    const legacyAnkiMath = renderFlashcardHtml('[$]E = mc^2[/$]');
    assert.ok(legacyAnkiMath.includes('katex'));
    assert.ok(!legacyAnkiMath.includes('[$]'));

    // Química (mhchem): renderiza sem erro do KaTeX (e sem \\ce cru na camada HTML visível)
    const chem = renderFlashcardHtml('\\(\\ce{2H2 + O2 -> 2H2O}\\)');
    const chemHtmlOnly = chem.replace(/<span class="katex-mathml">[\s\S]*?<\/span>/g, '');
    assert.ok(chem.includes('katex'));
    assert.ok(!chem.includes('katex-error'), 'mhchem deve compilar \\ce{...} sem katex-error');
    assert.ok(!chemHtmlOnly.includes('\\ce{'));

    // Desigualdade com < dentro de LaTeX não pode ser comida pela sanitização HTML
    const ineqSanitized = sanitizeFlashcardHtml('Intervalo: \\(0 < x < 10\\)');
    assert.ok(ineqSanitized.includes('&lt;'), 'Sinal < em matemática deve ser escapado para não ser descartado como tag');
    const ineqRendered = renderFlashcardHtml('Intervalo: \\(0 < x < 10\\)');
    assert.ok(ineqRendered.includes('katex'));
    assert.ok(ineqRendered.includes('&lt;') || ineqRendered.includes('<'));

    // Moeda brasileira R$ não deve virar matemática
    const currency = renderFlashcardHtml('A multa é de R$ 50,00 e pode chegar a R$ 100,00.');
    assert.ok(!currency.includes('katex'));
    assert.ok(currency.includes('R$ 50,00'));
    assert.ok(currency.includes('R$ 100,00'));
  });

  it('suporta Cloze com chaves aninhadas de LaTeX fora e dentro de delimitadores matemáticos', () => {
    // Caso 1: Cloze envolvendo fórmula com chaves aninhadas }} (o caso real do print do usuário)
    const clozeOutside = '\\((a^n)^m = \\){{c1::\\(a^{n \\cdot m}\\)}} e {{c2::\\(F = G \\frac{M \\cdot m}{d^{2}}\\)}}';
    assert.deepEqual(extractClozeIndices(clozeOutside), [1, 2]);
    assert.deepEqual(extractClozeTerms(clozeOutside, 2), ['\\(F = G \\frac{M \\cdot m}{d^{2}}\\)']);

    const c1Hidden = renderClozeHtml(clozeOutside, 1, false);
    assert.ok(c1Hidden.includes('katex'));
    assert.ok(c1Hidden.includes('[…]'));
    assert.ok(!c1Hidden.includes('{{c1::'));
    assert.ok(!c1Hidden.includes('{{c2::'));

    const c1Revealed = renderClozeHtml(clozeOutside, 1, true);
    assert.ok(c1Revealed.includes('fc-cloze revealed'));
    assert.ok(c1Revealed.includes('katex'));
    assert.ok(!c1Revealed.includes('\\(a^{n'));

    const allRendered = renderAllClozesHtml(clozeOutside);
    const allRenderedHtmlOnly = allRendered.replace(/<span class="katex-mathml">[\s\S]*?<\/span>/g, '');
    assert.ok(allRendered.includes('katex'));
    assert.ok(!allRendered.includes('{{c1::'));
    assert.ok(!allRenderedHtmlOnly.includes('}}'));

    // Remover apenas c2 preserva fórmula inteira de c2 sem truncar nas chaves internas }}
    const withoutC2 = removeClozeIndexFromHtml(clozeOutside, 2);
    assert.deepEqual(extractClozeIndices(withoutC2), [1]);
    assert.ok(withoutC2.includes('\\(F = G \\frac{M \\cdot m}{d^{2}}\\)'));
    assert.ok(!withoutC2.includes('{{c2::'));

    // Caso 2: Cloze DENTRO de \( ... \)
    const clozeInside = '\\((a^n)^m = {{c1::a^{n \\cdot m}}}\\)';
    assert.deepEqual(extractClozeIndices(clozeInside), [1]);

    const insideHidden = renderClozeHtml(clozeInside, 1, false);
    assert.ok(insideHidden.includes('katex'));
    assert.ok(insideHidden.includes('[…]'));
    assert.ok(!insideHidden.includes('{{c1::'));
    assert.ok(!insideHidden.includes('katex-error'));

    const insideRevealed = renderClozeHtml(clozeInside, 1, true);
    assert.ok(insideRevealed.includes('katex'));
    assert.ok(insideRevealed.includes('#d97706'));
    assert.ok(!insideRevealed.includes('{{c1::'));
    assert.ok(!insideRevealed.includes('katex-error'));
  });

  it('resolve templates do Anki (.apkg clássico e v18), cards múltiplos, cabeçalho "Ortografia" e baralho filtrado', async () => {
    const SQL = await initSqlJs();

    // 1) Schema clássico com template personalizado (Assunto="Ortografia", Leitura=pergunta) + cartão reverso opcional + baralho filtrado (odid)
    const dbClassic = new SQL.Database();
    dbClassic.run(`
      CREATE TABLE col (id INTEGER PRIMARY KEY, decks TEXT, models TEXT);
      CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT, mid INTEGER, tags TEXT, flds TEXT);
      CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER, odid INTEGER, ord INTEGER);
    `);
    const decksJson = JSON.stringify({
      10: { name: 'CONCURSOS::Língua Portuguesa' },
      99: { name: 'Baralho Filtrado Hoje' },
    });
    const modelsJson = JSON.stringify({
      501: {
        name: 'Português Personalizado',
        type: 0,
        flds: [{ name: 'Assunto' }, { name: 'Leitura' }, { name: 'Resposta' }, { name: 'Bizu' }],
        tmpls: [
          {
            ord: 0,
            name: 'Cartão 1',
            qfmt: '<div class="header">{{Assunto}}</div><div class="question">{{Leitura}}</div>',
            afmt: '{{FrontSide}}<hr id=answer>{{Resposta}}<div class="extra">{{Bizu}}</div>',
          },
        ],
      },
      502: {
        name: 'Básico e Reverso Opcional',
        type: 0,
        flds: [{ name: 'Frente' }, { name: 'Verso' }, { name: 'Add Reverse' }],
        tmpls: [
          { ord: 0, name: 'Frente -> Verso', qfmt: '{{Frente}}', afmt: '{{FrontSide}}<hr id=answer>{{Verso}}' },
          { ord: 1, name: 'Verso -> Frente', qfmt: '{{#Add Reverse}}{{Verso}}{{/Add Reverse}}', afmt: '{{FrontSide}}<hr id=answer>{{Frente}}' },
        ],
      },
    });
    dbClassic.run(`INSERT INTO col VALUES (1, ?, ?);`, [decksJson, modelsJson]);
    dbClassic.run(
      `INSERT INTO notes VALUES
        (1, 'g1', 501, ' portugues ortografia ', 'Ortografia\x1fQual a grafia correta: <b>exceção</b> ou <b>excessão</b>?\x1f<b>Exceção</b> (com ç).\x1fDeriva do latim exceptio.'),
        (2, 'g2', 502, ' vocabulario ', 'Hidro\x1fÁgua\x1fy');`,
    );
    // Card 1 está em baralho filtrado (did=99, odid=10) → deve ir para Língua Portuguesa
    // Note 2 tem dois cartões ativos (ord=0 e ord=1)
    dbClassic.run(`INSERT INTO cards VALUES (101, 1, 99, 10, 0), (201, 2, 10, 0, 0), (202, 2, 10, 0, 1);`);

    const zipClassic = new JSZip();
    zipClassic.file('collection.anki21', dbClassic.export());
    dbClassic.close();
    const resClassic = await parseApkgFile(await zipClassic.generateAsync({ type: 'uint8array' }));

    assert.equal(resClassic.error, undefined);
    assert.equal(resClassic.cards.length, 3);

    const ptCard = resClassic.cards[0];
    assert.equal(ptCard.deckSubject, 'Língua Portuguesa');
    assert.equal(ptCard.header, 'Ortografia');
    assert.ok(ptCard.front.includes('exceção'), 'A pergunta deve vir do campo Leitura, não de "Ortografia"');
    assert.ok(!ptCard.front.includes('Ortografia'));
    assert.ok(ptCard.back.includes('Exceção'));
    assert.ok(ptCard.extra?.includes('exceptio'));

    // Cartão 1 e Cartão 2 (reverso) da nota 2 sem vazar "y" em extra
    const fwd = resClassic.cards[1];
    const rev = resClassic.cards[2];
    assert.equal(fwd.front, 'Hidro');
    assert.equal(fwd.back, 'Água');
    assert.equal(fwd.extra, undefined);
    assert.equal(rev.front, 'Água');
    assert.equal(rev.back, 'Hidro');
    assert.equal(rev.extra, undefined);

    // 2) Schema v18 com protobuf em templates.config (qfmt campo 1, afmt campo 2) e notetypes.config (kind=1 -> cloze)
    function encodeVarint(v: number): number[] {
      const out: number[] = [];
      let n = v >>> 0;
      while (n >= 0x80) {
        out.push((n & 0x7f) | 0x80);
        n >>>= 7;
      }
      out.push(n);
      return out;
    }
    function encodePbString(fieldNum: number, text: string): Uint8Array {
      const bytes = new TextEncoder().encode(text);
      const header = [...encodeVarint((fieldNum << 3) | 2), ...encodeVarint(bytes.length)];
      const res = new Uint8Array(header.length + bytes.length);
      res.set(header, 0);
      res.set(bytes, header.length);
      return res;
    }
    function concatBytes(...parts: Uint8Array[]): Uint8Array {
      const total = parts.reduce((s, p) => s + p.length, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        out.set(p, off);
        off += p.length;
      }
      return out;
    }

    const db18 = new SQL.Database();
    db18.run(`
      CREATE TABLE decks (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE notetypes (id INTEGER PRIMARY KEY, name TEXT NOT NULL, config BLOB);
      CREATE TABLE fields (ntid INTEGER, ord INTEGER, name TEXT);
      CREATE TABLE templates (ntid INTEGER, ord INTEGER, name TEXT, config BLOB);
      CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT, mid INTEGER, tags TEXT, flds TEXT);
      CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER, odid INTEGER, ord INTEGER);
    `);
    db18.run(`INSERT INTO decks VALUES (10, 'CONCURSOS\x1fLíngua Portuguesa');`);
    // notetype kind=0 (basic) mas com campos sem nomes óbvios ('TagTopico', 'CardLeitura', 'CardResposta')
    db18.run(`INSERT INTO notetypes VALUES (100, 'Modelo Próprio', ?);`, [new Uint8Array([0x08, 0x00])]);
    db18.run(`INSERT INTO fields VALUES (100, 0, 'TagTopico'), (100, 1, 'CardLeitura'), (100, 2, 'CardResposta');`);
    const tmplConfig = concatBytes(
      encodePbString(1, '<span class="tema">{{TagTopico}}</span><p>{{CardLeitura}}</p>'),
      encodePbString(2, '{{FrontSide}}<hr id=answer>{{CardResposta}}'),
    );
    db18.run(`INSERT INTO templates VALUES (100, 0, 'Leitura', ?);`, [tmplConfig]);
    db18.run(`INSERT INTO notes VALUES (1, 'g1', 100, '', 'Ortografia\x1fQuando se usa <b>por que</b> separado?\x1fEm perguntas ou quando equivale a <i>pelo qual</i>.');`);
    db18.run(`INSERT INTO cards VALUES (1001, 1, 10, 0, 0);`);

    const zip18 = new JSZip();
    zip18.file('collection.anki21b', db18.export());
    db18.close();
    const res18 = await parseApkgFile(await zip18.generateAsync({ type: 'uint8array' }));
    assert.equal(res18.error, undefined);
    assert.equal(res18.cards.length, 1);
    assert.equal(res18.cards[0].header, 'Ortografia');
    assert.ok(res18.cards[0].front.includes('por que'));
    assert.ok(res18.cards[0].back.includes('pelo qual'));
  });

  it('extrai imagens embutidas no .apkg (tabela media), preserva campos somente-imagem e sobrevive ao ciclo JSON', async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(`
      CREATE TABLE col (id INTEGER PRIMARY KEY, decks TEXT, models TEXT);
      CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT, mid INTEGER, tags TEXT, flds TEXT);
      CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER, ord INTEGER);
    `);
    const decksJson = JSON.stringify({ 10: { name: 'CONCURSOS::Língua Portuguesa' } });
    const modelsJson = JSON.stringify({
      601: {
        name: 'Básico com Tema',
        type: 0,
        flds: [{ name: 'Assunto' }, { name: 'Frente' }, { name: 'Verso' }],
        tmpls: [
          {
            ord: 0,
            qfmt: '<div class="header">{{Assunto}}</div>{{Frente}}',
            afmt: '{{FrontSide}}<hr id=answer>{{Verso}}',
          },
        ],
      },
    });
    db.run(`INSERT INTO col VALUES (1, ?, ?);`, [decksJson, modelsJson]);
    // Campo Frente contém APENAS uma imagem embutida — antes sumia e fazia "Ortografia" virar pergunta!
    db.run(`INSERT INTO notes VALUES (1, 'g-img', 601, ' visual ', 'Ortografia\x1f<img src="esquema.png">\x1fUsa-se <b>hífen</b> com prefixo terminado na mesma vogal.');`);
    db.run(`INSERT INTO cards VALUES (6001, 1, 10, 0);`);

    // PNG 1x1 válido
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const pngBytes = Uint8Array.from(Buffer.from(pngBase64, 'base64'));

    const zip = new JSZip();
    zip.file('collection.anki21', db.export());
    zip.file('media', JSON.stringify({ '0': 'esquema.png' }));
    zip.file('0', pngBytes);
    db.close();

    const res = await parseApkgFile(await zip.generateAsync({ type: 'uint8array' }));
    assert.equal(res.error, undefined);
    assert.equal(res.cards.length, 1);
    assert.equal(res.cards[0].header, 'Ortografia');
    assert.ok(res.cards[0].front.includes('data:image/png;base64,'), 'Imagem do .apkg deve ser embutida como data URL');
    assert.ok(res.cards[0].back.includes('<b>hífen</b>'));

    // Round-trip via JSON do Vértice preserva imagem
    const savedCard = makeCard({
      id: 'img-1',
      kind: 'basic',
      header: res.cards[0].header,
      front: res.cards[0].front,
      back: res.cards[0].back,
    });
    const exportedJson = exportFlashcardsToJson([savedCard]);
    const reimported = parseAnkiImport(exportedJson);
    assert.equal(reimported.cards.length, 1);
    assert.ok(reimported.cards[0].front.includes('data:image/png;base64,'));
  });

  it('detecta coluna inicial repetida de categoria (ex.: "Ortografia") e diretiva #deck: em arquivos .txt', () => {
    const txt = [
      '#separator:tab',
      '#html:true',
      '#deck:CONCURSOS::Língua Portuguesa',
      'Ortografia\tQuando usar "mau" vs "mal"?\t"Mau" opõe-se a bom; "mal" opõe-se a bem.',
      'Ortografia\tGrafia correta de "exceção"?\tCom "c" e "ç": exceção.',
      'Ortografia\tQuando usar "onde" vs "aonde"?\t"Aonde" exige verbo de movimento com preposição "a".',
      'Crase\tExiste crase antes de verbo?\tNão, verbo não admite artigo feminino.',
    ].join('\n');

    const res = parseAnkiImport(txt);
    assert.equal(res.cards.length, 4);
    assert.equal(res.hasDeckColumn, true);
    assert.equal(res.detectedDecks[0]?.suggestedSubject, 'Língua Portuguesa');
    assert.equal(res.cards[0].header, 'Ortografia');
    assert.equal(res.cards[0].front, 'Quando usar "mau" vs "mal"?');
    assert.ok(res.cards[0].back.includes('opõe-se a bom'));
    assert.equal(res.cards[3].header, 'Crase');
    assert.equal(res.cards[3].front, 'Existe crase antes de verbo?');

    // Verifica resolveAnkiNoteFields diretamente com campos com acento (Área / Subtópico / Leitura)
    const direct = resolveAnkiNoteFields(
      ['Ortografia', 'Diferença entre "sessão", "seção" e "cessão"?', 'Tempo / divisão / ato de ceder.'],
      { fieldNames: ['Subtópico', 'Leitura', 'Explicação'] },
    );
    assert.ok(direct);
    assert.equal(direct.header, 'Ortografia');
    assert.ok(direct.front.includes('sessão'));
    assert.ok(direct.back.includes('ato de ceder'));
  });
});

describe('fila aleatória multi-baralho ("Revisar agora") e detecção automática de matéria', () => {
  it('mistura todos os baralhos no "Revisar agora" sem esgotar um baralho antes, respeitando prioridades do FSRS e estabilidade na sessão', () => {
    // Cria 40 cards novos e 15 revisões vencidas mais antigas em Direito Constitucional (d-const),
    // além de cards em Administrativo (d-adm) e Português (d-port), mais 2 em aprendizagem.
    const cards: Flashcard[] = [];
    for (let i = 0; i < 40; i++) {
      cards.push(
        makeCard({
          id: `const-new-${i}`,
          subjectId: 'd-const',
          state: 'new',
          createdAt: NOW - 100_000 + i,
        }),
      );
    }
    for (let i = 0; i < 15; i++) {
      cards.push(
        makeCard({
          id: `const-rev-${i}`,
          subjectId: 'd-const',
          state: 'review',
          dueAt: NOW - 5 * DAY_MS + i * 1000,
        }),
      );
    }
    for (let i = 0; i < 6; i++) {
      cards.push(
        makeCard({
          id: `adm-new-${i}`,
          subjectId: 'd-adm',
          state: 'new',
          createdAt: NOW - 10_000 + i,
        }),
        makeCard({
          id: `port-rev-${i}`,
          subjectId: 'd-port',
          state: 'review',
          dueAt: NOW - 2 * DAY_MS + i * 1000,
        }),
      );
    }
    cards.push(
      makeCard({ id: 'learn-due', subjectId: 'd-adm', state: 'learning', dueAt: NOW - 30_000 }),
      makeCard({ id: 'learn-ahead', subjectId: 'd-port', state: 'learning', dueAt: NOW + 10 * 60_000 }),
      makeCard({ id: 'learn-too-far', subjectId: 'd-const', state: 'learning', dueAt: NOW + 35 * 60_000 }),
    );

    // PRNG determinístico para testar aleatoriedade reprodutível
    let seed = 42;
    const rng = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const orderMaps = createReviewOrderMaps(cards, rng);
    const settings = { ...DEFAULT_FLASHCARD_SETTINGS, dailyNewLimit: 9, dailyReviewLimit: 10 };
    const first = buildReviewQueue(cards, [], settings, NOW, undefined, { orderMaps });

    // Respeita prioridades FSRS: learning vencido primeiro, learningAhead (<= 20 min) por último, > 20 min fora
    assert.equal(first.queue[0]?.id, 'learn-due');
    assert.equal(first.queue[first.queue.length - 1]?.id, 'learn-ahead');
    assert.ok(!first.queue.some((c) => c.id === 'learn-too-far'));
    assert.equal(first.newCount, 9);
    assert.equal(first.reviewCount, 10);
    assert.equal(first.learningCount, 2);

    // Mesmo com limites menores que o total de Direito Constitucional, todos os 3 baralhos entram na fila
    const middle = first.queue.slice(1, first.queue.length - 1);
    const middleSubjects = new Set(middle.map((c) => c.subjectId));
    assert.equal(middleSubjects.has('d-const'), true);
    assert.equal(middleSubjects.has('d-adm'), true);
    assert.equal(middleSubjects.has('d-port'), true);

    // Não agrupa todos os cards de Direito Constitucional em bloco antes dos outros
    let switches = 0;
    for (let i = 1; i < middle.length; i++) {
      if (middle[i].subjectId !== middle[i - 1].subjectId) switches++;
    }
    assert.ok(switches >= 4, `Esperava alternância entre matérias na fila, obteve ${switches} trocas`);

    // Estabilidade na sessão: ao responder/remover o primeiro card, os restantes mantêm a mesma ordem relativa
    const withoutLearnDue = cards.filter((c) => c.id !== 'learn-due');
    const second = buildReviewQueue(withoutLearnDue, [], settings, NOW, undefined, { orderMaps });
    assert.deepEqual(
      second.queue.map((c) => c.id),
      first.queue.slice(1).map((c) => c.id),
    );
  });

  it('detecta matéria e assunto corretos no Navegador (TecConcursos) sem confundir com Constitucional', () => {
    const subjects: Subject[] = [
      {
        id: 'sub-const',
        name: 'Direito Constitucional',
        ink: 'azul',
        weight: 1,
        topics: [
          { id: 'top-defesa', title: '04. Defesa do Estado (Art. 136-144)', level: 0, done: false, notes: '' },
          { id: 'top-adm-pub', title: 'Da Administração Pública (Art. 37 a 41)', level: 0, done: false, notes: '' },
        ],
      },
      {
        id: 'sub-adm',
        name: 'Direito Administrativo',
        ink: 'verde',
        weight: 1,
        topics: [
          { id: 'top-regime', title: '02. Regimes e Princípios — Regime Jurídico Administrativo', level: 0, done: false, notes: '' },
          { id: 'top-atos', title: 'Atos Administrativos', level: 0, done: false, notes: '' },
        ],
      },
      {
        id: 'sub-port',
        name: 'Língua Portuguesa',
        ink: 'amarelo',
        weight: 1,
        topics: [{ id: 'top-crase', title: 'Crase', level: 0, done: false, notes: '' }],
      },
      {
        id: 'sub-penal',
        name: 'Direito Penal',
        ink: 'laranja',
        weight: 1,
        topics: [],
      },
      {
        id: 'sub-penal-mil',
        name: 'Direito Penal Militar',
        ink: 'vermelho',
        weight: 1,
        topics: [],
      },
    ];

    // Caso real do print do usuário no TecConcursos: enunciado menciona "Constituição Federal",
    // mas Matéria explícita e breadcrumb indicam "Direito Administrativo"
    const tecCtx = detectStudyContextFromWebSignals(
      {
        title: 'Caderno 02. Regimes e Princípios - Tec Concursos',
        url: 'https://www.tecconcursos.com.br/questoes/cadernos/110136774',
        breadcrumbs: ['Estudo > Minhas pastas > CBMGO > 3. Direito Administrativo > 02. Regimes e Princípios'],
        explicitSubject: ['Direito Administrativo (Doutrina e Leis Federais)'],
        explicitTopic: ['Regime Jurídico da Administração e Regime Jurídico Administrativo'],
        bodyHead: 'Questão 21 de 2159. Conforme a Constituição Federal e os princípios da Administração Pública...',
      },
      subjects,
    );
    assert.equal(tecCtx.subjectId, 'sub-adm');
    assert.equal(tecCtx.topicId, 'top-regime');

    // Caso de Direito Constitucional com tópico no título (Caderno 04. Defesa do Estado)
    const constCtx = detectStudyContextFromWebSignals(
      {
        title: 'Caderno 04. Defesa do Estado (Art. 136-144)',
        explicitSubject: ['Direito Constitucional'],
      },
      subjects,
    );
    assert.equal(constCtx.subjectId, 'sub-const');
    assert.equal(constCtx.topicId, 'top-defesa');

    // Prefixo "Noções de ..." e alias Português <-> Língua Portuguesa
    assert.equal(
      detectSubjectFromWebSignals({ explicitSubject: ['Noções de Direito Administrativo'] }, subjects),
      'sub-adm',
    );
    assert.equal(
      detectSubjectFromWebSignals({ explicitSubject: ['Português'], headings: ['Questões de Crase'] }, subjects),
      'sub-port',
    );

    // Especificidade: "Direito Penal Militar" ganha de "Direito Penal"
    assert.equal(
      detectSubjectFromWebSignals({ explicitSubject: ['Direito Penal Militar'] }, subjects),
      'sub-penal-mil',
    );

    // Página neutra sem sinais não força matéria errada
    assert.equal(
      detectSubjectFromWebSignals({ title: 'Google', url: 'https://www.google.com', bodyHead: 'Pesquisa na web' }, subjects),
      undefined,
    );
  });

  it('gera e sincroniza tag hierárquica automática a partir de Matéria e Assunto preservando especificações digitadas', () => {
    const subjects: Subject[] = [
      {
        id: 'sub-adm',
        name: 'Direito Administrativo',
        ink: 'verde',
        weight: 1,
        topics: [
          { id: 'top-atos', title: 'Atos Administrativos', level: 0, done: false, notes: '' },
          { id: 'top-poderes', title: 'Poderes, Deveres', level: 0, done: false, notes: '' },
        ],
      },
      {
        id: 'sub-const',
        name: 'Direito Constitucional',
        ink: 'azul',
        weight: 1,
        topics: [],
      },
    ];

    assert.equal(buildAutoContextTag('sub-adm', '', subjects), 'Direito Administrativo');
    assert.equal(
      buildAutoContextTag('sub-adm', 'top-atos', subjects),
      'Direito Administrativo::Atos Administrativos',
    );
    // Vírgulas em nome do assunto são preservadas na tag (separador agora é ";")
    assert.equal(
      buildAutoContextTag('sub-adm', 'top-poderes', subjects),
      'Direito Administrativo::Poderes, Deveres',
    );
    assert.equal(buildAutoContextTag('', '', subjects), '');

    // Preenche inicialmente quando vazio e preserva especificação "::Anulação" + tags extras ao trocar assunto
    const initial = syncTagTextWithStudyTarget('', '', 'Direito Administrativo::Atos Administrativos');
    assert.equal(initial, 'Direito Administrativo::Atos Administrativos');

    const refined = `${initial}::Anulação; sumula-473`;
    assert.equal(hasMatchingAutoTag(refined, initial), true);

    const switchedTopic = syncTagTextWithStudyTarget(
      refined,
      'Direito Administrativo::Atos Administrativos',
      'Direito Administrativo::Poderes, Deveres',
    );
    assert.equal(switchedTopic, 'Direito Administrativo::Poderes, Deveres::Anulação; sumula-473');

    // Trocar para "Geral da matéria" mantém o subnível "::Anulação" sob a matéria
    const clearedTopic = syncTagTextWithStudyTarget(
      switchedTopic,
      'Direito Administrativo::Poderes, Deveres',
      'Direito Administrativo',
    );
    assert.equal(clearedTopic, 'Direito Administrativo::Anulação; sumula-473');

    // Trocar para "Sem matéria" mantém apenas a especificação restante sem duplicar
    const clearedSubj = syncTagTextWithStudyTarget(clearedTopic, 'Direito Administrativo', '');
    assert.equal(clearedSubj, 'Anulação; sumula-473');
  });
});

describe('auditoria FSRS-5 e regras Anki', () => {
  it('respeita invariantes matemáticas do FSRS-5 (R(S,S)=0.9, lapso com dificuldade pré-atualização e ordenação estrita)', () => {
    // R(S, S) deve ser exatamente 0.9 pela curva de esquecimento do FSRS-5 (DECAY=-0.5, FACTOR=19/81)
    assert.ok(Math.abs(retrievability(10, 10) - 0.9) < 1e-9);
    assert.ok(Math.abs(retrievability(36.5, 36.5) - 0.9) < 1e-9);
    assert.equal(retrievability(0, 10), 1);

    // Card em revisão com S=20, D=5, revisado exatamente após 20 dias (R=0.9)
    const lastAt = new Date(2026, 6, 1, 14, 0, 0).getTime();
    const reviewAt = new Date(2026, 6, 21, 14, 0, 0).getTime();
    const card = makeCard({
      state: 'review',
      stability: 20,
      difficulty: 5,
      scheduledDays: 20,
      reps: 4,
      lapses: 0,
      lastReviewAt: lastAt,
      dueAt: reviewAt,
    });

    const p = previewRatings(card, reviewAt);
    // Ordenação estrita dos intervalos em revisão
    assert.equal(p[1].state, 'relearning');
    assert.equal(p[1].lapses, 1);
    assert.equal(p[2].state, 'review');
    assert.equal(p[3].state, 'review');
    assert.equal(p[4].state, 'review');
    assert.ok(p[2].scheduledDays < p[3].scheduledDays);
    assert.ok(p[3].scheduledDays < p[4].scheduledDays);
    assert.ok(p[3].stability > card.stability);
    assert.ok(p[4].stability > p[3].stability);

    // Verifica que nextForgetStability usa D pré-atualização (curD = 5) conforme FSRS-5 oficial:
    // sNew = w11 * 5^(-w12) * ((20+1)^w13 - 1) * exp((1 - 0.9) * w14)
    const w = [
      0.40255, 1.18385, 3.173, 15.69105,
      7.1949, 0.5345, 1.4604, 0.0046,
      1.54575, 0.1192, 1.01925, 1.9395,
      0.11, 0.29605, 2.2698, 0.2315,
      2.9898, 0.51655, 0.6621,
    ];
    const expectedForgetS = Math.min(
      w[11] * Math.pow(5, -w[12]) * (Math.pow(21, w[13]) - 1) * Math.exp(0.1 * w[14]),
      20 / Math.exp(w[17] * w[18]),
    );
    assert.ok(Math.abs(p[1].stability - expectedForgetS) < 0.01);
  });

  it('trata revisão à noite seguida da manhã seguinte (< 24h) como dia seguinte e revisão no mesmo dia como curto prazo', () => {
    const lateNight = new Date(2026, 6, 15, 23, 30, 0).getTime();
    const nextMorning = new Date(2026, 6, 16, 8, 0, 0).getTime(); // apenas 8h30 depois, mas dia civil seguinte
    const sameDayLater = new Date(2026, 6, 15, 23, 50, 0).getTime(); // mesmo dia civil

    assert.equal(calendarDaysBetween(lateNight, nextMorning), 1);
    assert.equal(calendarDaysBetween(lateNight, sameDayLater), 0);

    const card = makeCard({
      state: 'review',
      stability: 3.173,
      difficulty: 5.5,
      scheduledDays: 1,
      reps: 2,
      lastReviewAt: lateNight,
      dueAt: new Date(2026, 6, 16, 0, 0, 0).getTime(),
    });

    const morningHard = scheduleCard(card, 2, nextMorning);
    const morningGood = scheduleCard(card, 3, nextMorning);
    const morningEasy = scheduleCard(card, 4, nextMorning);
    // Na manhã seguinte (1 dia de calendário), deve usar nextRecallStability (cresce estabilidade no Bom/Fácil e mantém ordem estrita)
    assert.ok(morningGood.stability > card.stability);
    assert.ok(morningHard.stability > card.stability);
    assert.ok(morningHard.scheduledDays < morningGood.scheduledDays);
    assert.ok(morningGood.scheduledDays < morningEasy.scheduledDays);

    // Revisão no mesmo dia civil usa shortTermStability (no Difícil, w17*(2-3+w18) < 0 reduz ligeiramente S)
    const sameDayHard = scheduleCard(card, 2, sameDayLater);
    assert.ok(sameDayHard.stability < card.stability);
  });

  it('não aplica shortTermStability duas vezes no Fácil em aprendizagem/reaprendizagem e trata card atrasado de outro dia', () => {
    const start = new Date(2026, 6, 15, 10, 0, 0).getTime();
    const learningCard = makeCard({
      state: 'learning',
      step: 1, // último passo de '1 10' -> Bom e Fácil ambos graduam
      stability: 3.173,
      difficulty: 5.28,
      reps: 1,
      lastReviewAt: start,
      dueAt: start + 10 * 60 * 1000,
    });

    const reviewAt = start + 10 * 60 * 1000;
    const good = scheduleCard(learningCard, 3, reviewAt);
    const easy = scheduleCard(learningCard, 4, reviewAt);

    assert.equal(good.state, 'review');
    assert.equal(easy.state, 'review');
    assert.ok(easy.scheduledDays > good.scheduledDays);
    // Estabilidade salva do Fácil deve corresponder a uma única aplicação de shortTermStability (não dobrada)
    const expectedSingleEasyS = 3.173 * Math.exp(0.51655 * (4 - 3 + 0.6621));
    assert.ok(Math.abs(easy.stability - expectedSingleEasyS) < 0.01);
    assert.equal(
      easy.scheduledDays,
      Math.max(good.scheduledDays + 1, nextIntervalDays(easy.stability, DEFAULT_FLASHCARD_SETTINGS.desiredRetention)),
    );

    // Card deixado em aprendizagem ontem e revisado hoje (calendarDays >= 1) usa estabilidade de longo prazo
    const twoDaysLater = new Date(2026, 6, 17, 10, 0, 0).getTime();
    const overdueGood = scheduleCard(learningCard, 3, twoDaysLater);
    assert.equal(overdueGood.state, 'review');
    assert.ok(overdueGood.stability > good.stability);
  });

  it('segue as regras do Anki para o botão Difícil nos passos de aprendizagem e alinha dueAt ao início do dia', () => {
    // 1 passo ('10'): Difícil = 10 * 1.5 = 15 min
    const singleStepCard = makeCard({ state: 'learning', step: 0, stability: 1, difficulty: 5, lastReviewAt: NOW });
    const hardSingle = scheduleCard(singleStepCard, 2, NOW + 60_000, { learningSteps: '10' });
    assert.equal(hardSingle.intervalMs, 15 * 60 * 1000);

    // 2+ passos ('1 10 30'): no passo 0, Difícil = média (1+10)/2 = 6 min; no passo 1, repete o passo atual (10 min)
    const step0Hard = scheduleCard(singleStepCard, 2, NOW + 60_000, { learningSteps: '1 10 30' });
    assert.equal(step0Hard.intervalMs, 6 * 60 * 1000);

    const step1Card = makeCard({ state: 'learning', step: 1, stability: 2, difficulty: 5, lastReviewAt: NOW });
    const step1Hard = scheduleCard(step1Card, 2, NOW + 60_000, { learningSteps: '1 10 30' });
    assert.equal(step1Hard.intervalMs, 10 * 60 * 1000);

    // Graduação para revisão alinha dueAt à hora de virada configurada (padrão 4h) do dia alvo
    const graduated = scheduleCard(makeCard(), 4, NOW);
    const dueDate = new Date(graduated.dueAt);
    assert.equal(dueDate.getHours(), DEFAULT_FLASHCARD_SETTINGS.dayRolloverHour);
    assert.equal(dueDate.getMinutes(), 0);
    assert.equal(calendarDaysBetween(NOW, graduated.dueAt), graduated.scheduledDays);

    // Com virada configurada para 0h, alinha para 00:00 local
    const graduatedMidnight = scheduleCard(makeCard(), 4, NOW, { dayRolloverHour: 0 });
    assert.equal(new Date(graduatedMidnight.dueAt).getHours(), 0);
  });

  it('resiste a dados corrompidos de stability/difficulty sem gerar NaN ou Infinity', () => {
    const corrupted = makeCard({
      state: 'review',
      stability: Number.NaN,
      difficulty: -99,
      scheduledDays: 0,
      lastReviewAt: NOW - 3 * DAY_MS,
    });
    for (const r of [1, 2, 3, 4] as const) {
      const out = scheduleCard(corrupted, r, NOW);
      assert.ok(Number.isFinite(out.stability) && out.stability >= 0.1);
      assert.ok(Number.isFinite(out.difficulty) && out.difficulty >= 1 && out.difficulty <= 10);
      assert.ok(Number.isFinite(out.dueAt) && out.dueAt > 0);
    }
  });

  it('enterra irmãos Cloze apenas no dia atual e libera automaticamente no dia seguinte', () => {
    const today = dayKey(NOW);
    const tomorrow = tomorrowKey(NOW);
    const sibling = makeCard({ id: 'fc-sib', buriedUntil: tomorrow });

    assert.equal(isBuriedToday(sibling, today), true);
    assert.equal(isBuriedToday(sibling, tomorrow), false);
    assert.equal(isBuriedToday(sibling, dayKey(NOW + 2 * DAY_MS)), false);
  });

  it('isola limites diários por baralho e agrega subárvores sem bloquear outros baralhos', () => {
    const logs: FlashcardReviewLog[] = Array.from({ length: 20 }, (_, i) => ({
      id: `log-a-${i}`,
      cardId: `card-a-${i}`,
      subjectId: 'deck-a',
      rating: 3,
      prevState: 'new',
      nextState: 'learning',
      reviewedAt: NOW - 1000 * (i + 1),
      elapsedDays: 0,
      scheduledDays: 0,
      durationMs: 3000,
    }));
    logs.push({
      id: 'log-child-1',
      cardId: 'card-child-1',
      subjectId: 'deck-a-child',
      rating: 3,
      prevState: 'review',
      nextState: 'review',
      reviewedAt: NOW - 500,
      elapsedDays: 2,
      scheduledDays: 5,
      durationMs: 4000,
    });

    const idx = indexTodayLogsByDeck(logs, NOW);
    const countsA = todayCountsForDecks(idx, ['deck-a']);
    const countsB = todayCountsForDecks(idx, ['deck-b']);
    const countsParentTree = todayCountsForDecks(idx, ['deck-a', 'deck-a-child', 'deck-a']);

    assert.equal(countsA.newDoneToday, 20);
    assert.equal(countsB.newDoneToday, 0);
    assert.equal(countsParentTree.newDoneToday, 20);
    assert.equal(countsParentTree.reviewDoneToday, 1);

    // Baralho B ainda tem cota cheia de novos mesmo após Baralho A atingir 20 novos hoje
    const deckBCards = [
      makeCard({ id: 'b-1', subjectId: 'deck-b' }),
      makeCard({ id: 'b-2', subjectId: 'deck-b' }),
    ];
    const queueB = buildReviewQueue(deckBCards, [], { dailyNewLimit: 20 }, NOW, countsB);
    assert.equal(queueB.newCount, 2);
  });

  it('formata intervalos limítrofes sem mostrar "24 h" nem quebrar com valores inválidos', () => {
    assert.equal(formatIntervalPt(23.6 * 60 * 60 * 1000), '1 dia');
    assert.equal(formatIntervalPt(24 * 60 * 60 * 1000), '1 dia');
    assert.equal(formatIntervalPt(0), '1 min');
    assert.equal(formatIntervalPt(Number.NaN), '1 min');
    assert.equal(formatIntervalPt(-5000), '1 min');
  });

  it('sanitiza oclusão de imagem, agrupa irmãos no Explorar, remove grupo isolado e preserva no ciclo JSON', () => {
    const validImg = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    // Rejeita URL insegura
    assert.equal(
      sanitizeFlashcardOcclusion({
        image: 'javascript:alert(1)',
        mode: 'hide-all',
        masks: [{ id: 'a', x: 0.1, y: 0.1, w: 0.2, h: 0.2, group: 1 }],
      }),
      undefined,
    );

    // Clampa coordenadas fora da imagem e normaliza grupos
    const clean = sanitizeFlashcardOcclusion({
      image: validImg,
      mode: 'hide-one',
      masks: [
        { id: 'm1', x: -0.2, y: 0.1, w: 0.3, h: 0.2, group: 1, label: 'Classe A' },
        { id: 'm2', x: 0.85, y: 0.85, w: 0.4, h: 0.4, group: 2, label: 'Classe B' },
        { id: 'm3', x: 0.2, y: 0.5, w: 0.2, h: 0.1, group: 2, label: 'Líquidos' },
      ],
    });
    assert.ok(clean);
    assert.equal(clean.mode, 'hide-one');
    assert.equal(clean.masks[0].x, 0);
    assert.ok(clean.masks[1].x + clean.masks[1].w <= 1);
    assert.deepEqual(extractOcclusionGroups(clean), [1, 2]);

    const withoutG2 = removeOcclusionGroupFromData(clean, 2);
    assert.equal(withoutG2.masks.length, 1);
    assert.deepEqual(extractOcclusionGroups(withoutG2), [1]);

    // Agrupamento no Explorar e busca pelos rótulos das máscaras
    const occCards: Flashcard[] = [
      makeCard({
        id: 'occ-2',
        kind: 'occlusion',
        noteId: 'occ-note-1',
        clozeIndex: 2,
        front: 'Classes de incêndio',
        back: '',
        occlusion: clean,
        state: 'review',
        reps: 2,
        tags: ['combate'],
      }),
      makeCard({
        id: 'occ-1',
        kind: 'occlusion',
        noteId: 'occ-note-1',
        clozeIndex: 1,
        front: 'Classes de incêndio',
        back: '',
        occlusion: clean,
        state: 'learning',
        reps: 1,
        tags: ['combate'],
      }),
    ];

    const grouped = groupFlashcardsForBrowse(occCards);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].kind, 'occlusion');
    assert.equal(grouped[0].primary.id, 'occ-1');
    assert.deepEqual(grouped[0].clozeIndices, [1, 2]);
    assert.equal(grouped[0].totalReps, 3);
    assert.ok(grouped[0].searchText.includes('classe a'));
    assert.ok(grouped[0].searchText.includes('líquidos'));

    // Remover apenas o grupo #2 preserva o grupo #1 com seu FSRS intacto e sem as máscaras do #2
    const afterDeleteG2 = removeClozeCardFromList(occCards, 'occ-2', NOW + 1000);
    assert.equal(afterDeleteG2.length, 1);
    assert.equal(afterDeleteG2[0].id, 'occ-1');
    assert.equal(afterDeleteG2[0].state, 'learning');
    assert.equal(afterDeleteG2[0].occlusion?.masks.length, 1);
    assert.deepEqual(extractOcclusionGroups(afterDeleteG2[0].occlusion), [1]);

    // Exportação e importação JSON deduplicam irmãos e preservam máscaras
    const json = exportFlashcardsToJson(occCards);
    const reimported = parseAnkiImport(json);
    assert.equal(reimported.format, 'json');
    assert.equal(reimported.cards.length, 1);
    assert.equal(reimported.cards[0].kind, 'occlusion');
    assert.equal(reimported.cards[0].occlusion?.mode, 'hide-one');
    assert.equal(reimported.cards[0].occlusion?.masks.length, 3);
  });

  it('renomeia, mescla, remove e edita tags hierárquicas (::) em lote sem duplicar nem afetar tags parecidas', () => {
    assert.equal(normalizeTagPath('  Direito ::  Atos :: '), 'Direito::Atos');
    assert.deepEqual(
      parseTagInput('Direito::Atos, Fatos; direito::atos, fatos ; lei-seca;  '),
      ['Direito::Atos, Fatos', 'lei-seca'],
    );
    assert.deepEqual(dedupeTags(['A', 'a', 'A::B', 'A :: b']), ['A', 'A::B']);

    // Renomear ramo pai atualiza a tag exata e todas as subtags em cascata, sem mexer em prefixos parecidos
    const r1 = renameTagPathInList(
      ['Dir', 'Dir::Art5', 'Dir::Art5::IncI', 'Direito::Atos'],
      'Dir',
      'Constitucional',
    );
    assert.equal(r1.changed, true);
    assert.deepEqual(r1.nextTags, [
      'Constitucional',
      'Constitucional::Art5',
      'Constitucional::Art5::IncI',
      'Direito::Atos',
    ]);

    // Mesclar duas tags deduplica automaticamente
    const rMerge = renameTagPathInList(['antiga', 'nova', 'outra'], 'antiga', 'nova');
    assert.equal(rMerge.changed, true);
    assert.deepEqual(rMerge.nextTags, ['nova', 'outra']);

    // Alteração apenas de maiúsculas/minúsculas é detectada
    const rCase = renameTagPathInList(['atos', 'lei'], 'atos', 'Atos');
    assert.equal(rCase.changed, true);
    assert.deepEqual(rCase.nextTags, ['Atos', 'lei']);

    // Remover tag remove a tag e suas subtags, sem remover tags com prefixo similar
    const del1 = removeTagPathFromList(['Dir', 'Dir::Sub', 'Direito'], 'Dir');
    assert.equal(del1.changed, true);
    assert.deepEqual(del1.nextTags, ['Direito']);

    // Remover última tag retorna undefined
    const delAll = removeTagPathFromList(['unica', 'unica::filha'], 'unica');
    assert.equal(delAll.changed, true);
    assert.equal(delAll.nextTags, undefined);

    // Edição em lote: adiciona novas tags, remove selecionadas e deduplica
    const batch = applyBatchTagEdits(['A', 'B', 'C'], {
      add: ['b', 'D::Sub'],
      remove: ['a'],
    });
    assert.equal(batch.changed, true);
    assert.deepEqual(batch.nextTags, ['B', 'C', 'D::Sub']);
  });

  it('impede que listas fiquem envolvidas por tags inline (<u><ul>...</ul></u>) preservando sublinhado legítimo dentro de <li>', () => {
    const broken =
      '<b>Agregado</b> seria uma <u>licença temporária da ativa</u><br><u><ul><li><b>Diplomação × Posse:</b> diplomação habilita; <b>posse</b> investe no mandato</li></ul></u>';
    const fixed = unwrapInlineWrappersAroundLists(broken);
    assert.equal(
      fixed,
      '<b>Agregado</b> seria uma <u>licença temporária da ativa</u><br><ul><li><b>Diplomação × Posse:</b> diplomação habilita; <b>posse</b> investe no mandato</li></ul>',
    );
    assert.equal(sanitizeFlashcardHtml(broken), fixed);

    // Texto sublinhado antes e depois da lista permanece sublinhado, mas a lista fica fora do <u>
    const splitAround = unwrapInlineWrappersAroundLists('<u>antes<ul><li>item</li></ul>depois</u>');
    assert.equal(splitAround, '<u>antes</u><ul><li>item</li></ul><u>depois</u>');

    // Sublinhado intencional DENTRO do <li> é preservado intacto
    const validInside = '<ul><li>Texto com <u>trecho sublinhado</u> e <b>negrito</b></li></ul>';
    assert.equal(unwrapInlineWrappersAroundLists(validInside), validInside);
    assert.equal(sanitizeFlashcardHtml(validInside), validInside);
  });

  it('preserva negrito, itálico e sublinhado ao criar omissão Cloze mantendo delimitadores neutros', () => {
    // Palavra selecionada dentro de <b> mantém <b> dentro do Cloze
    const boldCloze = buildFormattedClozeHtml('soberania', 1, [{ tag: 'b' }]);
    assert.equal(boldCloze, '{{c1::<b>soberania</b>}}');

    // Formatação aninhada (<u> dentro de <b>) com espaços externos preserva ambos na ordem certa
    const nested = buildFormattedClozeHtml(' alistável ', 2, [{ tag: 'u' }, { tag: 'b' }]);
    assert.equal(nested, ' {{c2::<b><u>alistável</u></b>}} ');

    // Marcadores de reset protegem {{cN:: e }} contra herança de estilo no Chromium
    const withMarkers = buildFormattedClozeHtml('afastar-se', 1, [{ tag: 'u' }], { useResetMarkers: true });
    assert.ok(withMarkers.includes('data-cloze-marker="open"'));
    assert.ok(withMarkers.includes('<u>afastar-se</u>'));
    assert.ok(withMarkers.includes('data-cloze-marker="close"'));

    // Round-trip: sanitização, ocultação neutra, revelação formatada e remoção do Cloze
    const cardHtml = `A ${boldCloze} e ${nested.trim()} são regras.`;
    assert.equal(sanitizeFlashcardHtml(cardHtml), 'A {{c1::<b>soberania</b>}} e {{c2::<b><u>alistável</u></b>}} são regras.');
    const hiddenC1 = renderClozeHtml(cardHtml, 1, false);
    assert.ok(hiddenC1.includes('<span class="fc-cloze blank">[…]</span>'));
    assert.ok(!hiddenC1.includes('<b><span class="fc-cloze blank">'));
    const revealedC1 = renderClozeHtml(cardHtml, 1, true);
    assert.ok(revealedC1.includes('<span class="fc-cloze revealed"><b>soberania</b></span>'));
    assert.equal(removeClozeIndexFromHtml(cardHtml, 1), 'A <b>soberania</b> e {{c2::<b><u>alistável</u></b>}} são regras.');
  });

  it('remove destaque amarelo do Cloze (.fc-cloze) ao copiar/colar mantendo toda a formatação semântica', () => {
    const copiedFromSearch =
      'O Ponto de <span class="fc-cloze revealed" style="background: rgba(251,191,36,0.22); border-bottom: 1.5px solid #f59e0b"><b>Fulgor</b></span> é a <span class="fc-cloze revealed"><u>menor temperatura</u></span> na qual um material (<i>líquido</i> ou <i>sólido</i>) libera <span class="fc-cloze revealed"><b>poucos vapores combustíveis</b></span>.';

    const stripped = stripClozeHighlightFromHtml(copiedFromSearch);
    assert.equal(
      stripped,
      'O Ponto de <b>Fulgor</b> é a <u>menor temperatura</u> na qual um material (<i>líquido</i> ou <i>sólido</i>) libera <b>poucos vapores combustíveis</b>.',
    );

    // sanitizeFlashcardHtml e renderFlashcardHtml também eliminam resíduos de .fc-cloze colados em observações/campos
    assert.equal(sanitizeFlashcardHtml(copiedFromSearch), stripped);
    assert.equal(renderFlashcardHtml(copiedFromSearch), stripped);
    assert.equal(renderInteractiveFlashcardHtml(copiedFromSearch), stripped);

    // Preserva <span> internos legítimos dentro de um .fc-cloze e lida com classe em tag semântica
    assert.equal(
      stripClozeHighlightFromHtml('<span class="fc-cloze revealed"><span>interno</span> e <b class="fc-cloze revealed">forte</b></span>'),
      '<span>interno</span> e <b>forte</b>',
    );

    // Clozes reais ({{c1::...}}) continuam sendo destacados normalmente na revisão e em Procurar em cards,
    // enquanto um .fc-cloze residual colado no mesmo card é limpo
    const mixedCard = 'Nota: {{c1::<b>Fulgor</b>}} (antes <span class="fc-cloze revealed"><i>antigo</i></span>).';
    const renderedAll = renderAllClozesHtml(mixedCard);
    assert.equal(renderedAll, 'Nota: <span class="fc-cloze revealed"><b>Fulgor</b></span> (antes <i>antigo</i>).');
    const renderedReview = renderClozeHtml(mixedCard, 1, true);
    assert.equal(renderedReview, 'Nota: <span class="fc-cloze revealed"><b>Fulgor</b></span> (antes <i>antigo</i>).');
  });

  it('preserva linha divisória (<hr>) na sanitização/renderização e separa palavras na busca', () => {
    const raw = 'Regra geral<hr><div>Exceção importante</div>';
    assert.equal(sanitizeFlashcardHtml(raw), raw);
    assert.equal(renderFlashcardHtml(raw), raw);
    assert.equal(stripHtmlToText(raw), 'Regra geral Exceção importante');
  });

  it('respeita o limite configurável de intervalo máximo (global e por baralho) no FSRS-5', () => {
    // nextIntervalDays respeita o teto configurado
    assert.equal(nextIntervalDays(500, 0.9, 90), 90);
    assert.equal(nextIntervalDays(500, 0.9, 36500), 500);

    // Card maduro com estabilidade alta (400 dias) não ultrapassa o teto de 60 dias em Difícil/Bom/Fácil
    const now = new Date(2026, 6, 20, 14, 0, 0).getTime();
    const mature = makeCard({
      state: 'review',
      stability: 400,
      difficulty: 4,
      scheduledDays: 60,
      reps: 10,
      lastReviewAt: new Date(2026, 4, 21, 14, 0, 0).getTime(),
      dueAt: now,
    });
    const cappedSettings = resolveFlashcardSettings({
      ...DEFAULT_FLASHCARD_SETTINGS,
      maxIntervalDays: 60,
    });

    const hardRes = scheduleCard(mature, 2, now, cappedSettings);
    const goodRes = scheduleCard(mature, 3, now, cappedSettings);
    const easyRes = scheduleCard(mature, 4, now, cappedSettings);
    assert.ok(hardRes.scheduledDays <= 60);
    assert.equal(goodRes.scheduledDays, 60);
    assert.equal(easyRes.scheduledDays, 60);
    // Estabilidade interna continua evoluindo normalmente sem ser truncada
    assert.ok(goodRes.stability > 400);

    // Override por baralho prevalece sobre o teto global e limita valores inválidos
    const withOverride = resolveFlashcardSettings({
      maxIntervalDays: 180,
      deckOverrides: {
        s1: { maxIntervalDays: 45 },
        s2: { maxIntervalDays: 999999 },
      },
    });
    assert.equal(resolveDeckFlashcardSettings(withOverride, 's1').maxIntervalDays, 45);
    assert.equal(resolveDeckFlashcardSettings(withOverride, 's2').maxIntervalDays, 36500);
    assert.equal(resolveDeckFlashcardSettings(withOverride, 's3').maxIntervalDays, 180);
  });
});






