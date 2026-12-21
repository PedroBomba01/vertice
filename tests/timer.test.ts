import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  commitTimerCycle,
  freshTimer,
  restoreTimer,
  rolloverTimerIfNewDay,
  sessionTimestampForDay,
  switchTimerSubject,
  timerSegmentElapsed,
  timerTotalElapsed,
  toSavedTimer,
  upsertFocusSession,
} from '../src/lib/timer';
import { getVisibleStations, STATIONS } from '../src/lib/audio';
import type { Data, Settings } from '../src/lib/types';
import { dayKey, fmtStopwatch } from '../src/lib/util';

const baseSettings: Settings = {
  name: 'Pedro',
  exam: 'CBMERJ',
  examDate: '',
  goalMinutes: 180,
  focus: 40,
  ankiFocus: 10,
  short: 5,
  long: 15,
  longEvery: 4,
  autoStart: false,
  chime: true,
  notifications: true,
  theme: 'dark',
  floatingTimer: true,
};

const makeData = (overrides: Partial<Data> = {}): Data => ({
  version: 1,
  settings: baseSettings,
  subjects: [
    { id: 's1', name: 'Física', ink: 'azul', weight: 1, topics: [] },
    { id: 's2', name: 'Português', ink: 'verde', weight: 1, topics: [] },
  ],
  tasks: [],
  shortcuts: [],
  sessions: [],
  stations: [],
  hiddenStations: [],
  pdfs: [],
  summaries: [],
  questions: [],
  essays: [],
  trash: [],
  ...overrides,
});

describe('cronômetro automático e sessões de estudo', () => {
  it('calcula tempo corrido do segmento e total acumulado corretamente', () => {
    const t0 = 1_000_000;
    const t = {
      ...freshTimer('s1'),
      running: true,
      startedAt: t0 - 60_000,
      runStartedAt: t0,
      accrued: 120_000,
      priorElapsed: 600_000,
    };
    assert.equal(timerSegmentElapsed(t, t0 + 30_000), 150_000);
    assert.equal(timerTotalElapsed(t, t0 + 30_000), 750_000);
    assert.equal(fmtStopwatch(750_000), '12:30');
    assert.equal(fmtStopwatch(3_665_000), '1:01:05');
  });

  it('grava e atualiza sessão de foco sem duplicar', () => {
    const start = Date.now() - 20 * 60000;
    const first = upsertFocusSession([], {
      startedAt: start,
      accrued: 15 * 60000,
      subjectId: 's1',
      sessionId: null,
      sessionIds: [],
    });
    assert.equal(first.sessions.length, 1);
    assert.equal(first.sessions[0].minutes, 15);
    assert.ok(first.sessionId);

    const updated = upsertFocusSession(first.sessions, {
      startedAt: start,
      accrued: 22 * 60000,
      subjectId: 's1',
      sessionId: first.sessionId,
      sessionIds: first.sessionIds,
    });
    assert.equal(updated.sessions.length, 1);
    assert.equal(updated.sessions[0].minutes, 22);
  });

  it('acumula milissegundos exatos por matéria em trocas rápidas (ex.: revisão mista de flashcards) sem inflar nem perder segundos', () => {
    const t0 = 10_000_000;
    let timer = { ...freshTimer('s1'), running: true, startedAt: t0, runStartedAt: t0 };
    let sessions: Data['sessions'] = [];

    // 20s em s1 -> troca para s2
    let step = switchTimerSubject(sessions, timer, 's2', t0 + 20_000);
    timer = step.timer;
    sessions = step.sessions;
    assert.equal(timerTotalElapsed(timer, t0 + 20_000), 20_000);

    // 25s em s2 -> volta para s1
    step = switchTimerSubject(sessions, timer, 's1', t0 + 45_000);
    timer = step.timer;
    sessions = step.sessions;
    assert.equal(timerTotalElapsed(timer, t0 + 45_000), 45_000);
    assert.equal(timer.accrued, 20_000);

    // +40s em s1 (total s1 = 60s) -> troca para s2
    step = switchTimerSubject(sessions, timer, 's2', t0 + 85_000);
    timer = step.timer;
    sessions = step.sessions;
    assert.equal(timerTotalElapsed(timer, t0 + 85_000), 85_000);
    assert.equal(sessions.filter((s) => s.subjectId === 's1').length, 1);
    assert.equal(sessions.find((s) => s.subjectId === 's1')?.minutes, 1);

    // +35s em s2 (total s2 = 60s) -> consolida o ciclo
    const committed = commitTimerCycle(sessions, timer, t0 + 120_000);
    assert.equal(committed.sessions.length, 2);
    assert.equal(committed.sessions.find((s) => s.subjectId === 's1')?.minutes, 1);
    assert.equal(committed.sessions.find((s) => s.subjectId === 's2')?.minutes, 1);
    assert.equal(committed.totalCountedMinutes, 2);
  });

  it('transfere segundos iniciais (<30s) de Sem matéria para a primeira matéria detectada', () => {
    const t0 = 20_000_000;
    const timer = { ...freshTimer(undefined), running: true, startedAt: t0, runStartedAt: t0 };
    const step = switchTimerSubject([], timer, 's1', t0 + 18_000);
    assert.equal(step.timer.subjectId, 's1');
    assert.equal(step.timer.accrued, 18_000);
    assert.equal(step.timer.priorElapsed, 0);
    assert.equal(step.sessions.length, 0);
  });

  it('consolida o dia anterior e continua rodando limpo ao virar a meia-noite', () => {
    const beforeMidnight = new Date(2026, 5, 10, 23, 55, 0).getTime();
    const afterMidnight = new Date(2026, 5, 11, 0, 1, 0).getTime();
    const timer = {
      ...freshTimer('s1'),
      running: true,
      startedAt: beforeMidnight,
      runStartedAt: beforeMidnight,
    };
    const res = rolloverTimerIfNewDay([], timer, afterMidnight);
    assert.equal(res.rolled, true);
    assert.equal(res.sessions.length, 1);
    assert.equal(res.sessions[0].subjectId, 's1');
    assert.equal(res.sessions[0].minutes, 6);
    assert.equal(res.timer.running, true);
    assert.equal(res.timer.subjectId, 's1');
    assert.equal(res.timer.accrued, 0);
    assert.equal(res.timer.startedAt, afterMidnight);
  });

  it('restaura cronômetro pausado no mesmo dia e limpa matéria removida', () => {
    const now = new Date(2026, 5, 10, 14, 0, 0).getTime();
    const data = makeData({
      timer: {
        subjectId: 'removida',
        startedAt: now - 25 * 60000,
        accrued: 25 * 60000,
        priorElapsed: 10 * 60000,
        sessionId: null,
        savedAt: now - 60000,
      },
    });
    const res = restoreTimer(data, now);
    assert.equal(res.timer.running, false);
    assert.equal(res.timer.accrued, 25 * 60000);
    assert.equal(res.timer.priorElapsed, 10 * 60000);
    assert.equal(res.timer.subjectId, undefined);
    assert.equal(res.sessions.length, 1);
    assert.equal(res.sessions[0].minutes, 25);
    assert.equal(res.dirty, true);
  });

  it('preserva e consolida múltiplos baldes salvos em virada de dia', () => {
    const yesterday = new Date(2026, 5, 9, 20, 0, 0).getTime();
    const today = new Date(2026, 5, 10, 9, 0, 0).getTime();
    const saved = toSavedTimer(
      {
        ...freshTimer('s2'),
        running: false,
        startedAt: yesterday + 120_000,
        accrued: 120_000,
        priorElapsed: 180_000,
        buckets: {
          s1: { accrued: 180_000, startedAt: yesterday, sessionId: null },
          s2: { accrued: 120_000, startedAt: yesterday + 120_000, sessionId: null },
        },
      },
      yesterday + 300_000,
    );
    const res = restoreTimer(makeData({ timer: saved }), today);
    assert.equal(res.sessions.length, 2);
    assert.equal(res.sessions.find((s) => s.subjectId === 's1')?.minutes, 3);
    assert.equal(res.sessions.find((s) => s.subjectId === 's2')?.minutes, 2);
  });

  it('consolida sessão pendente e zera cronômetro de dia anterior mantendo última matéria', () => {
    const yesterday = new Date(2026, 5, 9, 20, 0, 0).getTime();
    const today = new Date(2026, 5, 10, 9, 0, 0).getTime();
    const data = makeData({
      timer: {
        subjectId: 's1',
        startedAt: yesterday,
        accrued: 30 * 60000,
        priorElapsed: 15 * 60000,
        sessionId: null,
        savedAt: yesterday + 30 * 60000,
      },
    });
    const res = restoreTimer(data, today);
    assert.equal(res.sessions.length, 1);
    assert.equal(res.sessions[0].minutes, 30);
    assert.equal(res.timer.accrued, 0);
    assert.equal(res.timer.priorElapsed, 0);
    assert.equal(res.timer.startedAt, null);
    assert.equal(res.timer.subjectId, 's1');
  });

  it('ignora pausa antiga do pomodoro legado ao restaurar', () => {
    const now = new Date(2026, 5, 10, 14, 0, 0).getTime();
    const data = makeData({
      timer: {
        mode: 'short',
        remaining: 3 * 60000,
        completed: 1,
        subjectId: 's1',
        startedAt: now - 2 * 60000,
        accrued: 2 * 60000,
        sessionId: null,
        savedAt: now - 30000,
      },
    });
    const res = restoreTimer(data, now);
    assert.equal(res.sessions.length, 0);
    assert.equal(res.timer.accrued, 0);
    assert.equal(res.timer.subjectId, 's1');
  });

  it('converte data manual para timestamp do dia correto preservando horário opcional', () => {
    const refNow = new Date(2026, 3, 15, 21, 42, 10).getTime();
    const sameDayTs = sessionTimestampForDay('2026-04-15', refNow);
    assert.equal(dayKey(sameDayTs), '2026-04-15');
    assert.equal(new Date(sameDayTs).getHours(), 21);
    assert.equal(new Date(sameDayTs).getMinutes(), 42);

    const otherDayTs = sessionTimestampForDay('2026-04-14', refNow);
    assert.equal(dayKey(otherDayTs), '2026-04-14');
    assert.equal(new Date(otherDayTs).getHours(), 12);

    const prev = new Date(2026, 3, 10, 18, 35, 0).getTime();
    const moved = sessionTimestampForDay('2026-04-12', refNow, prev);
    assert.equal(dayKey(moved), '2026-04-12');
    assert.equal(new Date(moved).getHours(), 18);
    assert.equal(new Date(moved).getMinutes(), 35);
  });

  it('filtra rádios padrão excluídas e combina com personalizadas', () => {
    const firstId = STATIONS[0].id;
    const custom = [{ id: 'c1', name: 'Minha Rádio', genre: 'Minhas rádios', description: 'Teste', urls: ['https://example.com/stream.mp3'], custom: true }];
    const visible = getVisibleStations(custom, [firstId]);
    assert.equal(visible.some((s) => s.id === firstId), false);
    assert.equal(visible.some((s) => s.id === 'c1'), true);
    assert.equal(visible.length, STATIONS.length - 1 + 1);
  });
});
