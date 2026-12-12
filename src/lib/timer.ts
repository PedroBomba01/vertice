import type { Data, SavedTimer, Session } from './types';
import { dayKey, todayKey, uid } from './util';

export const ANKI_SUBJECT_ID = '__anki__';

export interface Timer {
  running: boolean;
  subjectId?: string;
  startedAt: number | null; // início do trecho da matéria atual
  runStartedAt: number | null; // timestamp de quando a execução atual começou
  accrued: number; // ms já acumulados no trecho da matéria atual (antes da execução ativa)
  priorElapsed: number; // ms acumulados em trechos anteriores desta sessão do cronômetro
  sessionId: string | null; // sessão em `data.sessions` vinculada ao trecho atual
  sessionIds?: string[]; // todas as sessões criadas durante o ciclo atual
}

export function freshTimer(subjectId?: string): Timer {
  return {
    running: false,
    subjectId,
    startedAt: null,
    runStartedAt: null,
    accrued: 0,
    priorElapsed: 0,
    sessionId: null,
    sessionIds: [],
  };
}

export function timerSegmentElapsed(t: Pick<Timer, 'running' | 'runStartedAt' | 'accrued'>, now = Date.now()): number {
  const activeRun = t.running && t.runStartedAt ? Math.max(0, now - t.runStartedAt) : 0;
  return Math.max(0, t.accrued + activeRun);
}

export function timerTotalElapsed(t: Pick<Timer, 'running' | 'runStartedAt' | 'accrued' | 'priorElapsed'>, now = Date.now()): number {
  return Math.max(0, (t.priorElapsed || 0) + timerSegmentElapsed(t, now));
}

export function toSavedTimer(t: Timer, now = Date.now()): SavedTimer {
  const sessionIds = t.sessionIds?.length
    ? (t.sessionId && !t.sessionIds.includes(t.sessionId) ? [...t.sessionIds, t.sessionId] : t.sessionIds)
    : (t.sessionId ? [t.sessionId] : undefined);
  return {
    subjectId: t.subjectId,
    startedAt: t.startedAt,
    accrued: Math.max(0, Math.round(timerSegmentElapsed(t, now))),
    priorElapsed: Math.max(0, Math.round(t.priorElapsed || 0)),
    sessionId: t.sessionId,
    sessionIds,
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

  const wasBreak = saved.mode === 'short' || saved.mode === 'long';
  const subjectId = validSubject(saved.subjectId);
  const accrued = !wasBreak && Number.isFinite(saved.accrued) && saved.accrued >= 0 ? saved.accrued : 0;
  const priorElapsed = !wasBreak && Number.isFinite(saved.priorElapsed) && (saved.priorElapsed as number) >= 0 ? (saved.priorElapsed as number) : 0;
  const startedAt = !wasBreak && typeof saved.startedAt === 'number' && Number.isFinite(saved.startedAt) && saved.startedAt > 0 ? saved.startedAt : null;
  const savedAt = typeof saved.savedAt === 'number' && Number.isFinite(saved.savedAt) && saved.savedAt > 0 ? saved.savedAt : (startedAt ?? 0);
  const existingSessionId = !wasBreak && typeof saved.sessionId === 'string' && data.sessions.some((s) => s.id === saved.sessionId) ? saved.sessionId : null;
  const existingSessionIds = !wasBreak && Array.isArray(saved.sessionIds)
    ? saved.sessionIds.filter((id) => typeof id === 'string' && data.sessions.some((s) => s.id === id))
    : (existingSessionId ? [existingSessionId] : []);
  const sameDay = savedAt > 0 && dayKey(savedAt) === dayKey(now);

  if (!sameDay) {
    const synced = upsertFocusSession(data.sessions, {
      startedAt,
      accrued,
      subjectId,
      sessionId: existingSessionId,
      sessionIds: existingSessionIds,
    });
    return { timer: freshTimer(subjectId), sessions: synced.sessions, dirty: true };
  }

  if (startedAt || accrued > 0 || priorElapsed > 0) {
    const synced = upsertFocusSession(data.sessions, {
      startedAt,
      accrued,
      subjectId,
      sessionId: existingSessionId,
      sessionIds: existingSessionIds,
    });
    return {
      timer: {
        running: false,
        subjectId,
        startedAt,
        runStartedAt: null,
        accrued,
        priorElapsed,
        sessionId: synced.sessionId,
        sessionIds: synced.sessionIds,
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
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!m) return now;
  const [, y, mo, d] = m.map(Number);
  if (preserveTimeFrom) {
    const prev = new Date(preserveTimeFrom);
    return new Date(y, mo - 1, d, prev.getHours(), prev.getMinutes(), prev.getSeconds()).getTime();
  }
  if (dateKey === todayKey()) {
    const cur = new Date(now);
    return new Date(y, mo - 1, d, cur.getHours(), cur.getMinutes(), cur.getSeconds()).getTime();
  }
  return new Date(y, mo - 1, d, 12, 0, 0).getTime();
}
