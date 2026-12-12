import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  freshTimer,
  restoreTimer,
  sessionTimestampForDay,
  timerSegmentElapsed,
  timerTotalElapsed,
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
  subjects: [{ id: 's1', name: 'Física', ink: 'azul', weight: 1, topics: [] }],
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
    const ts = sessionTimestampForDay('2026-04-15');
    assert.equal(dayKey(ts), '2026-04-15');

    const prev = new Date(2026, 3, 10, 18, 35, 0).getTime();
    const moved = sessionTimestampForDay('2026-04-12', Date.now(), prev);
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
