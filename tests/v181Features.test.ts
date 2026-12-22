import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DAY_ROLLOVER_HOUR,
  DEFAULT_FLASHCARD_SETTINGS,
  buildDailyReviewSeries,
  buildReviewQueue,
  createInitialFlashcardFields,
  effectiveMaxIntervalDays,
  flashcardDayKey,
  indexTodayLogsByDeck,
  isBuriedToday,
  previewRatings,
  resolveFlashcardSettings,
  scheduleCard,
  tomorrowKey,
} from '../src/lib/fsrs';
import {
  QUESTION_REVIEW_STEPS,
  aggregateQuestionStats,
  computeNextQuestionReview,
  countDueQuestions,
  findNextStudyTopic,
  getQuestionReviewState,
  isQuestionDueToday,
  questionAccuracyColor,
} from '../src/lib/questionReview';
import type { Flashcard, FlashcardReviewLog, QuestionPracticeLog, StudyQuestion, Subject } from '../src/lib/types';

function makeQuestion(overrides: Partial<StudyQuestion> = {}): StudyQuestion {
  return {
    id: 'q-1',
    banca: 'cebraspe',
    format: 'tf',
    difficulty: 'media',
    aiSource: 'local',
    subjectId: 'sub-1',
    topicId: 'top-1',
    stem: 'Assertiva de teste.',
    options: [
      { id: 'C', text: 'Certo', explanation: 'Certo.' },
      { id: 'E', text: 'Errado', explanation: 'Errado.' },
    ],
    correctOptionId: 'C',
    generalExplanation: 'Explicação.',
    attempts: [],
    createdAt: new Date(2026, 6, 1, 10, 0, 0).getTime(),
    ...overrides,
  };
}

function makeCard(now: number, overrides: Partial<Flashcard> = {}): Flashcard {
  return {
    id: 'fc-1',
    kind: 'basic',
    front: 'Frente',
    back: 'Verso',
    subjectId: 'sub-1',
    ...createInitialFlashcardFields(now),
    ...overrides,
  };
}

describe('v1.1.81 — revisão espaçada de questões (1, 3, 7 e 15 dias)', () => {
  it('agenda questão errada em 1, 3, 7 e 15 dias avançando a cada acerto e volta ao início ao errar', () => {
    assert.deepEqual([...QUESTION_REVIEW_STEPS], [1, 3, 7, 15]);

    const day0 = new Date(2026, 6, 10, 10, 0, 0).getTime(); // 2026-07-10
    let q = makeQuestion();

    // Erra no dia 10 -> volta em 1 dia (2026-07-11)
    q = { ...q, ...computeNextQuestionReview(q, false, day0) };
    assert.equal(q.reviewStage, 0);
    assert.equal(q.reviewDueDay, '2026-07-11');
    assert.equal(isQuestionDueToday(q, day0), false);

    // No dia 11 está vencida para revisar hoje
    const day1 = new Date(2026, 6, 11, 9, 0, 0).getTime();
    assert.equal(isQuestionDueToday(q, day1), true);
    assert.equal(countDueQuestions([q], day1), 1);

    // Acerta no dia 11 -> avança para 3 dias (2026-07-14)
    q = { ...q, ...computeNextQuestionReview(q, true, day1) };
    assert.equal(q.reviewStage, 1);
    assert.equal(q.reviewDueDay, '2026-07-14');
    assert.equal(isQuestionDueToday(q, day1), false);

    // No dia 14 acerta -> avança para 7 dias (2026-07-21)
    const day4 = new Date(2026, 6, 14, 9, 0, 0).getTime();
    assert.equal(isQuestionDueToday(q, day4), true);
    q = { ...q, ...computeNextQuestionReview(q, true, day4) };
    assert.equal(q.reviewStage, 2);
    assert.equal(q.reviewDueDay, '2026-07-21');

    // No dia 21 erra -> volta ao início (1 dia: 2026-07-22)
    const day11 = new Date(2026, 6, 21, 9, 0, 0).getTime();
    q = { ...q, ...computeNextQuestionReview(q, false, day11) };
    assert.equal(q.reviewStage, 0);
    assert.equal(q.reviewDueDay, '2026-07-22');

    // Percorre 1 -> 3 -> 7 -> 15 -> conclui ciclo
    const d22 = new Date(2026, 6, 22, 9, 0, 0).getTime();
    q = { ...q, ...computeNextQuestionReview(q, true, d22) }; // stage 1 -> 2026-07-25
    assert.equal(q.reviewStage, 1);
    assert.equal(q.reviewDueDay, '2026-07-25');

    const d25 = new Date(2026, 6, 25, 9, 0, 0).getTime();
    q = { ...q, ...computeNextQuestionReview(q, true, d25) }; // stage 2 -> 2026-08-01
    assert.equal(q.reviewStage, 2);
    assert.equal(q.reviewDueDay, '2026-08-01');

    const dAug1 = new Date(2026, 7, 1, 9, 0, 0).getTime();
    q = { ...q, ...computeNextQuestionReview(q, true, dAug1) }; // stage 3 -> 2026-08-16
    assert.equal(q.reviewStage, 3);
    assert.equal(q.reviewDueDay, '2026-08-16');

    const dAug16 = new Date(2026, 7, 16, 9, 0, 0).getTime();
    assert.equal(isQuestionDueToday(q, dAug16), true);
    q = { ...q, ...computeNextQuestionReview(q, true, dAug16) }; // graduada!
    assert.equal(q.reviewStage, undefined);
    assert.equal(q.reviewDueDay, undefined);
    assert.equal(q.reviewGraduated, true);
    assert.equal(isQuestionDueToday(q, dAug16), false);
    assert.equal(countDueQuestions([q], dAug16), 0);
  });

  it('reconstrói agendamento a partir do histórico de tentativas em questões antigas', () => {
    const legacy = makeQuestion({
      attempts: [
        { answeredAt: new Date(2026, 6, 10, 12, 0, 0).getTime(), selectedOptionId: 'E', correct: false },
        { answeredAt: new Date(2026, 6, 11, 12, 0, 0).getTime(), selectedOptionId: 'C', correct: true },
      ],
    });
    const st = getQuestionReviewState(legacy, '2026-07-14');
    assert.equal(st.stage, 1);
    assert.equal(st.dueDay, '2026-07-14');
    assert.equal(st.intervalDays, 3);
    assert.equal(st.isDueToday, true);
  });
});

describe('v1.1.81 — percentual por assunto e registro de questões do navegador', () => {
  it('combina questões do banco e registros do navegador nas mesmas estatísticas e aplica as cores corretas', () => {
    const t0 = new Date(2026, 6, 15, 11, 0, 0).getTime();
    const questions: StudyQuestion[] = [
      makeQuestion({
        id: 'q-a',
        subjectId: 's1',
        topicId: 't1',
        attempts: [
          { answeredAt: t0, selectedOptionId: 'C', correct: true },
          { answeredAt: t0 + 1000, selectedOptionId: 'E', correct: false },
        ],
      }),
    ];
    const logs: QuestionPracticeLog[] = [
      { id: 'l-1', at: t0 + 2000, subjectId: 's1', topicId: 't1', total: 8, correct: 7 }, // combinado t1: 8/10 = 80%
      { id: 'l-2', at: t0 + 3000, subjectId: 's1', topicId: 't2', total: 10, correct: 5 }, // t2: 5/10 = 50%
      { id: 'l-3', at: t0 + 4000, subjectId: 's1', topicId: 't3', total: 10, correct: 9 }, // t3: 9/10 = 90%
    ];

    const agg = aggregateQuestionStats(questions, logs);
    assert.equal(agg.overall.total, 30);
    assert.equal(agg.overall.correct, 22);
    assert.equal(agg.overall.pct, 73);
    assert.equal(agg.byDay['2026-07-15'].total, 30);
    assert.equal(agg.byDay['2026-07-15'].correct, 22);

    assert.equal(agg.bySubjectTopic['s1::t1'].pct, 80);
    assert.equal(agg.bySubjectTopic['s1::t2'].pct, 50);
    assert.equal(agg.bySubjectTopic['s1::t3'].pct, 90);
    assert.equal(agg.bySubjectTopic['s1::t-sem-questoes'], undefined);

    // Cores: <60% vermelho, 60%-80% âmbar, >80% verde
    assert.equal(questionAccuracyColor(59), 'var(--red)');
    assert.equal(questionAccuracyColor(60), 'var(--amber)');
    assert.equal(questionAccuracyColor(80), 'var(--amber)');
    assert.equal(questionAccuracyColor(81), 'var(--go)');
  });
});

describe('v1.1.81 — próximo assunto no Início', () => {
  it('escolhe o próximo assunto pendente respeitando o último estudado', () => {
    const subjects: Subject[] = [
      {
        id: 's1',
        name: 'Português',
        ink: 'amarelo',
        weight: 1,
        topics: [
          { id: 't1', title: 'Crase', level: 0, done: true },
          { id: 't2', title: 'Pontuação', level: 0, done: false },
        ],
      },
      {
        id: 's2',
        name: 'Direito Constitucional',
        ink: 'azul',
        weight: 2,
        topics: [
          { id: 't3', title: 'Direitos Fundamentais', level: 0, done: false },
        ],
      },
    ];

    // Último estudado concluído (t1) -> próximo na mesma matéria (t2)
    const next1 = findNextStudyTopic(subjects, {
      subjectId: 's1',
      topicId: 't1',
      kind: 'topic',
      title: 'Crase',
      at: Date.now(),
    });
    assert.equal(next1?.topic.id, 't2');

    // Quando t2 ainda não foi concluído e foi o último estudado -> mantém t2
    const next2 = findNextStudyTopic(subjects, {
      subjectId: 's1',
      topicId: 't2',
      kind: 'topic',
      title: 'Pontuação',
      at: Date.now(),
    });
    assert.equal(next2?.topic.id, 't2');

    // Quando todos de s1 foram concluídos -> pula para s2/t3
    subjects[0].topics[1].done = true;
    const next3 = findNextStudyTopic(subjects, {
      subjectId: 's1',
      topicId: 't2',
      kind: 'topic',
      title: 'Pontuação',
      at: Date.now(),
    });
    assert.equal(next3?.subject.id, 's2');
    assert.equal(next3?.topic.id, 't3');

    // Quando tudo está concluído -> null
    subjects[1].topics[0].done = true;
    assert.equal(findNextStudyTopic(subjects), null);
  });
});

describe('v1.1.81 — ajustar flashcards à data da prova e virada do dia configurável', () => {
  it('limita intervalos para nenhum flashcard vencer depois da data da prova', () => {
    const now = new Date(2026, 6, 15, 10, 0, 0).getTime(); // 2026-07-15
    const examDate = '2026-07-20'; // 5 dias depois
    const settings = resolveFlashcardSettings({
      ...DEFAULT_FLASHCARD_SETTINGS,
      clampToExamDate: true,
      maxIntervalDays: 36500,
    });

    assert.equal(effectiveMaxIntervalDays(settings, now, examDate), 5);

    const mature = makeCard(now, {
      state: 'review',
      stability: 60,
      difficulty: 4,
      scheduledDays: 40,
      reps: 10,
      lastReviewAt: new Date(2026, 5, 5, 10, 0, 0).getTime(),
      dueAt: now,
    });

    const previews = previewRatings(mature, now, settings, examDate);
    for (const r of [2, 3, 4] as const) {
      assert.ok(previews[r].scheduledDays <= 5, `rating ${r} excedeu data da prova`);
      assert.ok(
        flashcardDayKey(previews[r].dueAt, settings.dayRolloverHour) <= examDate,
        `dueAt do rating ${r} passou da data da prova`,
      );
    }

    // Passo de aprendizagem em dias (ex.: 10d) também não pode passar da data da prova
    const learningCard = makeCard(now, { state: 'new' });
    const stepOutcome = scheduleCard(
      learningCard,
      3,
      now,
      { ...settings, learningSteps: '10m 10d' },
      examDate,
    );
    assert.equal(stepOutcome.scheduledDays, 5);
    assert.equal(flashcardDayKey(stepOutcome.dueAt, settings.dayRolloverHour), examDate);

    // Sem clampToExamDate ativo, o intervalo segue livre
    const uncapped = scheduleCard(mature, 3, now, { ...settings, clampToExamDate: false }, examDate);
    assert.ok(uncapped.scheduledDays > 5);
  });

  it('usa virada do dia configurável nos flashcards (padrão 4h)', () => {
    assert.equal(DEFAULT_DAY_ROLLOVER_HOUR, 4);
    assert.equal(DEFAULT_FLASHCARD_SETTINGS.dayRolloverHour, 4);
    assert.equal(resolveFlashcardSettings({}).dayRolloverHour, 4);

    // 02:30 do dia 16/07 com virada às 4h ainda pertence ao dia de estudo 15/07
    const twoThirtyAm = new Date(2026, 6, 16, 2, 30, 0).getTime();
    const fiveAm = new Date(2026, 6, 16, 5, 0, 0).getTime();

    assert.equal(flashcardDayKey(twoThirtyAm, 4), '2026-07-15');
    assert.equal(flashcardDayKey(fiveAm, 4), '2026-07-16');
    assert.equal(tomorrowKey(twoThirtyAm, 4), '2026-07-16');

    // Com virada às 0h, 02:30 já é 16/07
    assert.equal(flashcardDayKey(twoThirtyAm, 0), '2026-07-16');

    // Revisão feita às 23h do dia 15 conta no mesmo dia de estudo às 02:30 do dia 16 (virada 4h)
    const lateReviewLog: FlashcardReviewLog = {
      id: 'log-late',
      cardId: 'c-1',
      subjectId: 'sub-1',
      rating: 3,
      prevState: 'new',
      nextState: 'learning',
      scheduledDays: 0,
      reviewedAt: new Date(2026, 6, 15, 23, 0, 0).getTime(),
    };

    const idxAt230 = indexTodayLogsByDeck([lateReviewLog], twoThirtyAm, 4);
    assert.equal(idxAt230.todayStr, '2026-07-15');
    assert.equal(idxAt230.all.newDoneToday, 1);

    const idxAt500 = indexTodayLogsByDeck([lateReviewLog], fiveAm, 4);
    assert.equal(idxAt500.todayStr, '2026-07-16');
    assert.equal(idxAt500.all.newDoneToday, 0);

    // Fila de revisão às 02:30 com cota diária de 1 novo respeita o log das 23h
    const queueAt230 = buildReviewQueue(
      [makeCard(twoThirtyAm, { id: 'new-2' })],
      [lateReviewLog],
      { dailyNewLimit: 1, dayRolloverHour: 4 },
      twoThirtyAm,
    );
    assert.equal(queueAt230.newCount, 0);

    // Após a virada das 4h (05:00), a cota renovou e o card novo entra na fila
    const queueAt500 = buildReviewQueue(
      [makeCard(fiveAm, { id: 'new-2' })],
      [lateReviewLog],
      { dailyNewLimit: 1, dayRolloverHour: 4 },
      fiveAm,
    );
    assert.equal(queueAt500.newCount, 1);

    // Enterrado até 2026-07-16 continua enterrado às 02:30 (dia de estudo 15) e libera às 05:00 (dia 16)
    const buried = makeCard(twoThirtyAm, { buriedUntil: '2026-07-16' });
    assert.equal(isBuriedToday(buried, flashcardDayKey(twoThirtyAm, 4)), true);
    assert.equal(isBuriedToday(buried, flashcardDayKey(fiveAm, 4)), false);

    // Série diária agrupa log das 02:30 no dia 15 com virada 4h
    const logAt230: FlashcardReviewLog = { ...lateReviewLog, id: 'log-230', reviewedAt: twoThirtyAm };
    const series = buildDailyReviewSeries([logAt230], 3, fiveAm, undefined, 4);
    const day15 = series.find((p) => p.day === '2026-07-15');
    const day16 = series.find((p) => p.day === '2026-07-16');
    assert.equal(day15?.total, 1);
    assert.equal(day16?.total, 0);

    // Virada personalizada às 6h alinha dueAt para 06:00
    const sched6h = scheduleCard(makeCard(fiveAm), 4, fiveAm, { dayRolloverHour: 6 });
    assert.equal(new Date(sched6h.dueAt).getHours(), 6);
  });
});
