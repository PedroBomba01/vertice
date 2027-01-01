import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ArrowRight, BookOpenCheck, FileText, NotebookText, Pencil, Play, RotateCcw, Search } from 'lucide-react';
import { ANKI_SUBJECT_ID, useStore } from '../lib/store';
import type { Session } from '../lib/types';
import { addDays, dayKey, diffDays, fmtMinutes, greeting, inkHex, longDate, pct, relDay, shortDate, subjectStats, todayKey, weekdayShort } from '../lib/util';
import { buildReviewQueue } from '../lib/fsrs';
import { countDueQuestions, findNextStudyTopic, isQuestionDueToday } from '../lib/questionReview';
import { Check, Collapse, inkVar } from '../components/ui';
import { SessionModal } from '../components/SessionModal';
import { shouldIgnoreViewShortcut } from '../lib/uiGuards';
import { useIsMobile } from '../lib/useIsMobile';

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
  const { go, selectSubject, openTopic, openPdf, openSummary, openDueQuestions, updateTask, toggleTasks, toggleCommand } = useStore.getState();
  const isMobile = useIsMobile();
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
  const dueQuestionSubjects = useMemo(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const q of questions) {
      if (!isQuestionDueToday(q, nowMs)) continue;
      const name = q.subjectId
        ? subjects.find((s) => s.id === q.subjectId)?.name
        : q.customSubject;
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names.slice(0, 3);
  }, [questions, subjects, nowMs]);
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

  // Atividades registradas no dia selecionado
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
  const splitMax = splitItems.reduce((m, it) => Math.max(m, it.minutes), 1);

  const openTasksTotal = tasks.filter((t) => !t.done).length;
  const displayedTasks = useMemo(() => {
    if (isInspectingDay && activeDay !== today) {
      return tasks
        .filter((t) => (t.doneAt && dayKey(t.doneAt) === activeDay) || t.due === activeDay)
        .sort((a, b) => Number(b.done) - Number(a.done) || b.priority - a.priority)
        .slice(0, 6);
    }
    return tasks
      .filter((t) => !t.done || (t.doneAt && dayKey(t.doneAt) === today))
      .sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999') || b.priority - a.priority)
      .slice(0, 5);
  }, [tasks, isInspectingDay, activeDay, today]);

  const examIn = settings.examDate ? diffDays(settings.examDate, today) : null;
  const activeDayLabel = activeDay === today ? 'hoje' : activeDay === addDays(today, -1) ? 'ontem' : shortDate(activeDay);

  const goalHeading = isInspectingDay
    ? (activeDay === today ? 'Meta de hoje' : activeDay === addDays(today, -1) ? 'Ontem' : shortDate(activeDay))
    : 'Meta de hoje';

  const remainingMin = Math.max(0, settings.goalMinutes - activeMin);
  const goalProgressPct = Math.min(100, pct(activeMin, settings.goalMinutes));

  const goalSubText = (() => {
    if (filterSubjectMeta) {
      return activeMin
        ? `${sessionsCountOnDay} ${sessionsCountOnDay === 1 ? 'sessão' : 'sessões'} de ${filterSubjectMeta.name}`
        : `Sem sessões de ${filterSubjectMeta.name}`;
    }
    if (isInspectingDay && activeDay !== today) {
      if (activeMin === 0) return 'Nenhuma sessão registrada nesse dia';
      const sessTxt = `${sessionsCountOnDay} ${sessionsCountOnDay === 1 ? 'sessão' : 'sessões'}`;
      return activeMin >= settings.goalMinutes ? `${sessTxt} · meta cumprida` : `${sessTxt} · faltaram ${fmtMinutes(remainingMin)}`;
    }
    const parts: string[] = [];
    if (remainingMin > 0) parts.push(`Faltam ${fmtMinutes(remainingMin)}`);
    else parts.push('Meta cumprida');
    if (streak > 1) parts.push(`${streak} dias seguidos`);
    return parts.join(' · ');
  })();

  const weekDeltaText = lastWeek
    ? `${week >= lastWeek ? '+' : '−'}${Math.abs(pct(week - lastWeek, lastWeek))}%`
    : '';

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
        icon: <BookOpenCheck size={16} />,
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
        icon: <FileText size={16} />,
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
        icon: <NotebookText size={16} />,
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

  const primaryActionOn = dueFlashcards.totalDue > 0 ? 'flashcards' : dueQuestionsCount > 0 ? 'questions' : 'topic';

  const mobileChartDays = useMemo(() => days.slice(-7), [days]);

  return (
    <div className="page dash-page">
      {isMobile ? (
        <header className="m-top-head dash-m-head">
          <div className="dash-hello-left">
            <h1>{greeting()}{settings.name ? `, ${settings.name}` : ''}.</h1>
            <div className="dash-date">
              {examIn !== null && examIn >= 0
                ? (examIn === 0 ? `Hoje · ${settings.exam || 'prova'}` : `${examIn} ${examIn === 1 ? 'dia' : 'dias'} para ${settings.exam || 'a prova'}`)
                : longDate()}
            </div>
          </div>
          <button
            type="button"
            className="m-icon-box"
            onClick={() => toggleCommand(true)}
            aria-label="Buscar"
            title="Buscar"
          >
            <Search size={18} />
          </button>
        </header>
      ) : (
        <header className="dash-hello">
          <div className="dash-hello-left">
            <div className="dash-date">{longDate()}</div>
            <h1>{greeting()}{settings.name ? `, ${settings.name}` : ''}.</h1>
          </div>
          {examIn !== null && examIn >= 0 && (
            <div className="dash-exam-box">
              <b className="num">{examIn === 0 ? 'Hoje' : `${examIn} ${examIn === 1 ? 'dia' : 'dias'}`}</b>
              <span>{examIn === 0 ? (settings.exam || 'é a prova') : `para ${settings.exam || 'a prova'}`}</span>
            </div>
          )}
        </header>
      )}

      {continueCard && (
        <div
          className="dash-continue"
          style={continueCard.ink ? inkVar(continueCard.ink) : undefined}
        >
          <span className="dash-continue-ic">{continueCard.icon}</span>
          <span className="dash-continue-meta">
            <span className="dash-continue-k">Continuar estudando · {continueCard.kindLabel}</span>
            <strong className="dash-continue-t">{continueCard.title}</strong>
            <span className="dash-continue-s">{continueCard.sub}</span>
          </span>
          <button type="button" className="btn" onClick={continueCard.run}>
            Retomar <ArrowRight size={14} />
          </button>
        </div>
      )}

      <div className="dash-grid">
        {/* Linha 1: Hoje + Meta de hoje */}
        <section className="dash-card dash-today-card" aria-label="Hoje">
          <div className="dash-card-head">
            <h2 className="dash-card-title">Hoje</h2>
          </div>
          <div className="dash-action-list">
            <div className="dash-action-row">
              <div className="dash-action-info">
                <b className="dash-action-t">
                  {dueFlashcards.totalDue > 0
                    ? `${dueFlashcards.totalDue} ${dueFlashcards.totalDue === 1 ? 'flashcard vencido' : 'flashcards vencidos'}`
                    : 'Flashcards em dia'}
                </b>
                <span className="dash-action-s num">
                  {dueFlashcards.totalDue > 0
                    ? `${dueFlashcards.newCount} ${dueFlashcards.newCount === 1 ? 'novo' : 'novos'} · ${dueFlashcards.learningCount} aprendendo · ${dueFlashcards.reviewCount} ${dueFlashcards.reviewCount === 1 ? 'revisão' : 'revisões'}`
                    : 'Tudo revisado por hoje'}
                </span>
              </div>
              <button
                type="button"
                className={`btn${primaryActionOn === 'flashcards' ? ' primary' : ''}`}
                onClick={() => go('flashcards')}
              >
                {primaryActionOn === 'flashcards' && <Play size={13} />}
                {dueFlashcards.totalDue > 0 ? 'Revisar' : 'Abrir'}
              </button>
            </div>

            <div className="dash-action-row">
              <div className="dash-action-info">
                <b className="dash-action-t">
                  {dueQuestionsCount > 0
                    ? `${dueQuestionsCount} ${dueQuestionsCount === 1 ? 'questão para refazer' : 'questões para refazer'}`
                    : 'Nenhuma questão pendente'}
                </b>
                <span className="dash-action-s">
                  {dueQuestionsCount > 0
                    ? `Erros que voltam hoje${dueQuestionSubjects.length ? ` · ${dueQuestionSubjects.join(', ')}` : ''}`
                    : 'Revisão espaçada dos erros em dia'}
                </span>
              </div>
              <button
                type="button"
                className={`btn${primaryActionOn === 'questions' ? ' primary' : ''}`}
                onClick={() => openDueQuestions()}
              >
                {dueQuestionsCount > 0 ? 'Refazer' : 'Abrir'}
              </button>
            </div>

            <div className="dash-action-row">
              <div className="dash-action-info">
                <b className="dash-action-t">
                  {nextTopic ? nextTopic.topic.title : 'Próximo assunto'}
                </b>
                <span className="dash-action-s">
                  {nextTopic
                    ? `Próximo assunto do edital · ${nextTopic.subject.name}`
                    : allTopics.length > 0
                      ? 'Todos os assuntos do edital concluídos'
                      : 'Adicione matérias e assuntos no edital'}
                </span>
              </div>
              <button
                type="button"
                className={`btn${primaryActionOn === 'topic' ? ' primary' : ''}`}
                onClick={() => (nextTopic ? openTopic(nextTopic.subject.id, nextTopic.topic.id) : go('edital'))}
              >
                Abrir
              </button>
            </div>
          </div>
        </section>

        <section className="dash-card dash-goal-card" aria-label="Meta de hoje">
          {isMobile ? (
            <>
              <div className="dash-card-head">
                <h2 className="dash-card-title">{goalHeading}</h2>
                <span className="dash-m-goal-val num">
                  <b>{fmtMinutes(activeMin)}</b>
                  {!filterSubjectMeta && <span className="muted"> de {fmtMinutes(settings.goalMinutes)}</span>}
                </span>
              </div>
              {!filterSubjectMeta && (
                <div className="dash-bar-track dash-goal-track">
                  <i style={{ width: `${goalProgressPct}%` }} />
                </div>
              )}
              <div className="dash-goal-sub num">
                {fmtMinutes(week)} em 7 dias{streak > 1 ? ` · ${streak} dias seguidos` : ''}
                {!filterSubjectMeta && allTopics.length > 0 ? ` · ${subjectsPct}% do edital` : ''}
              </div>
            </>
          ) : (
            <>
              <div className="dash-card-head">
                <h2 className="dash-card-title">{goalHeading}</h2>
                {filterSubjectMeta && <span className="dash-card-aside">{filterSubjectMeta.name}</span>}
              </div>
              <div className="dash-goal-main">
                <span className="dash-goal-val num">{fmtMinutes(activeMin)}</span>
                {!filterSubjectMeta && <span className="dash-goal-of num">de {fmtMinutes(settings.goalMinutes)}</span>}
              </div>
              {!filterSubjectMeta && (
                <div className="dash-bar-track dash-goal-track">
                  <i style={{ width: `${goalProgressPct}%` }} />
                </div>
              )}
              <div className="dash-goal-sub">{goalSubText}</div>
              <div className="dash-goal-split">
                <div className="dash-goal-mini">
                  <b className="num">{fmtMinutes(week)}</b>
                  <span className="num">
                    {isInspectingDay && activeDay !== today ? `7 dias até ${shortDate(activeDay)}` : 'em 7 dias'}
                    {weekDeltaText ? ` · ${weekDeltaText}` : ''}
                  </span>
                </div>
                <div className="dash-goal-mini">
                  {isInspectingDay && activeDay !== today ? (
                    <>
                      <b className="num">{dayActivity.topicsDone}</b>
                      <span>{dayActivity.topicsDone === 1 ? 'assunto no dia' : 'assuntos no dia'}</span>
                    </>
                  ) : (
                    <>
                      <b className="num">{subjectsPct}%</b>
                      <span className="num">do edital · {doneTopics} de {allTopics.length}</span>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </section>

        {/* Linha 2: Tempo de estudo + Por matéria */}
        <section className="dash-card dash-chart-card" aria-label="Tempo de estudo">
          <div className="dash-card-head">
            <h2 className="dash-card-title">{isMobile ? 'Últimos 7 dias' : 'Tempo de estudo'}</h2>
            <div className="dash-chart-tools">
              {!isMobile && (
                <div className="seg sm" role="group" aria-label="Período do gráfico">
                  {([14, 30, 90] as const).map((r) => (
                    <button key={r} aria-pressed={rangeDays === r} onClick={() => changeRange(r)}>
                      {r === 14 ? '14 dias' : r}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                className="btn sm"
                onClick={() => setSessionModal({ date: isInspectingDay ? activeDay : today })}
                title="Registrar sessão de estudo manual"
              >
                Registrar
              </button>
            </div>
          </div>
          <Collapse open={Boolean(isInspectingDay || filterSubject)}>
            <div className="dash-filter-row">
              <button
                type="button"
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
            days={isMobile ? mobileChartDays : days}
            byDay={byDay}
            goal={filterSubjectMeta ? undefined : settings.goalMinutes}
            selectedDay={isInspectingDay ? activeDay : null}
            onSelectDay={toggleDay}
            accentColor={filterSubjectMeta?.color}
          />
          {!isMobile && (
            <div className="dash-chart-foot">
              <span className="num">{shortDate(days[0])}</span>
              <span className="dash-chart-legend">
                {filterSubjectMeta
                  ? `Filtrado por ${filterSubjectMeta.name}`
                  : `Cheia: bateu a meta de ${fmtMinutes(settings.goalMinutes)} · Clara: ficou abaixo`}
              </span>
              <span className="dash-chart-today">hoje</span>
            </div>
          )}
        </section>

        <section className="dash-card dash-bysubj-card" aria-label="Por matéria">
          <div className="dash-card-head">
            <h2 className="dash-card-title">
              Por matéria <span className="dash-card-aside">· {isInspectingDay ? relDay(activeDay) : `${rangeDays === 14 ? 7 : rangeDays} dias`}</span>
            </h2>
          </div>
          {splitTotal ? (
            <div className="dash-hbars">
              {splitItems.map((it) => {
                const isSel = filterSubject === it.id;
                const dimmed = Boolean(filterSubject && !isSel);
                return (
                  <button
                    key={it.id}
                    type="button"
                    className={`dash-hbar-row${isSel ? ' on' : ''}${dimmed ? ' dim' : ''}`}
                    style={it.style}
                    aria-pressed={isSel}
                    onClick={() => toggleSubjectFilter(it.id)}
                    title={`Filtrar gráfico por ${it.name}`}
                  >
                    <span className="dash-hbar-name">{it.name}</span>
                    <span className="dash-bar-track">
                      <i style={{ width: `${Math.max(4, (it.minutes / splitMax) * 100)}%`, background: 'var(--ink)' }} />
                    </span>
                    <b className="dash-hbar-val num">{fmtMinutes(it.minutes)}</b>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="faint" style={{ margin: 0, fontSize: 13 }}>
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
                  type="button"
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
                <p className="faint" style={{ margin: 0, fontSize: 12 }}>
                  Sem sessões registradas nesse dia.
                </p>
              )}
            </div>
          </Collapse>
        </section>

        {/* Linha 3: Edital + Tarefas */}
        <section className="dash-card dash-edital-card" aria-label="Edital">
          <div className="dash-card-head">
            <h2 className="dash-card-title">Edital</h2>
            <button type="button" className="dash-card-link" onClick={() => go('edital')}>Abrir matérias</button>
          </div>
          {subjects.length ? (
            <div className="dash-edital-list">
              {subjects.map((s) => {
                const st = subjectStats(s);
                const p = Math.round(st.progress * 100);
                const dayMin = isInspectingDay ? (perSubject[s.id] || 0) : 0;
                const dayTops = isInspectingDay ? (dayActivity.topicsBySubject[s.id] || 0) : 0;
                const highlighted = isInspectingDay && (dayMin > 0 || dayTops > 0);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`dash-edital-row${highlighted ? ' day-hit' : ''}`}
                    style={inkVar(s.ink)}
                    onClick={() => { selectSubject(s.id); go('edital'); }}
                  >
                    <i className="dot" style={inkVar(s.ink)} />
                    <span className="dash-edital-name">{s.name}</span>
                    <span className="dash-bar-track thin">
                      <i style={{ width: `${p}%`, background: 'var(--ink)' }} />
                    </span>
                    <span className="dash-edital-meta num">
                      {highlighted
                        ? [dayMin ? fmtMinutes(dayMin) : '', dayTops ? `+${dayTops}` : ''].filter(Boolean).join(' · ')
                        : `${st.done} de ${st.total}`}
                    </span>
                    <b className="dash-edital-pct num">{p}%</b>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="faint" style={{ margin: 0, fontSize: 13 }}>Adicione suas matérias para acompanhar o progresso.</p>
          )}
        </section>

        <section className="dash-card dash-tasks-card" aria-label="Tarefas">
          <div className="dash-card-head">
            <h2 className="dash-card-title">
              {isInspectingDay && activeDay !== today ? `Tarefas · ${activeDayLabel}` : 'Tarefas'}
            </h2>
            <button type="button" className="dash-card-link" onClick={() => toggleTasks(true)}>
              {openTasksTotal > 0 ? `Ver as ${openTasksTotal}` : 'Ver todas'}
            </button>
          </div>
          {displayedTasks.length ? (
            <div className="dash-tasks-list">
              {displayedTasks.map((t) => {
                const s = subjects.find((x) => x.id === t.subjectId);
                const late = !t.done && t.due && t.due < today;
                const isToday = !t.done && t.due === today;
                const label = t.due
                  ? (late ? 'Atrasada' : relDay(t.due).replace(/^./, (c) => c.toUpperCase()))
                  : '';
                return (
                  <div key={t.id} className={`dash-task-row${t.done ? ' done' : ''}`}>
                    <Check on={t.done} onChange={(v) => updateTask(t.id, { done: v })} ink={s?.ink} round label={t.title} />
                    <span className="dash-task-t">{t.title}</span>
                    {label && (
                      <span className={`dash-task-when${late ? ' late' : isToday ? ' today' : ''}`}>
                        {label}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="faint" style={{ margin: 0, fontSize: 13 }}>
              {isInspectingDay && activeDay !== today
                ? `Nenhuma tarefa concluída ou agendada para ${activeDayLabel}.`
                : 'Nada pendente. Crie tarefas para organizar a semana.'}
            </p>
          )}
        </section>
      </div>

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
  const W = 640, H = 180, padB = 4;
  const gap = count <= 14 ? 8 : count <= 30 ? 4 : 1.5;
  const max = Math.max(goal ? goal * 1.15 : 0, ...days.map((d) => byDay[d] || 0), goal ? 60 : 30) * (goal ? 1 : 1.12);
  const bw = Math.max(2, (W - gap * (count - 1)) / count);
  const rx = count <= 14 ? 4 : count <= 30 ? 2 : 1;
  const y = (v: number) => (H - padB) - (v / max) * (H - padB - 10);
  const today = todayKey();

  return (
    <div className="chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={label}>
        {goal ? (
          <line
            x1={0}
            x2={W}
            y1={y(goal)}
            y2={y(goal)}
            stroke="var(--text-3)"
            strokeOpacity="0.5"
            strokeDasharray="3 4"
          />
        ) : null}
        <line x1={0} x2={W} y1={H - padB} y2={H - padB} stroke="var(--line)" />
        {days.map((d, i) => {
          const v = byDay[d] || 0;
          const x = i * (bw + gap);
          const h = Math.max(v ? 3 : 0, H - padB - y(v));
          const isToday = d === today;
          const isSelected = selectedDay === d;
          const isHovered = hover === i;
          const dimmed = Boolean(selectedDay && !isSelected && !isHovered);
          const metGoal = Boolean(goal && v >= goal);

          let baseColor: string;
          if (accentColor) {
            baseColor = accentColor;
          } else if (isToday) {
            baseColor = 'var(--amber)';
          } else if (metGoal) {
            baseColor = 'var(--fire)';
          } else {
            baseColor = 'var(--fire-dim, color-mix(in srgb, var(--fire) 38%, transparent))';
          }

          const fill = dimmed
            ? `color-mix(in srgb, ${accentColor || (isToday ? 'var(--amber)' : 'var(--fire)')} 22%, transparent)`
            : isHovered || isSelected
              ? accentColor || (isToday ? 'var(--amber)' : 'var(--fire)')
              : baseColor;

          const zeroFill = isSelected || isHovered
            ? (accentColor || 'var(--text-2)')
            : 'var(--line-2)';

          return (
            <g
              key={d}
              className={`chart-col${isSelected ? ' selected' : ''}`}
              role="button"
              tabIndex={0}
              aria-pressed={isSelected}
              aria-label={`${relDay(d)}: ${fmt(v)} (${weekdayShort(d)})`}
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
                  y={0}
                  width={bw + Math.min(6, gap + 2)}
                  height={H - padB}
                  rx={6}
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
                  cy={Math.max(5, (v > 0 ? H - padB - h : H - padB - 2) - 6)}
                  r={count > 30 ? 2 : 2.5}
                  fill={v > 0 ? (accentColor || (isToday ? 'var(--amber)' : 'var(--fire)')) : zeroFill}
                />
              )}
            </g>
          );
        })}
      </svg>
      {hover !== null && days[hover] && (
        <div
          className="tip num"
          style={{
            left: `${((hover * (bw + gap) + bw / 2) / W) * 100}%`,
            top: `${(y(byDay[days[hover]] || 0) / H) * 100}%`,
          }}
        >
          {relDay(days[hover])}: {fmt(byDay[days[hover]] || 0)}
        </div>
      )}
    </div>
  );
}
