import { useMemo, useState } from 'react';
import { Flame } from 'lucide-react';
import { useStore } from '../lib/store';
import { addDays, dayKey, diffDays, fmtMinutes, greeting, longDate, pct, relDay, subjectStats, todayKey, weekdayShort } from '../lib/util';
import { AppIcon, Check, Mark, inkVar } from '../components/ui';
import { ask } from '../lib/confirm';
import { useGoogleTasks } from '../lib/googleTasks';

export default function Dashboard() {
  const data = useStore((s) => s.data);
  const { go, selectSubject, updateTask, openShortcut } = useStore.getState();
  const gt = useGoogleTasks();
  const { subjects, sessions, tasks, shortcuts, settings } = data;
  const today = todayKey();

  const byDay = useMemo(() => {
    const m: Record<string, number> = {};
    for (const s of sessions) { const k = dayKey(s.start); m[k] = (m[k] || 0) + s.minutes; }
    return m;
  }, [sessions]);

  const todayMin = byDay[today] || 0;
  const week = Array.from({ length: 7 }, (_, i) => byDay[addDays(today, -i)] || 0).reduce((a, b) => a + b, 0);
  const lastWeek = Array.from({ length: 7 }, (_, i) => byDay[addDays(today, -7 - i)] || 0).reduce((a, b) => a + b, 0);
  let streak = 0;
  for (let i = byDay[today] ? 0 : 1; byDay[addDays(today, -i)]; i++) streak++;

  const allTopics = subjects.flatMap((s) => s.topics);
  const doneTopics = allTopics.filter((t) => t.done).length;
  const qT = allTopics.reduce((a, t) => a + t.qTotal, 0) + subjects.reduce((a, s) => a + (s.qExtraTotal || 0), 0);
  const qR = allTopics.reduce((a, t) => a + t.qRight, 0) + subjects.reduce((a, s) => a + (s.qExtraRight || 0), 0);

  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const perSubject = useMemo(() => {
    const since = addDays(today, -6);
    const m: Record<string, number> = {};
    for (const s of sessions) if (dayKey(s.start) >= since) m[s.subjectId || '_'] = (m[s.subjectId || '_'] || 0) + s.minutes;
    return m;
  }, [sessions, today]);
  const splitTotal = Object.values(perSubject).reduce((a, b) => a + b, 0);

  const open = tasks
    .filter((t) => !t.done || (t.doneAt && dayKey(t.doneAt) === today))
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999') || b.priority - a.priority)
    .slice(0, 6);

  const dock = (shortcuts.some((s) => s.pinned) ? shortcuts.filter((s) => s.pinned) : shortcuts).slice(0, 9);
  const examIn = settings.examDate ? diffDays(settings.examDate, today) : null;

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

      <section className="kpis" aria-label="Resumo">
        <div className="kpi">
          <div className="k-label">Estudado hoje</div>
          <div className="k-value num">{fmtMinutes(todayMin)}<small>de {fmtMinutes(settings.goalMinutes)}</small></div>
          <div className={`goal${todayMin >= settings.goalMinutes ? ' met' : ''}`}><i style={{ width: `${Math.min(100, pct(todayMin, settings.goalMinutes))}%` }} /></div>
          <div className="k-sub">{streak > 1 ? <span className="streak"><Flame />{streak} dias seguidos estudando</span> : todayMin >= settings.goalMinutes ? 'Meta do dia cumprida' : todayMin ? 'Bom começo' : 'Inicie um foco para registrar o dia'}</div>
        </div>
        <div className="kpi">
          <div className="k-label">Últimos 7 dias</div>
          <div className="k-value num">{fmtMinutes(week)}</div>
          <div className="k-sub">{lastWeek ? `${week >= lastWeek ? '+' : '−'}${Math.abs(pct(week - lastWeek, lastWeek))}% sobre a semana anterior` : 'Sem semana anterior'}</div>
        </div>
        <div className="kpi">
          <div className="k-label">Matérias</div>
          <div className="k-value num">{pct(doneTopics, allTopics.length)}<small>%</small></div>
          <div className="k-sub">{doneTopics} de {allTopics.length} tópicos</div>
        </div>
        <div className="kpi">
          <div className="k-label">Acerto em questões</div>
          <div className="k-value num">{qT ? pct(qR, qT) : '–'}{qT ? <small>%</small> : null}</div>
          <div className="k-sub">{qT.toLocaleString('pt-BR')} resolvidas</div>
        </div>
      </section>

      <section className="grid-2">
        <div>
          <div className="sec-row"><h2 className="sec">Tempo de estudo</h2><span className="aside">últimos 14 dias, linha na meta diária</span></div>
          <BarChart days={days} byDay={byDay} goal={settings.goalMinutes} />
        </div>
        <div>
          <div className="sec-row"><h2 className="sec">Por matéria</h2><span className="aside">7 dias</span></div>
          {splitTotal ? (
            <>
              <div className="split">
                {subjects.filter((s) => perSubject[s.id]).map((s) => <i key={s.id} style={{ ...inkVar(s.ink), flexGrow: perSubject[s.id] }} title={s.name} />)}
                {perSubject._ ? <i style={{ background: '#3a3a3a', flexGrow: perSubject._ }} title="Sem matéria" /> : null}
              </div>
              <div className="legend">
                {subjects.filter((s) => perSubject[s.id]).sort((a, b) => perSubject[b.id] - perSubject[a.id]).map((s) => (
                  <div key={s.id}><i className="dot" style={inkVar(s.ink)} /><span>{s.name}</span><b className="num">{fmtMinutes(perSubject[s.id])}</b></div>
                ))}
                {perSubject._ ? <div><i className="dot" style={{ background: '#3a3a3a' }} /><span>Sem matéria</span><b className="num">{fmtMinutes(perSubject._)}</b></div> : null}
              </div>
            </>
          ) : <p className="faint" style={{ margin: 0 }}>Escolha a matéria no pomodoro e o tempo aparece aqui.</p>}
        </div>
      </section>

      <section className="grid-2">
        <div>
          <div className="sec-row"><h2 className="sec">Progresso nas matérias</h2><button className="link" onClick={() => go('edital')}>Abrir matérias</button></div>
          {subjects.length ? (
            <div className="subj-list">
              {subjects.map((s) => {
                const st = subjectStats(s);
                return (
                  <button key={s.id} className="subj-row" onClick={() => { selectSubject(s.id); go('edital'); }}>
                    <span className="name"><Mark ink={s.ink} progress={st.progress}>{s.name}</Mark></span>
                    <span className="meta num">{st.done}/{st.total} tópicos{st.qT ? `, ${pct(st.qR, st.qT)}% acerto` : ''}</span>
                    <span className="p num">{Math.round(st.progress * 100)}%</span>
                  </button>
                );
              })}
            </div>
          ) : <p className="faint">Adicione as matérias do seu edital para acompanhar o progresso.</p>}
        </div>
        <div>
          <div className="sec-row"><h2 className="sec">Próximas tarefas</h2><button className="link" onClick={() => go('tarefas')}>Ver todas</button></div>
          {open.length ? (
            <div className="task-mini">
              {open.map((t) => {
                const s = subjects.find((x) => x.id === t.subjectId);
                const late = !t.done && t.due && t.due < today;
                return (
                  <div key={t.id} className={`row${t.done ? ' done' : ''}`}>
                    <Check on={t.done} onChange={async (v) => {
                      if (gt.connected) {
                        const ok = await ask(v ? `Marcar "${t.title}" como concluída no Google Tasks?` : `Reabrir "${t.title}" no Google Tasks?`, {
                          text: 'Essa alteração será atualizada também na sua lista do Google Tasks.',
                          action: v ? 'Concluir tarefa' : 'Reabrir tarefa',
                        });
                        if (!ok) return;
                      }
                      updateTask(t.id, { done: v });
                      if (gt.connected) {
                        const updated = useStore.getState().data.tasks.find((x) => x.id === t.id);
                        if (updated) await gt.pushUpdate(updated);
                      }
                    }} ink={s?.ink} round label={t.title} />
                    <span className="tt">{t.title}</span>
                    {t.due && <span className={`when${late ? ' late' : ''}`}>{late ? 'Atrasada' : relDay(t.due)}</span>}
                  </div>
                );
              })}
            </div>
          ) : <p className="faint">Nada pendente. Crie tarefas para organizar a semana.</p>}
        </div>
      </section>

      {dock.length > 0 && (
        <section>
          <div className="sec-row"><h2 className="sec">Atalhos</h2><button className="link" onClick={() => go('atalhos')}>Gerenciar atalhos</button></div>
          <div className="dock">
            {dock.map((s) => (
              <button key={s.id} onClick={() => openShortcut(s)} title={`Abrir ${s.name}`}>
                <AppIcon s={s} /><span>{s.name}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function BarChart({ days, byDay, goal, fmt = fmtMinutes, label = 'Minutos estudados por dia' }: { days: string[]; byDay: Record<string, number>; goal?: number; fmt?: (n: number) => string; label?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = 200, padB = 26, gap = 10;
  const max = Math.max(goal ? goal * 1.15 : 0, ...days.map((d) => byDay[d] || 0), goal ? 60 : 10) * (goal ? 1 : 1.08);
  const bw = (W - gap * (days.length - 1)) / days.length;
  const y = (v: number) => (H - padB) - (v / max) * (H - padB - 8);
  const today = todayKey();
  return (
    <div className="chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {goal ? <line x1={0} x2={W} y1={y(goal)} y2={y(goal)} stroke="var(--amber)" strokeOpacity="0.65" strokeDasharray="2 4" /> : null}
        <line x1={0} x2={W} y1={H - padB} y2={H - padB} stroke="var(--line-2)" />
        {days.map((d, i) => {
          const v = byDay[d] || 0;
          const x = i * (bw + gap);
          const h = Math.max(v ? 3 : 0, H - padB - y(v));
          const isToday = d === today;
          const fill = isToday ? 'var(--amber)' : goal ? (v >= goal ? 'var(--fire)' : 'color-mix(in srgb, var(--fire) 45%, transparent)') : 'color-mix(in srgb, var(--fire) 65%, transparent)';
          return (
            <g key={d} onMouseEnter={() => setHover(i)}>
              <rect x={x - gap / 2} y={0} width={bw + gap} height={H} fill="transparent" />
              {v === 0 && <rect x={x} y={H - padB - 2} width={bw} height={2} rx={1} fill="var(--line-2)" />}
              <rect x={x} y={H - padB - h} width={bw} height={h} rx={3} fill={hover === i ? 'var(--fire-hi)' : fill} style={{ transition: 'fill .15s' }} />
              <text x={x + bw / 2} y={H - 6} textAnchor="middle" fontSize="11" fill={isToday ? 'var(--amber)' : 'var(--text-3)'} fontWeight={isToday ? '600' : '400'} fontFamily="Geist">
                {isToday ? 'hoje' : i % 2 === 1 ? weekdayShort(d) : ''}
              </text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="tip num" style={{ left: `${((hover * (bw + gap) + bw / 2) / W) * 100}%`, top: `${(y(byDay[days[hover]] || 0) / H) * 100}%` }}>
          {relDay(days[hover])}: {fmt(byDay[days[hover]] || 0)}
        </div>
      )}
    </div>
  );
}
