import type { LastStudied, QuestionPracticeLog, StudyQuestion, Subject, Topic } from './types';
import { addDays, dayKey, diffDays, pct } from './util';

export const QUESTION_REVIEW_STEPS = [1, 3, 7, 15] as const;

export interface QuestionReviewState {
  stage: number | null; // 0=1d, 1=3d, 2=7d, 3=15d, null=fora da fila de revisão
  dueDay: string | null; // YYYY-MM-DD
  isDueToday: boolean;
  intervalDays: number | null;
  daysUntilDue: number | null;
}

export interface QuestionReviewUpdate {
  reviewStage?: number;
  reviewDueDay?: string;
  reviewGraduated?: boolean;
}

/**
 * Calcula o estado atual de revisão espaçada (1, 3, 7 e 15 dias) de uma questão.
 * Usa os campos persistidos quando presentes ou reconstrói a partir do histórico de tentativas
 * para compatibilidade com questões anteriores.
 */
export function getQuestionReviewState(q: StudyQuestion, today = dayKey()): QuestionReviewState {
  let stage: number | null = null;
  let dueDay: string | null = null;

  const hasExplicit =
    q.reviewStage !== undefined ||
    q.reviewDueDay !== undefined ||
    q.reviewGraduated !== undefined;

  if (hasExplicit) {
    if (
      typeof q.reviewStage === 'number' &&
      Number.isInteger(q.reviewStage) &&
      q.reviewStage >= 0 &&
      q.reviewStage < QUESTION_REVIEW_STEPS.length &&
      typeof q.reviewDueDay === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(q.reviewDueDay)
    ) {
      stage = q.reviewStage;
      dueDay = q.reviewDueDay;
    }
  } else {
    const attempts = [...(q.attempts || [])].sort((a, b) => a.answeredAt - b.answeredAt);
    for (let i = 0; i < attempts.length; i++) {
      const a = attempts[i];
      const d = dayKey(a.answeredAt);
      if (!a.correct) {
        stage = 0;
        dueDay = addDays(d, QUESTION_REVIEW_STEPS[0]);
      } else if (stage !== null) {
        const nextStage: number = stage + 1;
        if (nextStage < QUESTION_REVIEW_STEPS.length) {
          stage = nextStage;
          dueDay = addDays(d, QUESTION_REVIEW_STEPS[nextStage]);
        } else {
          stage = null;
          dueDay = null;
        }
      }
    }
  }

  if (stage === null || !dueDay) {
    return {
      stage: null,
      dueDay: null,
      isDueToday: false,
      intervalDays: null,
      daysUntilDue: null,
    };
  }

  return {
    stage,
    dueDay,
    isDueToday: dueDay <= today,
    intervalDays: QUESTION_REVIEW_STEPS[stage],
    daysUntilDue: diffDays(dueDay, today),
  };
}

/**
 * Calcula o próximo agendamento da questão ao responder:
 * - Erro: volta ao início (1 dia, estágio 0).
 * - Acerto durante o ciclo: avança para o próximo intervalo (3, 7, 15 dias) e encerra após 15d.
 * - Acerto fora do ciclo: permanece fora do ciclo.
 */
export function computeNextQuestionReview(
  q: StudyQuestion,
  isCorrect: boolean,
  now = Date.now(),
): QuestionReviewUpdate {
  const today = dayKey(now);
  if (!isCorrect) {
    return {
      reviewStage: 0,
      reviewDueDay: addDays(today, QUESTION_REVIEW_STEPS[0]),
      reviewGraduated: false,
    };
  }

  const cur = getQuestionReviewState(q, today);
  if (cur.stage !== null) {
    const nextStage = cur.stage + 1;
    if (nextStage < QUESTION_REVIEW_STEPS.length) {
      return {
        reviewStage: nextStage,
        reviewDueDay: addDays(today, QUESTION_REVIEW_STEPS[nextStage]),
        reviewGraduated: false,
      };
    }
    return {
      reviewStage: undefined,
      reviewDueDay: undefined,
      reviewGraduated: true,
    };
  }

  return {
    reviewStage: undefined,
    reviewDueDay: undefined,
    reviewGraduated: q.reviewGraduated,
  };
}

export function isQuestionDueToday(q: StudyQuestion, now = Date.now()): boolean {
  return getQuestionReviewState(q, dayKey(now)).isDueToday;
}

export function countDueQuestions(questions: StudyQuestion[], now = Date.now()): number {
  const today = dayKey(now);
  let count = 0;
  for (let i = 0; i < questions.length; i++) {
    if (getQuestionReviewState(questions[i], today).isDueToday) count++;
  }
  return count;
}

/**
 * Cor semântica do percentual de acerto em questões:
 * - abaixo de 60%: vermelho (--red)
 * - de 60% a 80% (inclusive): âmbar (--amber)
 * - acima de 80%: verde (--go)
 */
export function questionAccuracyColor(accuracyPct: number): string {
  if (accuracyPct < 60) return 'var(--red)';
  if (accuracyPct <= 80) return 'var(--amber)';
  return 'var(--go)';
}

export interface QuestionAccuracyBucket {
  total: number;
  correct: number;
  pct: number | null;
}

export interface AggregatedQuestionStats {
  overall: QuestionAccuracyBucket;
  bySubject: Record<string, QuestionAccuracyBucket>;
  byTopic: Record<string, QuestionAccuracyBucket>;
  bySubjectTopic: Record<string, QuestionAccuracyBucket>;
  byDay: Record<string, { total: number; correct: number }>;
}

function addBucket(
  map: Record<string, QuestionAccuracyBucket>,
  key: string,
  total: number,
  correct: number,
) {
  let b = map[key];
  if (!b) {
    b = { total: 0, correct: 0, pct: null };
    map[key] = b;
  }
  b.total += total;
  b.correct += correct;
  b.pct = b.total > 0 ? pct(b.correct, b.total) : null;
}

/**
 * Agrega estatísticas de questões combinando as tentativas do banco interno
 * com os registros manuais feitos no navegador (questionLogs).
 */
export function aggregateQuestionStats(
  questions: StudyQuestion[] = [],
  questionLogs: QuestionPracticeLog[] = [],
): AggregatedQuestionStats {
  const overall: QuestionAccuracyBucket = { total: 0, correct: 0, pct: null };
  const bySubject: Record<string, QuestionAccuracyBucket> = {};
  const byTopic: Record<string, QuestionAccuracyBucket> = {};
  const bySubjectTopic: Record<string, QuestionAccuracyBucket> = {};
  const byDay: Record<string, { total: number; correct: number }> = {};

  const addDay = (day: string, total: number, correct: number) => {
    const prev = byDay[day];
    if (prev) {
      prev.total += total;
      prev.correct += correct;
    } else {
      byDay[day] = { total, correct };
    }
  };

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const atts = q.attempts || [];
    if (!atts.length) continue;

    let qCorrect = 0;
    for (let j = 0; j < atts.length; j++) {
      const a = atts[j];
      const hit = a.correct ? 1 : 0;
      qCorrect += hit;
      addDay(dayKey(a.answeredAt), 1, hit);
    }

    const qTotal = atts.length;
    overall.total += qTotal;
    overall.correct += qCorrect;

    const subjKey = q.subjectId || (q.customSubject ? `custom:${q.customSubject}` : '');
    if (subjKey) addBucket(bySubject, subjKey, qTotal, qCorrect);
    if (q.topicId) {
      addBucket(byTopic, q.topicId, qTotal, qCorrect);
      if (q.subjectId) addBucket(bySubjectTopic, `${q.subjectId}::${q.topicId}`, qTotal, qCorrect);
    }
  }

  for (let i = 0; i < questionLogs.length; i++) {
    const log = questionLogs[i];
    const total = Math.max(0, Math.round(log.total || 0));
    if (total <= 0) continue;
    const correct = Math.max(0, Math.min(total, Math.round(log.correct || 0)));

    overall.total += total;
    overall.correct += correct;
    addDay(dayKey(log.at), total, correct);

    if (log.subjectId) addBucket(bySubject, log.subjectId, total, correct);
    if (log.topicId) {
      addBucket(byTopic, log.topicId, total, correct);
      if (log.subjectId) addBucket(bySubjectTopic, `${log.subjectId}::${log.topicId}`, total, correct);
    }
  }

  overall.pct = overall.total > 0 ? pct(overall.correct, overall.total) : null;

  return { overall, bySubject, byTopic, bySubjectTopic, byDay };
}

export interface NextStudyTopic {
  subject: Subject;
  topic: Topic;
}

/**
 * Encontra o próximo assunto pendente do edital para exibir na lista "Hoje" do Início.
 * Prioriza a continuação natural na matéria estudada por último; se todos dela estiverem
 * concluídos, segue para a próxima matéria com assunto pendente.
 */
export function findNextStudyTopic(
  subjects: Subject[],
  lastStudied?: LastStudied,
): NextStudyTopic | null {
  if (!subjects.length) return null;

  if (lastStudied?.subjectId) {
    const subjIdx = subjects.findIndex((s) => s.id === lastStudied.subjectId);
    if (subjIdx >= 0) {
      const subj = subjects[subjIdx];
      if (lastStudied.topicId) {
        const topicIdx = subj.topics.findIndex((t) => t.id === lastStudied.topicId);
        if (topicIdx >= 0) {
          // Se o assunto atual ainda não foi concluído, ele é o próximo;
          // se já foi concluído, pega o próximo pendente depois dele na mesma matéria.
          const startFrom = subj.topics[topicIdx].done ? topicIdx + 1 : topicIdx;
          for (let i = startFrom; i < subj.topics.length; i++) {
            if (!subj.topics[i].done) return { subject: subj, topic: subj.topics[i] };
          }
        }
      }
      const firstOpenInSame = subj.topics.find((t) => !t.done);
      if (firstOpenInSame) return { subject: subj, topic: firstOpenInSame };

      // Procura nas matérias seguintes (dando a volta)
      for (let offset = 1; offset < subjects.length; offset++) {
        const candidate = subjects[(subjIdx + offset) % subjects.length];
        const nextOpen = candidate.topics.find((t) => !t.done);
        if (nextOpen) return { subject: candidate, topic: nextOpen };
      }
      return null;
    }
  }

  for (let i = 0; i < subjects.length; i++) {
    const s = subjects[i];
    const open = s.topics.find((t) => !t.done);
    if (open) return { subject: s, topic: open };
  }

  return null;
}
