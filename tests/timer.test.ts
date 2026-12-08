import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANKI_SUBJECT_ID,
  durationOf,
  restoreTimer,
  sessionTimestampForDay,
  upsertFocusSession,
} from '../src/lib/timer';
import type { Data, Settings } from '../src/lib/types';
import { dayKey } from '../src/lib/util';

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
  sound: true,
  theme: 'dark',
  floatingTimer: true,
};

const makeData = (overrides: Partial<Data> = {}): Data => ({
  version: 1,
  settings: baseSettings,
  subjects: [{ id: 's1', name: 'Física', ink: 'azul', topics: [] }],
  tasks: [],
  shortcuts: [],
  sessions: [],
  pdfs: [],
  summaries: [],
  questions: [],
  essays: [],
  trash: [],
  ...overrides,
});

describe('timer e sessões de foco', () => {
  it('calcula duração padrão e duração especial do Anki', () => {
    assert.equal(durationOf(baseSettings, 'focus', 's1'), 40 * 60000);
    assert.equal(durationOf(baseSettings, 'focus', ANKI_SUBJECT_ID), 10 * 60000);
    assert.equal(durationOf(baseSettings, 'short'), 5 * 60000);
    assert.equal(durationOf(baseSettings, 'long'), 15 * 60000);
  });

  it('grava e atualiza sessão de foco sem duplicar', () => {
    const start = Date.now() - 20 * 60000;
    const first = upsertFocusSession([], {
      mode: 'focus',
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
      mode: 'focus',
      startedAt: start,
      accrued: 22 * 60000,
      subjectId: 's1',
      sessionId: first.sessionId,
      sessionIds: first.sessionIds,
    });
    assert.equal(updated.sessions.length, 1);
    assert.equal(updated.sessions[0].minutes, 22);
  });

  it('restaura timer pausado no mesmo dia e limpa matéria removida', () => {
    const now = new Date(2026, 5, 10, 14, 0, 0).getTime();
    const data = makeData({
      timer: {
        mode: 'focus',
        remaining: 15 * 60000,
        completed: 1,
        subjectId: 'removida',
        startedAt: now - 25 * 60000,
        accrued: 25 * 60000,
        sessionId: null,
        savedAt: now - 60000,
      },
    });
    const res = restoreTimer(data, now);
    assert.equal(res.timer.running, false);
    assert.equal(res.timer.remaining, 15 * 60000);
    assert.equal(res.timer.subjectId, undefined);
    assert.equal(res.sessions.length, 1);
    assert.equal(res.sessions[0].minutes, 25);
    assert.equal(res.dirty, true);
  });

  it('consolida sessão pendente e zera cronômetro de dia anterior', () => {
    const yesterday = new Date(2026, 5, 9, 20, 0, 0).getTime();
    const today = new Date(2026, 5, 10, 9, 0, 0).getTime();
    const data = makeData({
      timer: {
        mode: 'focus',
        remaining: 10 * 60000,
        completed: 2,
        subjectId: 's1',
        startedAt: yesterday,
        accrued: 30 * 60000,
        sessionId: null,
        savedAt: yesterday + 30 * 60000,
      },
    });
    const res = restoreTimer(data, today);
    assert.equal(res.sessions.length, 1);
    assert.equal(res.sessions[0].minutes, 30);
    assert.equal(res.timer.remaining, 40 * 60000);
    assert.equal(res.timer.startedAt, null);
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
});
