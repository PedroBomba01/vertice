import type { Data, SavedTimer, Session, TimerSubjectBucket } from './types';
import { dayKey, uid } from './util';

export const ANKI_SUBJECT_ID = '__anki__';
export const MAX_TICK_GAP_MS = 60_000;
export const IDLE_PROMPT_SECONDS = 15 * 60;
const NONE_BUCKET_KEY = '__none__';

export interface Timer {
  running: boolean;
  subjectId?: string;
  startedAt: number | null; // início do trecho da matéria atual
  runStartedAt: number | null; // timestamp de quando a execução atual começou
  lastTickAt?: number | null; // último tick processado para detectar saltos > 60s
  accrued: number; // ms já acumulados na matéria atual neste ciclo (antes da execução ativa)
  priorElapsed: number; // ms acumulados nas demais matérias deste ciclo
  sessionId: string | null; // sessão em `data.sessions` vinculada à matéria atual
  sessionIds?: string[]; // todas as sessões criadas durante o ciclo atual
  buckets?: Record<string, TimerSubjectBucket>; // acumulador exato por matéria neste ciclo
}

export function timerBucketKey(subjectId?: string): string {
  return subjectId || NONE_BUCKET_KEY;
}

export function subjectIdFromBucketKey(key: string): string | undefined {
  return key === NONE_BUCKET_KEY ? undefined : key;
}

export function freshTimer(subjectId?: string): Timer {
  return {
    running: false,
    subjectId,
    startedAt: null,
    runStartedAt: null,
    lastTickAt: null,
    accrued: 0,
    priorElapsed: 0,
    sessionId: null,
    sessionIds: [],
    buckets: {},
  };
}

export function timerSegmentElapsed(t: Pick<Timer, 'running' | 'runStartedAt' | 'accrued'>, now = Date.now()): number {
  const activeRun = t.running && t.runStartedAt && Number.isFinite(now) ? Math.max(0, now - t.runStartedAt) : 0;
  const base = Number.isFinite(t.accrued) && t.accrued > 0 ? t.accrued : 0;
  return Math.max(0, base + activeRun);
}

export function timerTotalElapsed(t: Pick<Timer, 'running' | 'runStartedAt' | 'accrued' | 'priorElapsed'>, now = Date.now()): number {
  const prior = Number.isFinite(t.priorElapsed) && t.priorElapsed > 0 ? t.priorElapsed : 0;
  return Math.max(0, prior + timerSegmentElapsed(t, now));
}

function collectSessionIds(
  baseIds: string[] | undefined,
  sessionId: string | null | undefined,
  buckets?: Record<string, TimerSubjectBucket>,
): string[] {
  const set = new Set<string>();
  if (Array.isArray(baseIds)) {
    for (const id of baseIds) {
      if (id) set.add(id);
    }
  }
  if (sessionId) set.add(sessionId);
  if (buckets) {
    for (const b of Object.values(buckets)) {
      if (b?.sessionId) set.add(b.sessionId);
    }
  }
  return Array.from(set);
}

function cloneBucketsWithActive(t: Timer, segElapsed: number, now: number): Record<string, TimerSubjectBucket> {
  const out: Record<string, TimerSubjectBucket> = {};
  if (t.buckets && typeof t.buckets === 'object') {
    for (const [k, b] of Object.entries(t.buckets)) {
      if (!b || !Number.isFinite(b.accrued) || b.accrued < 0) continue;
      out[k] = {
        accrued: Math.max(0, Math.round(b.accrued)),
        startedAt: Number.isFinite(b.startedAt) && b.startedAt > 0 ? b.startedAt : now,
        sessionId: b.sessionId || null,
      };
    }
  }
  const activeKey = timerBucketKey(t.subjectId);
  if (segElapsed > 0 || t.sessionId || t.startedAt) {
    const prev = out[activeKey];
    out[activeKey] = {
      accrued: Math.max(0, Math.round(segElapsed)),
      startedAt: t.startedAt ?? prev?.startedAt ?? Math.max(1, now - segElapsed),
      sessionId: t.sessionId ?? prev?.sessionId ?? null,
    };
  }
  return out;
}

export function toSavedTimer(t: Timer, now = Date.now()): SavedTimer {
  const segElapsed = Math.max(0, Math.round(timerSegmentElapsed(t, now)));
  const buckets = cloneBucketsWithActive(t, segElapsed, now);
  const sessionIds = collectSessionIds(t.sessionIds, t.sessionId, buckets);
  const activeKey = timerBucketKey(t.subjectId);
  let otherPrior = 0;
  for (const [k, b] of Object.entries(buckets)) {
    if (k !== activeKey) otherPrior += b.accrued;
  }
  const priorElapsed = Math.max(Math.round(t.priorElapsed || 0), otherPrior);
  return {
    subjectId: t.subjectId,
    startedAt: t.startedAt,
    accrued: segElapsed,
    priorElapsed,
    sessionId: t.sessionId,
    sessionIds: sessionIds.length ? sessionIds : undefined,
    buckets: Object.keys(buckets).length ? buckets : undefined,
    savedAt: now,
  };
}

export function upsertFocusSession(
  sessions: Session[],
  timer: Pick<Timer, 'startedAt' | 'accrued' | 'subjectId' | 'sessionId' | 'sessionIds'>,
): { sessions: Session[]; sessionId: string | null; sessionIds: string[] } {
  const baseIds = timer.sessionIds ? [...timer.sessionIds] : [];
  if (timer.sessionId && !baseIds.includes(timer.sessionId)) baseIds.push(timer.sessionId);

  if (!timer.startedAt) {
    return { sessions, sessionId: timer.sessionId, sessionIds: baseIds };
  }
  const minutes = Math.round(timer.accrued / 60000);
  if (minutes < 1) {
    return { sessions, sessionId: timer.sessionId, sessionIds: baseIds };
  }
  if (timer.sessionId) {
    const idx = sessions.findIndex((s) => s.id === timer.sessionId);
    if (idx >= 0) {
      const cur = sessions[idx];
      if (cur.minutes === minutes && cur.subjectId === timer.subjectId) {
        return { sessions, sessionId: timer.sessionId, sessionIds: baseIds };
      }
      const next = [...sessions];
      next[idx] = { ...cur, minutes, subjectId: timer.subjectId };
      return { sessions: next, sessionId: timer.sessionId, sessionIds: baseIds };
    }
  }
  const id = timer.sessionId || uid();
  if (!baseIds.includes(id)) baseIds.push(id);
  return {
    sessions: [...sessions, { id, subjectId: timer.subjectId, start: timer.startedAt, minutes }],
    sessionId: id,
    sessionIds: baseIds,
  };
}

/**
 * Troca a matéria do cronômetro preservando cada milissegundo no balde exato de cada matéria.
 * Evita inflação de arredondamento (ex.: 10 trocas de 31s virando 10 min) e evita perda de trechos < 30s
 * (ex.: revisão mista de flashcards ou alternância entre PDFs/abas).
 */
export function switchTimerSubject(
  sessions: Session[],
  timer: Timer,
  nextSubjectId: string | undefined,
  now = Date.now(),
): { timer: Timer; sessions: Session[]; changed: boolean; persistedNow: boolean } {
  if (timer.subjectId === nextSubjectId) {
    return { timer, sessions, changed: false, persistedNow: false };
  }

  const segElapsed = timerSegmentElapsed(timer, now);
  const existingBuckets = timer.buckets && typeof timer.buckets === 'object' ? timer.buckets : {};
  const hasCycleStarted =
    timer.running
    || timer.startedAt !== null
    || segElapsed > 0
    || (timer.sessionIds?.length ?? 0) > 0
    || Object.keys(existingBuckets).length > 0;

  if (!hasCycleStarted) {
    return {
      timer: { ...timer, subjectId: nextSubjectId },
      sessions,
      changed: true,
      persistedNow: false,
    };
  }

  const curKey = timerBucketKey(timer.subjectId);
  const nextKey = timerBucketKey(nextSubjectId);
  const buckets: Record<string, TimerSubjectBucket> = {};
  for (const [k, b] of Object.entries(existingBuckets)) {
    if (!b || !Number.isFinite(b.accrued) || b.accrued < 0) continue;
    buckets[k] = { ...b };
  }

  let nextSessions = sessions;
  let persistedNow = false;

  // Transferência de cortesia: se o usuário iniciou "Sem matéria" há menos de 30s e logo entrou
  // em uma matéria real, transfere esses segundos iniciais para a primeira matéria detectada.
  const canTransferInitialNone =
    !timer.subjectId
    && Boolean(nextSubjectId)
    && segElapsed < 30000
    && !timer.sessionId
    && !buckets[NONE_BUCKET_KEY]?.sessionId;

  if (canTransferInitialNone) {
    delete buckets[NONE_BUCKET_KEY];
    const prevNext = buckets[nextKey];
    const combinedAccrued = (prevNext?.accrued || 0) + segElapsed;
    const combinedStart = prevNext?.startedAt ?? timer.startedAt ?? (now - segElapsed);
    const syncedNext = upsertFocusSession(nextSessions, {
      startedAt: combinedStart,
      accrued: combinedAccrued,
      subjectId: nextSubjectId,
      sessionId: prevNext?.sessionId ?? null,
      sessionIds: timer.sessionIds,
    });
    nextSessions = syncedNext.sessions;
    if (syncedNext.sessions !== sessions) persistedNow = true;
    buckets[nextKey] = {
      accrued: combinedAccrued,
      startedAt: combinedStart,
      sessionId: syncedNext.sessionId,
    };

    let otherPrior = 0;
    for (const [k, b] of Object.entries(buckets)) {
      if (k !== nextKey) otherPrior += b.accrued;
    }

    const nextTimer: Timer = {
      ...timer,
      subjectId: nextSubjectId,
      startedAt: combinedStart,
      runStartedAt: timer.running ? now : null,
      lastTickAt: timer.running ? now : null,
      accrued: combinedAccrued,
      priorElapsed: otherPrior,
      sessionId: syncedNext.sessionId,
      sessionIds: collectSessionIds(syncedNext.sessionIds, syncedNext.sessionId, buckets),
      buckets,
    };
    return { timer: nextTimer, sessions: nextSessions, changed: true, persistedNow };
  }

  // Salva/atualiza o balde e a sessão da matéria anterior
  const curStartedAt = timer.startedAt ?? buckets[curKey]?.startedAt ?? Math.max(1, now - segElapsed);
  const syncedCur = upsertFocusSession(nextSessions, {
    startedAt: curStartedAt,
    accrued: segElapsed,
    subjectId: timer.subjectId,
    sessionId: timer.sessionId ?? buckets[curKey]?.sessionId ?? null,
    sessionIds: timer.sessionIds,
  });
  nextSessions = syncedCur.sessions;
  if (syncedCur.sessions !== sessions || segElapsed >= 30000) persistedNow = true;

  if (segElapsed > 0 || syncedCur.sessionId) {
    buckets[curKey] = {
      accrued: segElapsed,
      startedAt: curStartedAt,
      sessionId: syncedCur.sessionId,
    };
  } else {
    delete buckets[curKey];
  }

  // Carrega o balde existente da próxima matéria (se já foi estudada neste mesmo ciclo)
  const targetBucket = buckets[nextKey];
  const nextAccrued = targetBucket?.accrued ?? 0;
  const nextSessionId = targetBucket?.sessionId ?? null;
  const nextStartedAt = targetBucket?.startedAt ?? (timer.running ? now : null);

  let otherPrior = 0;
  for (const [k, b] of Object.entries(buckets)) {
    if (k !== nextKey) otherPrior += b.accrued;
  }
  // Preserva eventual priorElapsed herdado de sessões antigas sem buckets detalhados
  const rawTotalBefore = (timer.priorElapsed || 0) + segElapsed;
  const accountedTotal = otherPrior + nextAccrued;
  const unbucketedCarry = Math.max(0, rawTotalBefore - accountedTotal);

  const nextTimer: Timer = {
    ...timer,
    subjectId: nextSubjectId,
    startedAt: nextStartedAt,
    runStartedAt: timer.running ? now : null,
    lastTickAt: timer.running ? now : null,
    accrued: nextAccrued,
    priorElapsed: otherPrior + unbucketedCarry,
    sessionId: nextSessionId,
    sessionIds: collectSessionIds(syncedCur.sessionIds, nextSessionId, buckets),
    buckets,
  };

  return { timer: nextTimer, sessions: nextSessions, changed: true, persistedNow };
}

/**
 * Consolida todos os baldes do ciclo atual em `data.sessions` e zera o cronômetro.
 */
export function commitTimerCycle(
  sessions: Session[],
  timer: Timer,
  now = Date.now(),
): { timer: Timer; sessions: Session[]; totalCountedMinutes: number } {
  const segElapsed = timerSegmentElapsed(timer, now);
  const buckets = cloneBucketsWithActive(timer, segElapsed, now);
  let nextSessions = sessions;
  const trackedIds = new Set<string>(collectSessionIds(timer.sessionIds, timer.sessionId, buckets));

  // Primeiro: sincroniza todos os baldes com >= 30s (ou já vinculados a uma sessão)
  for (const [k, b] of Object.entries(buckets)) {
    if (b.accrued < 30000 && !b.sessionId) continue;
    const subjId = subjectIdFromBucketKey(k);
    const synced = upsertFocusSession(nextSessions, {
      startedAt: b.startedAt || Math.max(1, now - b.accrued),
      accrued: b.accrued,
      subjectId: subjId,
      sessionId: b.sessionId,
      sessionIds: Array.from(trackedIds),
    });
    nextSessions = synced.sessions;
    if (synced.sessionId) trackedIds.add(synced.sessionId);
  }

  // Se nenhuma matéria atingiu 30s individualmente, mas o ciclo total teve >= 5s,
  // registra 1 minuto na matéria com maior tempo acumulado no ciclo
  const existingCounted = nextSessions
    .filter((s) => trackedIds.has(s.id))
    .reduce((sum, s) => sum + s.minutes, 0);

  const totalElapsed = timerTotalElapsed(timer, now);
  if (existingCounted === 0 && totalElapsed >= 5000) {
    let bestKey: string | null = null;
    let bestMs = -1;
    for (const [k, b] of Object.entries(buckets)) {
      if (b.accrued > bestMs || (b.accrued === bestMs && bestKey === NONE_BUCKET_KEY && k !== NONE_BUCKET_KEY)) {
        bestMs = b.accrued;
        bestKey = k;
      }
    }
    const chosenKey = bestKey ?? timerBucketKey(timer.subjectId);
    const chosenSubj = subjectIdFromBucketKey(chosenKey);
    const chosenStart = buckets[chosenKey]?.startedAt ?? timer.startedAt ?? Math.max(1, now - totalElapsed);
    const id = uid();
    nextSessions = [...nextSessions, { id, subjectId: chosenSubj, start: chosenStart, minutes: 1 }];
    trackedIds.add(id);
  }

  const totalCountedMinutes = nextSessions
    .filter((s) => trackedIds.has(s.id))
    .reduce((sum, s) => sum + s.minutes, 0);

  return {
    timer: freshTimer(timer.subjectId),
    sessions: nextSessions,
    totalCountedMinutes,
  };
}

/**
 * Se o cronômetro estiver rodando e virar a meia-noite, consolida o dia anterior
 * e continua contando limpo no novo dia mantendo a matéria ativa.
 */
export function rolloverTimerIfNewDay(
  sessions: Session[],
  timer: Timer,
  now = Date.now(),
): { rolled: boolean; timer: Timer; sessions: Session[] } {
  if (!timer.running || !timer.startedAt) {
    return { rolled: false, timer, sessions };
  }
  if (dayKey(timer.startedAt) === dayKey(now)) {
    return { rolled: false, timer, sessions };
  }
  const committed = commitTimerCycle(sessions, timer, now);
  const restarted: Timer = {
    ...freshTimer(timer.subjectId),
    running: true,
    startedAt: now,
    runStartedAt: now,
    lastTickAt: now,
  };
  return { rolled: true, timer: restarted, sessions: committed.sessions };
}

/**
 * Pausa o cronômetro exatamente no timestamp `at` (ex.: evento suspend ou lock-screen).
 */
export function pauseTimerAt(
  sessions: Session[],
  timer: Timer,
  at = Date.now(),
): { timer: Timer; sessions: Session[]; changed: boolean } {
  if (!timer.running) {
    return { timer, sessions, changed: false };
  }
  const safeAt = Number.isFinite(at) ? at : Date.now();
  const pauseAt = timer.runStartedAt ? Math.max(timer.runStartedAt, safeAt) : safeAt;
  const segElapsed = timerSegmentElapsed(timer, pauseAt);
  const startedAt = timer.startedAt ?? Math.max(1, pauseAt - segElapsed);
  const pausedTimer: Timer = {
    ...timer,
    running: false,
    runStartedAt: null,
    lastTickAt: null,
    startedAt,
    accrued: segElapsed,
  };
  const synced = upsertFocusSession(sessions, pausedTimer);
  const nextBuckets = { ...(timer.buckets || {}) };
  nextBuckets[timerBucketKey(pausedTimer.subjectId)] = {
    accrued: segElapsed,
    startedAt,
    sessionId: synced.sessionId,
  };
  const finalTimer: Timer = {
    ...pausedTimer,
    sessionId: synced.sessionId,
    sessionIds: collectSessionIds(synced.sessionIds, synced.sessionId, nextBuckets),
    buckets: nextBuckets,
  };
  return { timer: finalTimer, sessions: synced.sessions, changed: true };
}

/**
 * Processa um tick do cronômetro. Se passaram mais de 60 s desde o tick anterior
 * (ex.: hibernação, travamento ou salto de relógio), descarta esse intervalo.
 */
export function processTimerTick(
  sessions: Session[],
  timer: Timer,
  now = Date.now(),
  maxGapMs = MAX_TICK_GAP_MS,
): {
  timer: Timer;
  sessions: Session[];
  skippedGapMs: number;
  rolled: boolean;
  persistMode: 'none' | 'debounced' | 'now';
} {
  if (!timer.running) {
    return { timer, sessions, skippedGapMs: 0, rolled: false, persistMode: 'none' };
  }
  const prevTick = timer.lastTickAt ?? timer.runStartedAt ?? now;
  const delta = now - prevTick;

  if (delta > maxGapMs || delta < 0) {
    if (timer.startedAt && dayKey(timer.startedAt) !== dayKey(now)) {
      const committed = commitTimerCycle(sessions, timer, prevTick);
      const restarted: Timer = {
        ...freshTimer(timer.subjectId),
        running: true,
        startedAt: now,
        runStartedAt: now,
        lastTickAt: now,
      };
      return {
        timer: restarted,
        sessions: committed.sessions,
        skippedGapMs: Math.max(0, delta),
        rolled: true,
        persistMode: 'now',
      };
    }

    const segAtPrev = timerSegmentElapsed(timer, prevTick);
    const startedAt = timer.startedAt ?? Math.max(1, prevTick - segAtPrev);
    const folded: Timer = {
      ...timer,
      accrued: segAtPrev,
      startedAt,
      runStartedAt: now,
      lastTickAt: now,
    };
    const synced = upsertFocusSession(sessions, folded);
    const nextBuckets = { ...(timer.buckets || {}) };
    if (segAtPrev > 0 || synced.sessionId) {
      nextBuckets[timerBucketKey(folded.subjectId)] = {
        accrued: segAtPrev,
        startedAt,
        sessionId: synced.sessionId,
      };
    }
    const finalTimer: Timer = {
      ...folded,
      sessionId: synced.sessionId,
      sessionIds: collectSessionIds(synced.sessionIds, synced.sessionId, nextBuckets),
      buckets: nextBuckets,
    };
    return {
      timer: finalTimer,
      sessions: synced.sessions,
      skippedGapMs: Math.max(0, delta),
      rolled: false,
      persistMode: 'debounced',
    };
  }

  const rolled = rolloverTimerIfNewDay(sessions, timer, now);
  if (rolled.rolled) {
    return {
      timer: { ...rolled.timer, lastTickAt: now },
      sessions: rolled.sessions,
      skippedGapMs: 0,
      rolled: true,
      persistMode: 'now',
    };
  }

  const segElapsed = timerSegmentElapsed(timer, now);
  const currentMin = Math.round(segElapsed / 60000);
  const savedMin = Math.round(timer.accrued / 60000);
  if (currentMin !== savedMin && currentMin >= 1) {
    const startedAt = timer.startedAt ?? Math.max(1, now - segElapsed);
    const folded: Timer = {
      ...timer,
      accrued: segElapsed,
      runStartedAt: now,
      lastTickAt: now,
      startedAt,
    };
    const synced = upsertFocusSession(sessions, folded);
    const nextBuckets = { ...(timer.buckets || {}) };
    nextBuckets[timerBucketKey(folded.subjectId)] = {
      accrued: segElapsed,
      startedAt,
      sessionId: synced.sessionId,
    };
    const finalTimer: Timer = {
      ...folded,
      sessionId: synced.sessionId,
      sessionIds: collectSessionIds(synced.sessionIds, synced.sessionId, nextBuckets),
      buckets: nextBuckets,
    };
    return {
      timer: finalTimer,
      sessions: synced.sessions,
      skippedGapMs: 0,
      rolled: false,
      persistMode: 'debounced',
    };
  }

  return {
    timer: { ...timer, lastTickAt: now },
    sessions,
    skippedGapMs: 0,
    rolled: false,
    persistMode: 'none',
  };
}

/**
 * Desconta um período de inatividade do cronômetro e ajusta (ou remove) a sessão vinculada.
 */
export function deductTimerIdle(
  sessions: Session[],
  timer: Timer,
  deductMs: number,
  now = Date.now(),
): { timer: Timer; sessions: Session[]; deductedMs: number } {
  const deduct = Math.max(0, Math.round(deductMs));
  if (deduct <= 0) {
    return { timer, sessions, deductedMs: 0 };
  }
  const segElapsed = timerSegmentElapsed(timer, now);
  const actualDeduct = Math.min(segElapsed, deduct);
  const nextAccrued = Math.max(0, segElapsed - actualDeduct);
  const nextMinutes = Math.round(nextAccrued / 60000);

  let nextSessions = sessions;
  let nextSessionId = timer.sessionId;
  let nextSessionIds = timer.sessionIds ? [...timer.sessionIds] : [];
  const nextBuckets = { ...(timer.buckets || {}) };
  const activeKey = timerBucketKey(timer.subjectId);

  if (nextMinutes < 1) {
    if (nextSessionId) {
      nextSessions = sessions.filter((s) => s.id !== nextSessionId);
      nextSessionIds = nextSessionIds.filter((id) => id !== nextSessionId);
      nextSessionId = null;
    }
    if (nextAccrued > 0) {
      nextBuckets[activeKey] = {
        accrued: nextAccrued,
        startedAt: timer.startedAt ?? Math.max(1, now - nextAccrued),
        sessionId: null,
      };
    } else {
      delete nextBuckets[activeKey];
    }
  } else {
    const startedAt = timer.startedAt ?? Math.max(1, now - nextAccrued);
    const synced = upsertFocusSession(sessions, {
      startedAt,
      accrued: nextAccrued,
      subjectId: timer.subjectId,
      sessionId: timer.sessionId,
      sessionIds: timer.sessionIds,
    });
    nextSessions = synced.sessions;
    nextSessionId = synced.sessionId;
    nextSessionIds = synced.sessionIds;
    nextBuckets[activeKey] = {
      accrued: nextAccrued,
      startedAt,
      sessionId: synced.sessionId,
    };
  }

  const nextTimer: Timer = {
    ...timer,
    accrued: nextAccrued,
    runStartedAt: timer.running ? now : null,
    lastTickAt: timer.running ? now : null,
    startedAt: nextAccrued > 0 || timer.running ? (timer.startedAt ?? now) : null,
    sessionId: nextSessionId,
    sessionIds: collectSessionIds(nextSessionIds, nextSessionId, nextBuckets),
    buckets: nextBuckets,
  };

  return { timer: nextTimer, sessions: nextSessions, deductedMs: actualDeduct };
}

export function restoreTimer(
  data: Data,
  now = Date.now(),
): { timer: Timer; sessions: Session[]; dirty: boolean } {
  const validSubject = (id?: string) =>
    id && (id === ANKI_SUBJECT_ID || data.subjects.some((s) => s.id === id)) ? id : undefined;

  const saved = data.timer;
  if (!saved || typeof saved !== 'object') {
    return { timer: freshTimer(), sessions: data.sessions, dirty: false };
  }

  const legacyMode = (saved as { mode?: unknown }).mode;
  const wasBreak = legacyMode === 'short' || legacyMode === 'long';
  const subjectId = validSubject(saved.subjectId);
  const accrued = !wasBreak && Number.isFinite(saved.accrued) && saved.accrued >= 0 ? saved.accrued : 0;
  const priorElapsed = !wasBreak && Number.isFinite(saved.priorElapsed) && (saved.priorElapsed as number) >= 0 ? (saved.priorElapsed as number) : 0;
  const startedAt = !wasBreak && typeof saved.startedAt === 'number' && Number.isFinite(saved.startedAt) && saved.startedAt > 0 ? saved.startedAt : null;
  const savedAt = typeof saved.savedAt === 'number' && Number.isFinite(saved.savedAt) && saved.savedAt > 0 ? saved.savedAt : (startedAt ?? 0);
  const existingSessionId = !wasBreak && typeof saved.sessionId === 'string' && data.sessions.some((s) => s.id === saved.sessionId) ? saved.sessionId : null;
  const existingSessionIds = !wasBreak && Array.isArray(saved.sessionIds)
    ? saved.sessionIds.filter((id) => typeof id === 'string' && data.sessions.some((s) => s.id === id))
    : (existingSessionId ? [existingSessionId] : []);

  const restoredBuckets: Record<string, TimerSubjectBucket> = {};
  if (!wasBreak && saved.buckets && typeof saved.buckets === 'object') {
    for (const [k, b] of Object.entries(saved.buckets)) {
      if (!b || typeof b !== 'object' || !Number.isFinite(b.accrued) || b.accrued < 0) continue;
      const rawSubj = subjectIdFromBucketKey(k);
      const safeSubj = validSubject(rawSubj);
      const targetKey = timerBucketKey(safeSubj);
      const validSid = typeof b.sessionId === 'string' && data.sessions.some((s) => s.id === b.sessionId) ? b.sessionId : null;
      const prev = restoredBuckets[targetKey];
      if (prev) {
        restoredBuckets[targetKey] = {
          accrued: prev.accrued + b.accrued,
          startedAt: Math.min(prev.startedAt, b.startedAt || prev.startedAt),
          sessionId: prev.sessionId || validSid,
        };
      } else {
        restoredBuckets[targetKey] = {
          accrued: b.accrued,
          startedAt: Number.isFinite(b.startedAt) && b.startedAt > 0 ? b.startedAt : (startedAt ?? savedAt ?? now),
          sessionId: validSid,
        };
      }
    }
  }

  const sameDay = savedAt > 0 && dayKey(savedAt) === dayKey(now);

  if (!sameDay) {
    let nextSessions = data.sessions;
    const activeKey = timerBucketKey(subjectId);
    if (!restoredBuckets[activeKey] && (startedAt || accrued > 0)) {
      restoredBuckets[activeKey] = {
        accrued,
        startedAt: startedAt ?? savedAt ?? now,
        sessionId: existingSessionId,
      };
    }
    for (const [k, b] of Object.entries(restoredBuckets)) {
      const synced = upsertFocusSession(nextSessions, {
        startedAt: b.startedAt,
        accrued: b.accrued,
        subjectId: subjectIdFromBucketKey(k),
        sessionId: b.sessionId,
        sessionIds: existingSessionIds,
      });
      nextSessions = synced.sessions;
    }
    return { timer: freshTimer(subjectId), sessions: nextSessions, dirty: true };
  }

  if (startedAt || accrued > 0 || priorElapsed > 0 || Object.keys(restoredBuckets).length > 0) {
    const synced = upsertFocusSession(data.sessions, {
      startedAt,
      accrued,
      subjectId,
      sessionId: existingSessionId,
      sessionIds: existingSessionIds,
    });
    const activeKey = timerBucketKey(subjectId);
    if (accrued > 0 || synced.sessionId) {
      restoredBuckets[activeKey] = {
        accrued,
        startedAt: startedAt ?? restoredBuckets[activeKey]?.startedAt ?? now,
        sessionId: synced.sessionId,
      };
    }
    return {
      timer: {
        running: false,
        subjectId,
        startedAt,
        runStartedAt: null,
        accrued,
        priorElapsed,
        sessionId: synced.sessionId,
        sessionIds: collectSessionIds(synced.sessionIds, synced.sessionId, restoredBuckets),
        buckets: restoredBuckets,
      },
      sessions: synced.sessions,
      dirty: synced.sessions !== data.sessions || synced.sessionId !== (saved.sessionId ?? null) || subjectId !== saved.subjectId || wasBreak,
    };
  }

  return {
    timer: freshTimer(subjectId),
    sessions: data.sessions,
    dirty: subjectId !== saved.subjectId || wasBreak,
  };
}

/**
 * Converte uma data YYYY-MM-DD (e hora opcional) em timestamp local consistente.
 * Para hoje, usa o horário atual (ou o horário informado); para outros dias, usa 12:00 local.
 */
export function sessionTimestampForDay(dateKey: string, now = Date.now(), preserveTimeFrom?: number): number {
  const trimmed = dateKey.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!m) return now;
  const [, y, mo, d] = m.map(Number);
  if (preserveTimeFrom) {
    const prev = new Date(preserveTimeFrom);
    return new Date(y, mo - 1, d, prev.getHours(), prev.getMinutes(), prev.getSeconds()).getTime();
  }
  if (trimmed === dayKey(now)) {
    const cur = new Date(now);
    return new Date(y, mo - 1, d, cur.getHours(), cur.getMinutes(), cur.getSeconds()).getTime();
  }
  return new Date(y, mo - 1, d, 12, 0, 0).getTime();
}
