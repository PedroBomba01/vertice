import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ArrowRight, BookOpenCheck, FileText, Flame, Layers, ListChecks, NotebookText, Pencil, Plus, RotateCcw } from 'lucide-react';
import { ANKI_SUBJECT_ID, useStore } from '../lib/store';
import type { Session } from '../lib/types';
import { addDays, dayKey, diffDays, fmtMinutes, greeting, inkHex, longDate, pct, relDay, shortDate, subjectPctColor, subjectStats, todayKey, todayStudyColor, weekdayShort, weekStudyColor } from '../lib/util';
import { buildReviewQueue } from '../lib/fsrs';
import { countDueQuestions, findNextStudyTopic } from '../lib/questionReview';
import { Check, Collapse, Mark, inkVar } from '../components/ui';
import { SessionModal } from '../components/SessionModal';
import { shouldIgnoreViewShortcut } from '../lib/uiGuards';

const NO_SUBJECT_ID = '_';
const RANGE_STORAGE_KEY = 'vertice-dash-range-v1';
type RangeDays = 14 | 30 | 90;

function loadSavedRange(): RangeDays {
  try {
    const v = Number(localStorage.getItem(RANGE_STORAGE_KEY));
    if (v === 14 || v === 30 || v === 90) return v;
  } catch {}
  return 14;
}

export default function Dashboard() {
  const subjects = useStore((s) => s.data.subjects);
  const sessions = useStore((s) => s.data.sessions);
  const tasks = useStore((s) => s.data.tasks);
  const settings = useStore((s) => s.data.settings);
  const questions = useStore((s) => s.data.questions) || [];
  const questionLogs = useStore((s) => s.data.questionLogs) || [];
  const flashcards = useStore((s) => s.data.flashcards) || [];
  const flashcardLogs = useStore((s) => s.data.flashcardLogs) || [];
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const summaries = useStore((s) => s.data.summaries) || [];
  const lastStudied = useStore((s) => s.data.lastStudied);
  const { go, selectSubject, openTopic, openPdf, openSummary, openDueQuestions, setCourseTab, updateTask, toggleTasks } = useStore.getState();
  const minuteTick = useStore((s) => Math.floor(s.now / 60000));
  const nowMs = minuteTick * 60000 + 59999;
  const today = useMemo(() => todayKey(nowMs), [nowMs]);
  const dueFlashcards = useMemo(
    () => buildReviewQueue(flashcards, flashcardLogs, settings.flashcards, nowMs),
    [flashcards, flashcardLogs, settings.flashcards, nowMs],
  );
  const dueQuestionsCount = useMemo(
    () => countDueQuestions(questions, nowMs),
    [questions, nowMs],
  );
  const nextTopic = useMemo(
    () => findNextStudyTopic(subjects, lastStudied),
    [subjects, lastStudied],
  );

  const [rangeDays, setRangeDays] = useState<RangeDays>(loadSavedRange);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [filterSubject, setFilterSubject] = useState<string | null>(null);
  const [sessionModal, setSessionModal] = useState<{ session?: Session | null; date?: string } | null>(null);

  const changeRange = (next: RangeDays) => {
    setRangeDays(next);
    try { localStorage.setItem(RANGE_STORAGE_KEY, String(next)); } catch {}
  };

  const days = useMemo(() => Array.from({ length: rangeDays }, (_, i) => addDays(today, i - (rangeDays - 1))), [today, rangeDays]);
  const activeDay = selectedDay && days.includes(selectedDay) ? selectedDay : today;
  const isInspectingDay = selectedDay !== null && days.includes(selectedDay);

  // Tecla Escape limpa filtro de dia/matéria; setas navegam entre os dias quando um dia está selecionado
  useEffect(() => {
    if (!isInspectingDay && !filterSubject) return;
    const onKey = (e: KeyboardEvent) => {
      if (sessionModal || e.defaultPrevented) return;
      if (shouldIgnoreViewShortcut(e.target, { blockWhenDrawerOpen: true })) return;
      if (e.key === 'Escape') {
        setSelectedDay(null);
        setFilterSubject(null);
      } else if (isInspectingDay && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const idx = days.indexOf(activeDay);
        if (idx < 0) return;
        const nextIdx = e.key === 'ArrowLeft' ? Math.max(0, idx - 1) : Math.min(days.length - 1, idx + 1);
        setSelectedDay(days[nextIdx]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isInspectingDay, filterSubject, activeDay, days, sessionModal]);

  const filteredSessions = useMemo(() => {
    if (!filterSubject) return sessions;
    return sessions.filter((s) => (s.subjectId || NO_SUBJECT_ID) === filterSubject);
  }, [sessions, filterSubject]);

  const byDayAll = useMemo(() => {
    const m: Record<string, number> = {};
    for (const s of sessions) {
      const k = dayKey(s.start);
      m[k] = (m[k] || 0) + s.minutes;
    }
    return m;
  }, [sessions]);

  const byDay = useMemo(() => {
    const m: Record<string, number> = {};
    for (const s of filteredSessions) {
      const k = dayKey(s.start);
      m[k] = (m[k] || 0) + s.minutes;
    }
    return m;
  }, [filteredSessions]);

  const sessionsOnActiveDay = useMemo(
    () =>
      filteredSessions
        .filter((s) => dayKey(s.start) === activeDay)
        .sort((a, b) => b.start - a.start),
    [filteredSessions, activeDay],
  );
  const sessionsCountOnDay = sessionsOnActiveDay.length;

  const activeMin = byDay[activeDay] || 0;
  const week = Array.from({ length: 7 }, (_, i) => byDay[addDays(activeDay, -i)] || 0).reduce((a, b) => a + b, 0);
  const lastWeek = Array.from({ length: 7 }, (_, i) => byDay[addDays(activeDay, -7 - i)] || 0).reduce((a, b) => a + b, 0);

  let streak = 0;
  for (let i = byDayAll[today] ? 0 : 1; byDayAll[addDays(today, -i)]; i++) streak++;

  const allTopics = useMemo(() => subjects.flatMap((s) => s.topics), [subjects]);
  const doneTopics = useMemo(() => allTopics.filter((t) => t.done).length, [allTopics]);
  const subjectsPct = pct(doneTopics, allTopics.length);

  // Atividades registradas no dia selecionado (tópicos marcados, tarefas concluídas e questões resolvidas)
  const dayActivity = useMemo(() => {
    let topicsDone = 0;
    const topicsBySubject: Record<string, number> = {};
    for (const s of subjects) {
      let c = 0;
      for (const t of s.topics) {
        if (t.done && t.doneAt && dayKey(t.doneAt) === activeDay) c++;
      }
      if (c > 0) {
        topicsBySubject[s.id] = c;
        topicsDone += c;
      }
    }
    const tasksDone = tasks.filter((t) => t.done && t.doneAt && dayKey(t.doneAt) === activeDay).length;
    let qTotal = 0;
    let qCorrect = 0;
    for (const q of questions) {
      for (const a of q.attempts || []) {
        if (dayKey(a.answeredAt) === activeDay) {
          qTotal++;
          if (a.correct) qCorrect++;
        }
      }
    }
    for (const ql of questionLogs) {
      if (dayKey(ql.at) === activeDay) {
        const tot = Math.max(0, Math.round(ql.total || 0));
        const hit = Math.max(0, Math.min(tot, Math.round(ql.correct || 0)));
        qTotal += tot;
        qCorrect += hit;
      }
    }
    return { topicsDone, topicsBySubject, tasksDone, qTotal, qCorrect };
  }, [subjects, tasks, questions, questionLogs, activeDay]);

  const filterSubjectMeta = useMemo(() => {
    if (!filterSubject) return null;
    if (filterSubject === ANKI_SUBJECT_ID) return { name: 'Anki', color: 'var(--water)' };
    if (filterSubject === NO_SUBJECT_ID) return { name: 'Sem matéria', color: 'var(--text-2)' };
    const s = subjects.find((x) => x.id === filterSubject);
    return s ? { name: s.name, color: inkHex(s.ink) } : null;
  }, [filterSubject, subjects]);

  const studyColor = filterSubjectMeta ? filterSubjectMeta.color : todayStudyColor(activeMin);
  const weekColor = filterSubjectMeta ? filterSubjectMeta.color : weekStudyColor(week);
  const matColor = subjectPctColor(subjectsPct);

  // "Por matéria" muda automaticamente para o dia selecionado ou acompanha o período escolhido
  const perSubject = useMemo(() => {
    const m: Record<string, number> = {};
    if (isInspectingDay) {
      for (const s of sessions) {
        if (dayKey(s.start) === activeDay) {
          const id = s.subjectId || NO_SUBJECT_ID;
          m[id] = (m[id] || 0) + s.minutes;
        }
      }
    } else {
      const span = rangeDays === 14 ? 7 : rangeDays;
      const since = addDays(today, -(span - 1));
      for (const s of sessions) {
        if (dayKey(s.start) >= since) {
          const id = s.subjectId || NO_SUBJECT_ID;
          m[id] = (m[id] || 0) + s.minutes;
        }
      }
    }
    return m;
  }, [sessions, today, isInspectingDay, activeDay, rangeDays]);

  const splitTotal = Object.values(perSubject).reduce((a, b) => a + b, 0);
  const splitItems = useMemo(() => {
    const items = subjects
      .filter((s) => perSubject[s.id])
      .map((s) => ({ id: s.id, name: s.name, minutes: perSubject[s.id], style: inkVar(s.ink) }));
    if (perSubject[ANKI_SUBJECT_ID]) {
      items.push({ id: ANKI_SUBJECT_ID, name: 'Anki', minutes: perSubject[ANKI_SUBJECT_ID], style: inkVar('azul') });
    }
    if (perSubject[NO_SUBJECT_ID]) {
      items.push({ id: NO_SUBJECT_ID, name: 'Sem matéria', minutes: perSubject[NO_SUBJECT_ID], style: { '--ink': 'var(--text-3)' } as CSSProperties });
    }
    return items.sort((a, b) => b.minutes - a.minutes);
  }, [subjects, perSubject]);

  // Tarefas exibidas: padrão = próximas abertas + concluídas hoje; dia selecionado != hoje = concluídas ou agendadas nesse dia
  const displayedTasks = useMemo(() => {
    if (isInspectingDay && activeDay !== today) {
      return tasks
        .filter((t) => (t.doneAt && dayKey(t.doneAt) === activeDay) || t.due === activeDay)
        .sort((a, b) => Number(b.done) - Number(a.done) || b.priority - a.priority)
        .slice(0, 8);
    }
    return tasks
      .filter((t) => !t.done || (t.doneAt && dayKey(t.doneAt) === today))
      .sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999') || b.priority - a.priority)
      .slice(0, 6);
  }, [tasks, isInspectingDay, activeDay, today]);

  const examIn = settings.examDate ? diffDays(settings.examDate, today) : null;

  const activeDayLabel = activeDay === today ? 'hoje' : activeDay === addDays(today, -1) ? 'ontem' : shortDate(activeDay);
  const kpi1Title = isInspectingDay
    ? (activeDay === today ? 'Estudado hoje' : activeDay === addDays(today, -1) ? 'Estudado ontem' : `Estudado em ${shortDate(activeDay)}`)
    : 'Estudado hoje';
  const kpi2Title = isInspectingDay && activeDay !== today ? `7 dias até ${shortDate(activeDay)}` : 'Últimos 7 dias';

  const kpi1Sub = (() => {
    if (isInspectingDay) {
      if (activeMin === 0) return filterSubjectMeta ? `Sem sessões de ${filterSubjectMeta.name} nesse dia` : 'Nenhuma sessão registrada nesse dia';
      const sessTxt = `${sessionsCountOnDay} ${sessionsCountOnDay === 1 ? 'sessão' : 'sessões'}`;
      if (!filterSubjectMeta && activeMin >= settings.goalMinutes) return `${sessTxt} · meta cumprida`;
      return filterSubjectMeta ? `${sessTxt} em ${filterSubjectMeta.name}` : `${sessTxt} nesse dia`;
    }
    if (filterSubjectMeta) {
      return activeMin
        ? `${sessionsCountOnDay} ${sessionsCountOnDay === 1 ? 'sessão' : 'sessões'} de ${filterSubjectMeta.name} hoje`
        : `Sem sessões de ${filterSubjectMeta.name} hoje`;
    }
    if (streak > 1) return <span className="streak"><Flame />{streak} dias seguidos estudando</span>;
    if (activeMin >= settings.goalMinutes) return 'Meta do dia cumprida';
    if (activeMin) return 'Bom começo';
    return 'Inicie um foco para registrar o dia';
  })();

  const dayActivitySummary = useMemo(() => {
    const parts: string[] = [];
    if (dayActivity.tasksDone > 0) parts.push(`${dayActivity.tasksDone} ${dayActivity.tasksDone === 1 ? 'tarefa' : 'tarefas'}`);
    if (dayActivity.qTotal > 0) parts.push(`${dayActivity.qTotal} ${dayActivity.qTotal === 1 ? 'questão' : 'questões'} (${pct(dayActivity.qCorrect, dayActivity.qTotal)}%)`);
    if (parts.length) return parts.join(' · ');
    return `Matérias: ${subjectsPct}% (${doneTopics}/${allTopics.length})`;
  }, [dayActivity, subjectsPct, doneTopics, allTopics.length]);

  const continueCard = useMemo(() => {
    if (!lastStudied) return null;
    if (lastStudied.kind === 'topic' && lastStudied.subjectId && lastStudied.topicId) {
      const s = subjects.find((x) => x.id === lastStudied.subjectId);
      const t = s?.topics.find((x) => x.id === lastStudied.topicId);
      if (!s || !t) return null;
      return {
        kindLabel: 'Assunto',
        title: t.title,
        sub: s.name,
        ink: s.ink,
        icon: <BookOpenCheck size={17} />,
        run: () => openTopic(s.id, t.id),
      };
    }
    if (lastStudied.kind === 'pdf' && lastStudied.itemId) {
      const p = pdfs.find((x) => x.id === lastStudied.itemId);
      if (!p) return null;
      const s = p.subjectId ? subjects.find((x) => x.id === p.subjectId) : undefined;
      return {
        kindLabel: 'PDF',
        title: p.name,
        sub: [s?.name, p.pages ? `pág. ${p.lastPage || 1} de ${p.pages}` : ''].filter(Boolean).join(' · ') || 'Continuar leitura',
        ink: s?.ink,
        icon: <FileText size={17} />,
        run: () => openPdf(p.id),
      };
    }
    if (lastStudied.kind === 'summary' && lastStudied.itemId) {
      const sum = summaries.find((x) => x.id === lastStudied.itemId);
      if (!sum) return null;
      const s = sum.subjectId ? subjects.find((x) => x.id === sum.subjectId) : undefined;
      return {
        kindLabel: 'Resumo',
        title: sum.title,
        sub: s?.name || 'Resumo em Markdown',
        ink: s?.ink,
        icon: <NotebookText size={17} />,
        run: () => openSummary(sum.id),
      };
    }
    return null;
  }, [lastStudied, subjects, pdfs, summaries, openTopic, openPdf, openSummary]);

  const toggleDay = (d: string) => setSelectedDay((cur) => (cur === d ? null : d));
  const toggleSubjectFilter = (id: string) => setFilterSubject((cur) => (cur === id ? null : id));

  const subjectLabelFor = (id?: string) => {
    if (!id) return { name: 'Sem matéria', style: { '--ink': 'var(--text-3)' } as CSSProperties };
    if (id === ANKI_SUBJECT_ID) return { name: 'Anki', style: inkVar('azul') };
    const s = subjects.find((x) => x.id === id);
    return s ? { name: s.name, style: inkVar(s.ink) } : { name: 'Matéria removida', style: { '--ink': 'var(--text-3)' } as CSSProperties };
  };

  return (
    <div className="page">
      <section className="hello">
        <div className="date">{longDate()}</div>
        <h1>{greeting()}{settings.name ? `, ${settings.name}` : ''}.</h1>
        {examIn !== null && examIn >= 0 && (
          <p className="muted" style={{ margin: '12px 0 0', fontSize: 15 }}>
            {examIn === 0 ? 'A prova é hoje. Boa sorte.' : `Faltam ${examIn} ${examIn === 1 ? 'dia' : 'dias'} para ${settings.exam || 'a prova'}.`}
          </p>
        )}
      </section>

      {continueCard && (
        <button
          type="button"
          className="dash-continue"
          style={continueCard.ink ? inkVar(continueCard.ink) : undefined}
          onClick={continueCard.run}
        >
          <span className="dash-continue-ic">{continueCard.icon}</span>
          <span className="dash-continue-meta">
            <span className="dash-continue-k">Continuar estudando · {continueCard.kindLabel}</span>
            <strong className="dash-continue-t">{continueCard.title}</strong>
            <span className="dash-continue-s">{continueCard.sub}</span>
          </span>
          <span className="dash-continue-go">
            Retomar <ArrowRight size={14} />
          </span>
        </button>
      )}

      <section className="dash-today" aria-label="Hoje">
        <div className="sec-row">
          <h2 className="sec">Hoje</h2>
        </div>
        <div className="dash-today-list">
          <button
            type="button"
            className="dash-today-row"
            onClick={() => go('flashcards')}
          >
            <span className="dash-today-ic" style={{ color: dueFlashcards.totalDue > 0 ? 'var(--fire)' : 'var(--go)' }}>
              <Layers size={16} />
            </span>
            <span className="dash-today-body">
              <span className="dash-today-title">Flashcards vencidos</span>
              <span className="dash-today-sub num">
                {dueFlashcards.totalDue > 0
                  ? `${dueFlashcards.newCount} ${dueFlashcards.newCount === 1 ? 'novo' : 'novos'} · ${dueFlashcards.learningCount} aprendendo · ${dueFlashcards.reviewCount} ${dueFlashcards.reviewCount === 1 ? 'revisão' : 'revisões'}`
                  : 'Tudo revisado por hoje'}
              </span>
            </span>
            <span className="dash-today-right">
              <b className="dash-today-count num" style={{ color: dueFlashcards.totalDue > 0 ? 'var(--fire)' : 'var(--go)' }}>
                {dueFlashcards.totalDue}
              </b>
              <ArrowRight size={14} className="dash-today-arrow" />
            </span>
          </button>

          <button
            type="button"
            className="dash-today-row"
            onClick={() => openDueQuestions()}
          >
            <span className="dash-today-ic" style={{ color: dueQuestionsCount > 0 ? 'var(--amber)' : 'var(--go)' }}>
              <ListChecks size={16} />
            </span>
            <span className="dash-today-body">
              <span className="dash-today-title">Questões para refazer</span>
              <span className="dash-today-sub">
                {dueQuestionsCount > 0
                  ? 'Revisão espaçada dos erros (1, 3, 7 e 15 dias)'
                  : 'Nenhuma questão pendente para hoje'}
              </span>
            </span>
            <span className="dash-today-right">
              <b className="dash-today-count num" style={{ color: dueQuestionsCount > 0 ? 'var(--amber)' : 'var(--go)' }}>
                {dueQuestionsCount}
              </b>
              <ArrowRight size={14} className="dash-today-arrow" />
            </span>
          </button>

          <button
            type="button"
            className="dash-today-row"
            style={nextTopic ? inkVar(nextTopic.subject.ink) : undefined}
            onClick={() => (
              nextTopic
                ? openTopic(nextTopic.subject.id, nextTopic.topic.id)
                : go('edital')
            )}
          >
            <span className="dash-today-ic" style={{ color: nextTopic ? 'var(--ink)' : 'var(--go)' }}>
              <BookOpenCheck size={16} />
            </span>
            <span className="dash-today-body">
              <span className="dash-today-title">
                {nextTopic ? nextTopic.topic.title : 'Próximo assunto'}
              </span>
              <span className="dash-today-sub">
                {nextTopic
                  ? `Próximo assunto · ${nextTopic.subject.name}`
                  : allTopics.length > 0
                    ? 'Todos os assuntos do edital concluídos'
                    : 'Adicione matérias e assuntos no edital'}
              </span>
            </span>
            <span className="dash-today-right">
              <ArrowRight size={14} className="dash-today-arrow" />
            </span>
          </button>
        </div>
      </section>

      <section className={`kpis${isInspectingDay || filterSubject ? ' filtered' : ''}`} aria-label="Resumo">
        <div className="kpi">
          <div className="k-label">
            <span>{kpi1Title}</span>
            {filterSubjectMeta && <span className="k-tag"> · {filterSubjectMeta.name}</span>}
          </div>
          <div className="k-value num">
            <span style={{ color: studyColor }}>{fmtMinutes(activeMin)}</span>
            {!filterSubjectMeta && <small>de {fmtMinutes(settings.goalMinutes)}</small>}
          </div>
          {!filterSubjectMeta && (
            <div className="goal"><i style={{ width: `${Math.min(100, pct(activeMin, settings.goalMinutes))}%`, background: studyColor }} /></div>
          )}
          <div className="k-sub">{kpi1Sub}</div>
        </div>
        <div className="kpi">
          <div className="k-label">
            <span>{kpi2Title}</span>
            {filterSubjectMeta && <span className="k-tag"> · {filterSubjectMeta.name}</span>}
          </div>
          <div className="k-value num" style={{ color: weekColor }}>{fmtMinutes(week)}</div>
          <div className="k-sub">{lastWeek ? `${week >= lastWeek ? '+' : '−'}${Math.abs(pct(week - lastWeek, lastWeek))}% sobre a semana anterior` : 'Sem semana anterior'}</div>
        </div>
        <div className="kpi">
          {isInspectingDay ? (
            <>
              <div className="k-label">Concluídos em {activeDayLabel}</div>
              <div className="k-value num" style={{ color: dayActivity.topicsDone > 0 ? 'var(--go)' : 'var(--text-2)' }}>
                {dayActivity.topicsDone}
                <small>{dayActivity.topicsDone === 1 ? 'tópico' : 'tópicos'}</small>
              </div>
              <div className="k-sub">{dayActivitySummary}</div>
            </>
          ) : (
            <>
              <div className="k-label">Matérias</div>
              <div className="k-value num" style={{ color: matColor }}>{subjectsPct}<small style={{ color: 'inherit' }}>%</small></div>
              <div className="k-sub">{doneTopics} de {allTopics.length} assuntos</div>
            </>
          )}
        </div>
      </section>

      <section className="grid-2">
        <div>
          <div className="sec-row dash-chart-head">
            <h2 className="sec">Tempo de estudo</h2>
            <div className="dash-chart-tools">
              <div className="seg sm" role="group" aria-label="Período do gráfico">
                {([14, 30, 90] as const).map((r) => (
                  <button key={r} aria-pressed={rangeDays === r} onClick={() => changeRange(r)}>{r}d</button>
                ))}
              </div>
              <button
                className="dash-add-sess"
                onClick={() => setSessionModal({ date: isInspectingDay ? activeDay : today })}
                title="Registrar sessão de estudo manual"
              >
                <Plus size={13} />Registrar
              </button>
            </div>
          </div>
          <Collapse open={Boolean(isInspectingDay || filterSubject)}>
            <div className="dash-filter-row">
              <button
                className="dash-reset"
                onClick={() => { setSelectedDay(null); setFilterSubject(null); }}
                title="Voltar para a visão geral (Esc)"
              >
                <RotateCcw size={12} />
                {isInspectingDay && filterSubjectMeta
                  ? `${relDay(activeDay)} · ${filterSubjectMeta.name} — limpar`
                  : isInspectingDay
                    ? `${relDay(activeDay)} — voltar para hoje`
                    : `${filterSubjectMeta?.name} — todas`}
              </button>
            </div>
          </Collapse>
          <BarChart
            days={days}
            byDay={byDay}
            goal={filterSubjectMeta ? undefined : settings.goalMinutes}
            selectedDay={isInspectingDay ? activeDay : null}
            onSelectDay={toggleDay}
            accentColor={filterSubjectMeta?.color}
          />
        </div>
        <div>
          <div className="sec-row">
            <h2 className="sec">Por matéria</h2>
            <span className="aside">{isInspectingDay ? relDay(activeDay) : `${rangeDays === 14 ? 7 : rangeDays} dias`}</span>
          </div>
          {splitTotal ? (
            <>
              <div className="split">
                {splitItems.map((it) => {
                  const isSel = filterSubject === it.id;
                  const dimmed = Boolean(filterSubject && !isSel);
                  return (
                    <button
                      key={it.id}
                      type="button"
                      className={`split-seg${isSel ? ' on' : ''}${dimmed ? ' dim' : ''}`}
                      style={{ ...it.style, flexGrow: it.minutes }}
                      title={`${it.name}: ${fmtMinutes(it.minutes)} (${pct(it.minutes, splitTotal)}%) — clique para filtrar`}
                      aria-pressed={isSel}
                      onClick={() => toggleSubjectFilter(it.id)}
                    />
                  );
                })}
              </div>
              <div className="legend">
                {splitItems.map((it) => {
                  const isSel = filterSubject === it.id;
                  const dimmed = Boolean(filterSubject && !isSel);
                  return (
                    <button
                      key={it.id}
                      type="button"
                      className={`legend-btn${isSel ? ' on' : ''}${dimmed ? ' dim' : ''}`}
                      aria-pressed={isSel}
                      onClick={() => toggleSubjectFilter(it.id)}
                      title={`Filtrar gráfico por ${it.name}`}
                    >
                      <i className="dot" style={it.style} />
                      <span>{it.name}</span>
                      <b className="num">
                        {fmtMinutes(it.minutes)}
                        {isInspectingDay && <small className="leg-pct"> {pct(it.minutes, splitTotal)}%</small>}
                      </b>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="faint" style={{ margin: 0 }}>
              {isInspectingDay
                ? `Nenhuma sessão registrada em ${activeDayLabel}.`
                : 'Inicie o cronômetro ou clique em Registrar para somar o tempo.'}
            </p>
          )}

          <Collapse open={isInspectingDay}>
            <div className="day-sessions">
              <div className="sec-row" style={{ marginBottom: 8 }}>
                <span className="day-sess-title">Sessões em {activeDayLabel}</span>
                <button
                  className="link"
                  onClick={() => setSessionModal({ date: activeDay })}
                >
                  Adicionar sessão
                </button>
              </div>
              {sessionsOnActiveDay.length > 0 ? (
                <div className="day-sess-list">
                  {sessionsOnActiveDay.map((sess) => {
                    const meta = subjectLabelFor(sess.subjectId);
                    const hour = new Date(sess.start).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
                    return (
                      <button
                        key={sess.id}
                        type="button"
                        className="day-sess-item"
                        onClick={() => setSessionModal({ session: sess })}
                        title="Clique para editar ou excluir esta sessão"
                      >
                        <i className="dot" style={meta.style} />
                        <span className="n">{meta.name}</span>
                        <span className="t num">{hour}</span>
                        <b className="m num">{fmtMinutes(sess.minutes)}</b>
                        <Pencil size={12} className="ed" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
                  Sem sessões registradas nesse dia.
                </p>
              )}
            </div>
          </Collapse>
        </div>
      </section>

      <section className="grid-2">
        <div>
          <div className="sec-row"><h2 className="sec">Progresso nas matérias</h2><button className="link" onClick={() => { setCourseTab('materias'); go('edital'); }}>Abrir matérias</button></div>
          {subjects.length ? (
            <div className="subj-list">
              {subjects.map((s) => {
                const st = subjectStats(s);
                const p = Math.round(st.progress * 100);
                const dayMin = isInspectingDay ? (perSubject[s.id] || 0) : 0;
                const dayTops = isInspectingDay ? (dayActivity.topicsBySubject[s.id] || 0) : 0;
                const highlighted = isInspectingDay && (dayMin > 0 || dayTops > 0);
                return (
                  <button key={s.id} className={`subj-row${highlighted ? ' day-hit' : ''}`} onClick={() => { setCourseTab('materias'); selectSubject(s.id); go('edital'); }}>
                    <span className="name"><Mark ink={s.ink} progress={st.progress}>{s.name}</Mark></span>
                    <span className="meta num">
                      {highlighted
                        ? [dayMin ? fmtMinutes(dayMin) : '', dayTops ? `+${dayTops} ${dayTops === 1 ? 'assunto' : 'assuntos'}` : ''].filter(Boolean).join(' · ')
                        : `${st.done}/${st.total} assuntos`}
                    </span>
                    <span className="p num" style={{ color: subjectPctColor(p) }}>{p}%</span>
                  </button>
                );
              })}
            </div>
          ) : <p className="faint">Adicione suas matérias para acompanhar o progresso.</p>}
        </div>
        <div>
          <div className="sec-row">
            <h2 className="sec">{isInspectingDay && activeDay !== today ? `Tarefas em ${activeDayLabel}` : 'Próximas tarefas'}</h2>
            <button className="link" onClick={() => toggleTasks(true)}>Ver todas</button>
          </div>
          {displayedTasks.length ? (
            <div className="task-mini">
              {displayedTasks.map((t) => {
                const s = subjects.find((x) => x.id === t.subjectId);
                const late = !t.done && t.due && t.due < today;
                return (
                  <div key={t.id} className={`row${t.done ? ' done' : ''}`}>
                    <Check on={t.done} onChange={(v) => updateTask(t.id, { done: v })} ink={s?.ink} round label={t.title} />
                    <span className="tt">{t.title}</span>
                    {t.due && <span className={`when${late ? ' late' : ''}`}>{late ? 'Atrasada' : relDay(t.due)}</span>}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="faint">
              {isInspectingDay && activeDay !== today
                ? `Nenhuma tarefa concluída ou agendada para ${activeDayLabel}.`
                : 'Nada pendente. Crie tarefas para organizar a semana.'}
            </p>
          )}
        </div>
      </section>

      {sessionModal && (
        <SessionModal
          session={sessionModal.session}
          defaultDate={sessionModal.date}
          defaultSubjectId={filterSubject && filterSubject !== NO_SUBJECT_ID ? filterSubject : undefined}
          onClose={() => setSessionModal(null)}
        />
      )}
    </div>
  );
}

function BarChart({
  days,
  byDay,
  goal,
  selectedDay,
  onSelectDay,
  accentColor,
  fmt = fmtMinutes,
  label = 'Minutos estudados por dia',
}: {
  days: string[];
  byDay: Record<string, number>;
  goal?: number;
  selectedDay: string | null;
  onSelectDay: (day: string) => void;
  accentColor?: string;
  fmt?: (n: number) => string;
  label?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const count = days.length;
  const W = 640, H = 200, padB = 26;
  const gap = count <= 14 ? 10 : count <= 30 ? 4 : 1.5;
  const max = Math.max(goal ? goal * 1.15 : 0, ...days.map((d) => byDay[d] || 0), goal ? 60 : 30) * (goal ? 1 : 1.12);
  const bw = Math.max(2, (W - gap * (count - 1)) / count);
  const rx = count <= 14 ? 3 : count <= 30 ? 2 : 1;
  const y = (v: number) => (H - padB) - (v / max) * (H - padB - 10);
  const today = todayKey();
  const labelEvery = count <= 14 ? 2 : count <= 30 ? 5 : 15;

  return (
    <div className="chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={label}>
        {goal ? <line x1={0} x2={W} y1={y(goal)} y2={y(goal)} stroke="var(--amber)" strokeOpacity="0.65" strokeDasharray="2 4" /> : null}
        <line x1={0} x2={W} y1={H - padB} y2={H - padB} stroke="var(--line-2)" />
        {days.map((d, i) => {
          const v = byDay[d] || 0;
          const x = i * (bw + gap);
          const h = Math.max(v ? 3 : 0, H - padB - y(v));
          const isToday = d === today;
          const isSelected = selectedDay === d;
          const isHovered = hover === i;
          const dimmed = Boolean(selectedDay && !isSelected && !isHovered);
          const barColor = accentColor || todayStudyColor(v);
          const fill = isSelected || isHovered || (!selectedDay && isToday)
            ? barColor
            : dimmed
              ? `color-mix(in srgb, ${barColor} 38%, transparent)`
              : `color-mix(in srgb, ${barColor} 82%, transparent)`;
          const zeroColor = accentColor || 'var(--red)';
          const zeroFill = isSelected || isHovered || (!selectedDay && isToday)
            ? zeroColor
            : dimmed
              ? `color-mix(in srgb, ${zeroColor} 25%, transparent)`
              : `color-mix(in srgb, ${zeroColor} 55%, transparent)`;

          let axisLabel = '';
          if (isSelected) {
            axisLabel = isToday ? 'hoje' : shortDate(d);
          } else if (isToday) {
            axisLabel = 'hoje';
          } else if (count <= 14) {
            axisLabel = i % 2 === 1 ? weekdayShort(d) : '';
          } else if (i === 0 || (count - 1 - i) % labelEvery === 0) {
            // evita colidir com "hoje" ou rótulo selecionado muito perto
            const selIdx = selectedDay ? days.indexOf(selectedDay) : -1;
            const nearToday = count - 1 - i < Math.max(2, Math.floor(labelEvery / 2));
            const nearSel = selIdx >= 0 && Math.abs(selIdx - i) < Math.max(2, Math.floor(labelEvery / 2));
            if (!nearToday && !nearSel) axisLabel = shortDate(d);
          }

          return (
            <g
              key={d}
              className={`chart-col${isSelected ? ' selected' : ''}`}
              role="button"
              tabIndex={0}
              aria-pressed={isSelected}
              aria-label={`${relDay(d)}: ${fmt(v)}`}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover((cur) => (cur === i ? null : cur))}
              onClick={() => onSelectDay(d)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectDay(d);
                }
              }}
            >
              {isSelected && (
                <rect
                  x={x - Math.min(3, gap / 2 + 1)}
                  y={2}
                  width={bw + Math.min(6, gap + 2)}
                  height={H - padB - 2}
                  rx={4}
                  fill="var(--raise-2)"
                />
              )}
              <rect x={x - gap / 2} y={0} width={bw + gap} height={H} fill="transparent" />
              {v === 0 && (
                <rect x={x} y={H - padB - 2} width={bw} height={2} rx={1} fill={zeroFill} style={{ transition: 'fill .18s' }} />
              )}
              <rect
                x={x}
                y={H - padB - h}
                width={bw}
                height={h}
                rx={rx}
                fill={fill}
                style={{ transition: 'fill .18s, height .24s var(--ease), y .24s var(--ease)' }}
              />
              {isSelected && (
                <circle
                  cx={x + bw / 2}
                  cy={Math.max(6, (v > 0 ? H - padB - h : H - padB - 2) - 7)}
                  r={count > 30 ? 2 : 2.5}
                  fill={v > 0 ? barColor : zeroColor}
                />
              )}
              {axisLabel && (
                <text
                  x={Math.max(20, Math.min(W - 20, x + bw / 2))}
                  y={H - 6}
                  textAnchor="middle"
                  fontSize="11"
                  fill={isSelected ? (v > 0 ? barColor : 'var(--white)') : isToday && !selectedDay ? barColor : 'var(--text-3)'}
                  fontWeight={isSelected || (isToday && !selectedDay) ? '600' : '400'}
                  fontFamily="Geist"
                >
                  {axisLabel}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover !== null && days[hover] && (
        <div className="tip num" style={{ left: `${((hover * (bw + gap) + bw / 2) / W) * 100}%`, top: `${(y(byDay[days[hover]] || 0) / H) * 100}%` }}>
          {relDay(days[hover])}: {fmt(byDay[days[hover]] || 0)}
        </div>
      )}
    </div>
  );
}
