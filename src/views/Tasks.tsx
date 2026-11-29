import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckSquare, Flag, Trash2, X } from 'lucide-react';
import { useStore } from '../lib/store';
import type { Task } from '../lib/types';
import { addDays, dayKey, relDay, shortDate, todayKey, weekdayShort } from '../lib/util';
import { Check, Empty, inkVar } from '../components/ui';
import { ask } from '../lib/confirm';

type Filter = 'hoje' | 'semana' | 'todas' | 'feitas';

export default function Tasks() {
  const tasks = useStore((s) => s.data.tasks);
  const subjects = useStore((s) => s.data.subjects);
  const { addTask } = useStore.getState();
  const today = todayKey();
  const [filter, setFilter] = useState<Filter>('todas');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState<string>(today);
  const [subjectId, setSubjectId] = useState('');
  const [priority, setPriority] = useState<0 | 1 | 2>(0);

  const submit = () => {
    const clean = title.trim();
    if (!clean) return;
    addTask({ title: clean, due: due || undefined, subjectId: subjectId || undefined, priority });
    setTitle('');
    setPriority(0);
  };

  const open = tasks.filter((t) => !t.done);
  const counts = {
    hoje: open.filter((t) => t.due && t.due <= today).length,
    semana: open.filter((t) => t.due && t.due <= addDays(today, 6)).length,
    todas: open.length,
    feitas: tasks.filter((t) => t.done).length,
  };

  const groups = useMemo(() => {
    const list = filter === 'feitas'
      ? tasks.filter((t) => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0))
      : open.filter((t) => filter === 'todas' || (t.due && t.due <= (filter === 'hoje' ? today : addDays(today, 6))));
    if (filter === 'feitas') {
      const m = new Map<string, Task[]>();
      for (const t of list) { const k = t.doneAt ? dayKey(t.doneAt) : 'sem'; m.set(k, [...(m.get(k) || []), t]); }
      return [...m.entries()].map(([k, items]) => ({ key: k, title: k === 'sem' ? 'Concluídas' : relDay(k), items, late: false }));
    }
    const sort = (a: Task, b: Task) => b.priority - a.priority || a.createdAt - b.createdAt;
    const late = list.filter((t) => t.due && t.due < today).sort(sort);
    const byDue = new Map<string, Task[]>();
    for (const t of list.filter((t) => t.due && t.due >= today)) byDue.set(t.due!, [...(byDue.get(t.due!) || []), t]);
    const out: { key: string; title: string; items: Task[]; late: boolean; hint?: string }[] = [];
    if (late.length) out.push({ key: 'late', title: 'Atrasadas', items: late, late: true });
    [...byDue.keys()].sort().forEach((k) => out.push({ key: k, title: relDay(k), hint: k === today ? shortDate(k) : undefined, items: byDue.get(k)!.sort(sort), late: false }));
    const none = list.filter((t) => !t.due).sort(sort);
    if (none.length) out.push({ key: 'none', title: 'Sem data', items: none, late: false });
    return out;
  }, [tasks, filter, today]);

  // últimos 7 dias de tarefas concluídas
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map((k) => ({ k, n: tasks.filter((t) => t.doneAt && dayKey(t.doneAt) === k).length }));
  const doneWeek = week.reduce((a, b) => a + b.n, 0);
  const dueToday = tasks.filter((t) => t.due === today);
  const doneToday = dueToday.filter((t) => t.done).length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Tarefas</h1>
          <p>{counts.todas ? `${counts.todas} abertas, ${counts.hoje} para hoje.` : 'Tudo em dia.'}</p>
        </div>
      </div>

      <div className="quick-add">
        <input placeholder="O que precisa ser feito?" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} aria-label="Nova tarefa" />
        <DueChip value={due} onChange={setDue} />
        <select className="field" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Matéria">
          <option value="">Sem matéria</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <button className={`chip${priority ? ' on' : ''}`} onClick={() => setPriority(((priority + 1) % 3) as 0 | 1 | 2)} title="Prioridade" aria-label="Prioridade">
          <Flag style={{ color: priority === 2 ? 'var(--red)' : priority === 1 ? 'var(--fire)' : undefined }} />{['Normal', 'Alta', 'Urgente'][priority]}
        </button>
        <button className="btn primary" onClick={submit} disabled={!title.trim()}>Adicionar</button>
      </div>

      <div className="tasks-layout">
        <div>
          <div className="seg" role="group" aria-label="Filtro" style={{ marginBottom: 26 }}>
            <button aria-pressed={filter === 'hoje'} onClick={() => setFilter('hoje')}>Hoje<span className="count">{counts.hoje}</span></button>
            <button aria-pressed={filter === 'semana'} onClick={() => setFilter('semana')}>7 dias<span className="count">{counts.semana}</span></button>
            <button aria-pressed={filter === 'todas'} onClick={() => setFilter('todas')}>Todas<span className="count">{counts.todas}</span></button>
            <button aria-pressed={filter === 'feitas'} onClick={() => setFilter('feitas')}>Concluídas<span className="count">{counts.feitas}</span></button>
          </div>

          {groups.length === 0 ? (
            <Empty icon={<CheckSquare size={20} />} title={filter === 'feitas' ? 'Nenhuma tarefa concluída' : 'Nada por aqui'} text={filter === 'feitas' ? 'Marque tarefas como feitas e elas aparecem aqui.' : 'Escreva uma tarefa no campo acima e tecle Enter.'} />
          ) : groups.map((g) => (
            <div className="group" key={g.key}>
              <h3 className={g.late ? 'late' : ''}>{g.title.charAt(0).toUpperCase() + g.title.slice(1)}<span>{g.items.length}</span></h3>
              {g.items.map((t) => <TaskRow key={t.id} t={t} />)}
            </div>
          ))}
          {filter === 'feitas' && counts.feitas > 0 && (
            <button className="btn ghost" onClick={async () => {
              const doneTasks = tasks.filter((t) => t.done);
              if (await ask(`Apagar ${doneTasks.length} tarefa(s) concluída(s)?`, { text: 'Elas saem da lista e das contagens.', action: 'Apagar concluídas', danger: true })) {
                useStore.getState().clearDone();
              }
            }}><Trash2 />Limpar concluídas</button>
          )}
        </div>

        <aside className="side-stats" aria-label="Resumo das tarefas">
          <div>
            <div className="big num">{doneToday}<span className="faint">/{dueToday.length}</span></div>
            <div className="lbl">concluídas das previstas para hoje</div>
          </div>
          <div>
            <div className="big num">{doneWeek}</div>
            <div className="lbl">concluídas nos últimos 7 dias</div>
            <div className="week-dots">
              {week.map((d) => (
                <div key={d.k} className={d.k === today ? 'today' : ''}>
                  <i className={d.n ? 'has num' : 'num'}>{d.n || ''}</i>
                  {d.k === today ? 'hoje' : weekdayShort(d.k)}
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function DueChip({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const today = todayKey();
  return (
    <label className={`chip${value ? ' on' : ''}`} style={{ position: 'relative', cursor: 'pointer' }} title="Data">
      <CalendarDays />
      {value ? relDay(value) : 'Sem data'}
      <input type="date" value={value} min={addDays(today, -365)} onChange={(e) => onChange(e.target.value)}
        style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} aria-label="Data da tarefa"
        onClick={(e) => (e.target as any).showPicker?.()} />
      {value && <span role="button" aria-label="Remover data" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onChange(''); }} style={{ position: 'relative', zIndex: 1, display: 'grid' }}><X size={12} /></span>}
    </label>
  );
}

function TaskRow({ t }: { t: Task }) {
  const subjects = useStore((s) => s.data.subjects);
  const { updateTask, removeTask } = useStore.getState();
  const [draftTitle, setDraftTitle] = useState(t.title);
  useEffect(() => { setDraftTitle(t.title); }, [t.title]);

  const s = subjects.find((x) => x.id === t.subjectId);
  const today = todayKey();
  const late = !t.done && t.due && t.due < today;

  const commitTitle = () => {
    const clean = draftTitle.trim();
    if (!clean || clean === t.title) {
      setDraftTitle(t.title);
      return;
    }
    updateTask(t.id, { title: clean });
  };

  return (
    <div className={`task${t.done ? ' done' : ''}`}>
      <Check on={t.done} onChange={(v) => updateTask(t.id, { done: v })} ink={s?.ink} round label={t.title} />
      <div className="tt">
        <input
          className="inline-edit"
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          aria-label="Título"
        />
      </div>
      <span className="subj">
        {t.priority > 0 && !t.done && <span className={`flag p${t.priority}`}>{t.priority === 2 ? 'Urgente' : 'Alta'}</span>}
        {s && <><i className="dot" style={inkVar(s.ink)} />{s.name}</>}
      </span>
      <label className={`due num${late ? ' late' : ''}`} style={{ position: 'relative', cursor: 'pointer' }}>
        {t.due ? (late ? `${relDay(t.due)}, atrasada` : relDay(t.due)) : 'Sem data'}
        <input type="date" value={t.due || ''} onChange={(e) => updateTask(t.id, { due: e.target.value || undefined })}
          style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} aria-label="Alterar data" onClick={(e) => (e.target as any).showPicker?.()} />
      </label>
      <button className="icon-btn sm del" onClick={() => removeTask(t.id)} aria-label="Excluir tarefa"><Trash2 /></button>
    </div>
  );
}
