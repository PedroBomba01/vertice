import type { Data, SavedTimer, Session, Settings, TimerMode } from './types';
import { dayKey, todayKey, uid } from './util';

export const ANKI_SUBJECT_ID = '__anki__';

export interface Timer {
  mode: TimerMode;
  running: boolean;
  endsAt: number | null;
  remaining: number; // ms
  completed: number; // focos concluídos no ciclo
  subjectId?: string;
  startedAt: number | null;
  accrued: number; // ms de foco já contados no trecho da matéria atual
  sessionId: string | null; // sessão em `data.sessions` vinculada ao trecho atual
  sessionIds?: string[]; // todas as sessões criadas durante o ciclo de foco atual
}

export const durationOf = (s: Settings, m: TimerMode, subjectId?: string): number => {
  if (m === 'focus') {
    const mins = subjectId === ANKI_SUBJECT_ID ? (s.ankiFocus ?? 10) : s.focus;
    return mins * 60000;
  }
  return (m === 'short' ? s.short : s.long) * 60000;
};

export function toSavedTimer(t: Timer, now = Date.now()): SavedTimer {
  const sessionIds = t.sessionIds?.length
    ? (t.sessionId && !t.sessionIds.includes(t.sessionId) ? [...t.sessionIds, t.sessionId] : t.sessionIds)
    : (t.sessionId ? [t.sessionId] : undefined);
  return {
    mode: t.mode,
    remaining: Math.max(0, Math.round(t.remaining)),
    completed: t.completed,
    subjectId: t.subjectId,
    startedAt: t.startedAt,
    accrued: Math.max(0, Math.round(t.accrued)),
    sessionId: t.sessionId,
    sessionIds,
    savedAt: now,
  };
}

export function upsertFocusSession(
  sessions: Session[],
  timer: Pick<Timer, 'mode' | 'startedAt' | 'accrued' | 'subjectId' | 'sessionId' | 'sessionIds'>,
): { sessions: Session[]; sessionId: string | null; sessionIds: string[] } {
  const baseIds = timer.sessionIds ? [...timer.sessionIds] : [];
  if (timer.sessionId && !baseIds.includes(timer.sessionId)) baseIds.push(timer.sessionId);

  if (timer.mode !== 'focus' || !timer.startedAt) {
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
  const fresh = (subjectId?: string): Timer => ({
    mode: 'focus',
    running: false,
    endsAt: null,
    remaining: durationOf(data.settings, 'focus', subjectId),
    completed: 0,
    subjectId,
    startedAt: null,
    accrued: 0,
    sessionId: null,
    sessionIds: [],
  });

  const saved = data.timer;
  if (!saved || typeof saved !== 'object') {
    return { timer: fresh(), sessions: data.sessions, dirty: false };
  }

  const mode: TimerMode = saved.mode === 'short' || saved.mode === 'long' ? saved.mode : 'focus';
  const subjectId = validSubject(saved.subjectId);
  const completed = Number.isFinite(saved.completed) && saved.completed >= 0 ? Math.floor(saved.completed) : 0;
  const accrued = Number.isFinite(saved.accrued) && saved.accrued >= 0 ? saved.accrued : 0;
  const startedAt = typeof saved.startedAt === 'number' && Number.isFinite(saved.startedAt) && saved.startedAt > 0 ? saved.startedAt : null;
  const savedAt = typeof saved.savedAt === 'number' && Number.isFinite(saved.savedAt) && saved.savedAt > 0 ? saved.savedAt : (startedAt ?? 0);
  const existingSessionId = typeof saved.sessionId === 'string' && data.sessions.some((s) => s.id === saved.sessionId) ? saved.sessionId : null;
  const existingSessionIds = Array.isArray(saved.sessionIds)
    ? saved.sessionIds.filter((id) => typeof id === 'string' && data.sessions.some((s) => s.id === id))
    : (existingSessionId ? [existingSessionId] : []);
  const fullDuration = durationOf(data.settings, mode, subjectId);
  const remaining = typeof saved.remaining === 'number' && Number.isFinite(saved.remaining) ? saved.remaining : fullDuration;
  const sameDay = savedAt > 0 && dayKey(savedAt) === dayKey(now);

  if (!sameDay) {
    const synced = upsertFocusSession(data.sessions, { mode, startedAt, accrued, subjectId, sessionId: existingSessionId, sessionIds: existingSessionIds });
    return { timer: fresh(subjectId), sessions: synced.sessions, dirty: true };
  }

  if (startedAt && remaining > 0) {
    const synced = upsertFocusSession(data.sessions, { mode, startedAt, accrued, subjectId, sessionId: existingSessionId, sessionIds: existingSessionIds });
    return {
      timer: {
        mode,
        running: false,
        endsAt: null,
        remaining,
        completed,
        subjectId,
        startedAt,
        accrued,
        sessionId: synced.sessionId,
        sessionIds: synced.sessionIds,
      },
      sessions: synced.sessions,
      dirty: synced.sessions !== data.sessions || synced.sessionId !== (saved.sessionId ?? null) || subjectId !== saved.subjectId,
    };
  }

  const synced = upsertFocusSession(data.sessions, { mode, startedAt, accrued, subjectId, sessionId: existingSessionId, sessionIds: existingSessionIds });
  return {
    timer: {
      mode,
      running: false,
      endsAt: null,
      remaining: fullDuration,
      completed,
      subjectId,
      startedAt: null,
      accrued: 0,
      sessionId: null,
      sessionIds: [],
    },
    sessions: synced.sessions,
    dirty: synced.sessions !== data.sessions || Boolean(startedAt) || subjectId !== saved.subjectId,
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
