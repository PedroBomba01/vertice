import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, CheckSquare, Flag, Plus, Trash2, X } from 'lucide-react';
import { useStore } from '../lib/store';
import type { Task } from '../lib/types';
import { addDays, dayKey, inkHex, relDay, shortDate, todayKey } from '../lib/util';
import { Check, Empty, Select, inkVar } from '../components/ui';
import { ask } from '../lib/confirm';
import { getBindingLabel } from '../lib/keybindings';

type Filter = 'hoje' | 'semana' | 'todas' | 'feitas';

export default function Tasks() {
  const tasksOpen = useStore((s) => s.tasksOpen);
  const tasks = useStore((s) => s.data.tasks);
  const subjects = useStore((s) => s.data.subjects);
  const keybindings = useStore((s) => s.data.settings.keybindings);
  const minuteTick = useStore((s) => Math.floor(s.now / 60000));
  const { addTask, toggleTasks } = useStore.getState();
  const today = useMemo(() => todayKey(minuteTick * 60000), [minuteTick]);
  const tasksShortcut = getBindingLabel('nav:tarefas', keybindings);

  const [filter, setFilter] = useState<Filter>('todas');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState<string>(today);
  const [subjectId, setSubjectId] = useState('');
  const [priority, setPriority] = useState<0 | 1 | 2>(0);
  const lastDayRef = useRef(today);

  useEffect(() => {
    if (today !== lastDayRef.current) {
      setDue((cur) => (cur === lastDayRef.current ? today : cur));
      lastDayRef.current = today;
    }
  }, [today, tasksOpen]);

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

  const since7d = addDays(today, -6);
  const doneWeek = tasks.filter((t) => t.doneAt && dayKey(t.doneAt) >= since7d).length;
  const dueToday = tasks.filter((t) => t.due === today);
  const doneToday = dueToday.filter((t) => t.done).length;

  return (
    <>
      <div
        className={`tasks-backdrop${tasksOpen ? ' open' : ''}`}
        onClick={() => toggleTasks(false)}
        aria-hidden="true"
      />
      <div className={`tasks-dock-shell${tasksOpen ? ' open' : ''}`} aria-hidden={!tasksOpen || undefined}>
        <aside className="tasks-dock" aria-label="Painel de tarefas">
        <header className="tasks-pad-head">
          <div className="tp-title">
            <CheckSquare size={15} className="tp-icon" />
            <b>Tarefas</b>
            <span className="tp-sub num">
              {counts.todas ? `${counts.todas} ${counts.todas === 1 ? 'aberta' : 'abertas'}${counts.hoje ? ` · ${counts.hoje} hoje` : ''}` : 'Tudo em dia'}
            </span>
          </div>
          <div className="tp-actions">
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => toggleTasks(false)}
              aria-label="Fechar tarefas"
              title={tasksShortcut ? `Fechar (${tasksShortcut})` : 'Fechar'}
              tabIndex={tasksOpen ? 0 : -1}
            >
              <X />
            </button>
          </div>
        </header>

        <div className="tp-content">
          <div className="tp-add">
            <div className="tp-add-top">
              <input
                placeholder="O que precisa ser feito?"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
                aria-label="Nova tarefa"
                tabIndex={tasksOpen ? 0 : -1}
              />
              <button
                type="button"
                className="btn tp-add-btn"
                onClick={submit}
                disabled={!title.trim()}
                title="Adicionar tarefa"
                tabIndex={tasksOpen ? 0 : -1}
              >
                <Plus />Adicionar
              </button>
            </div>
            <div className="tp-add-meta">
              <DueChip value={due} onChange={setDue} disabled={!tasksOpen} />
              <Select
                className="tp-subj-select"
                value={subjectId}
                onChange={setSubjectId}
                ariaLabel="Matéria"
                options={[
                  { value: '', label: 'Sem matéria' },
                  ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
                ]}
              />
              <button
                type="button"
                className={`chip tp-prio-chip${priority ? ' on' : ''}`}
                onClick={() => setPriority(((priority + 1) % 3) as 0 | 1 | 2)}
                title="Prioridade"
                aria-label="Prioridade"
                tabIndex={tasksOpen ? 0 : -1}
              >
                <Flag style={{ color: priority === 2 ? 'var(--red)' : priority === 1 ? 'var(--amber)' : undefined }} />
                {['Normal', 'Alta', 'Urgente'][priority]}
              </button>
            </div>
          </div>

          <div className="tp-bar">
            <div className="seg tp-seg" role="group" aria-label="Filtro">
              <button aria-pressed={filter === 'hoje'} onClick={() => setFilter('hoje')} tabIndex={tasksOpen ? 0 : -1}>Hoje<span className="count">{counts.hoje}</span></button>
              <button aria-pressed={filter === 'semana'} onClick={() => setFilter('semana')} tabIndex={tasksOpen ? 0 : -1}>7 dias<span className="count">{counts.semana}</span></button>
              <button aria-pressed={filter === 'todas'} onClick={() => setFilter('todas')} tabIndex={tasksOpen ? 0 : -1}>Todas<span className="count">{counts.todas}</span></button>
              <button aria-pressed={filter === 'feitas'} onClick={() => setFilter('feitas')} tabIndex={tasksOpen ? 0 : -1}>Feitas<span className="count">{counts.feitas}</span></button>
            </div>
          </div>

          <div className="tp-body">
            {groups.length === 0 ? (
              <Empty
                icon={<CheckSquare size={18} />}
                title={filter === 'feitas' ? 'Nenhuma tarefa concluída' : 'Nada por aqui'}
                text={filter === 'feitas' ? 'Marque tarefas como feitas e elas aparecem aqui.' : 'Escreva uma tarefa acima e tecle Enter.'}
              />
            ) : (
              groups.map((g) => (
                <div className="tp-group" key={g.key}>
                  <h3 className={g.late ? 'late' : ''}>
                    {g.title.charAt(0).toUpperCase() + g.title.slice(1)}
                    <span>{g.items.length}</span>
                  </h3>
                  {g.items.map((t) => <TaskRow key={t.id} t={t} interactive={tasksOpen} />)}
                </div>
              ))
            )}

            {filter === 'feitas' && counts.feitas > 0 && (
              <div style={{ padding: '8px 4px 4px' }}>
                <button
                  type="button"
                  className="btn ghost"
                  tabIndex={tasksOpen ? 0 : -1}
                  onClick={async () => {
                    const doneTasks = tasks.filter((t) => t.done);
                    if (await ask(`Apagar ${doneTasks.length} tarefa(s) concluída(s)?`, { text: 'Elas saem da lista e das contagens.', action: 'Apagar concluídas', danger: true })) {
                      useStore.getState().clearDone();
                    }
                  }}
                >
                  <Trash2 />Limpar concluídas
                </button>
              </div>
            )}
          </div>

          <footer className="tp-foot">
            <span className="num">Hoje: <b>{doneToday}/{dueToday.length}</b> concluídas</span>
            <span className="num">7 dias: <b>{doneWeek}</b></span>
          </footer>
        </div>
      </aside>
    </div>
    </>
  );
}

function DueChip({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const today = todayKey();
  return (
    <label className={`chip tp-due-chip${value ? ' on' : ''}`} style={{ position: 'relative', cursor: 'pointer' }} title="Data">
      <CalendarDays />
      {value ? relDay(value) : 'Sem data'}
      <input
        type="date"
        value={value}
        min={addDays(today, -365)}
        onChange={(e) => onChange(e.target.value)}
        style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
        aria-label="Data da tarefa"
        tabIndex={disabled ? -1 : 0}
        onClick={(e) => (e.target as any).showPicker?.()}
      />
      {value && (
        <span
          role="button"
          aria-label="Remover data"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onChange(''); }}
          style={{ position: 'relative', zIndex: 1, display: 'grid' }}
        >
          <X size={11} />
        </span>
      )}
    </label>
  );
}

function TaskRow({ t, interactive }: { t: Task; interactive: boolean }) {
  const subjects = useStore((s) => s.data.subjects);
  const { updateTask, removeTask } = useStore.getState();
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(t.title);
  useEffect(() => { setDraftTitle(t.title); }, [t.title]);

  const s = subjects.find((x) => x.id === t.subjectId);
  const today = todayKey();
  const late = !t.done && t.due && t.due < today;
  const isToday = !t.done && t.due === today;

  const commitTitle = () => {
    setEditing(false);
    const clean = draftTitle.trim();
    if (!clean || clean === t.title) {
      setDraftTitle(t.title);
      return;
    }
    updateTask(t.id, { title: clean });
  };

  return (
    <div className={`tp-task${t.done ? ' done' : ''}`}>
      <Check on={t.done} onChange={(v) => updateTask(t.id, { done: v })} ink={s?.ink} round label={t.title} />
      <div className="tp-task-main">
        {editing ? (
          <textarea
            className="inline-edit tp-task-input"
            rows={2}
            autoFocus
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                (e.target as HTMLTextAreaElement).blur();
              }
              if (e.key === 'Escape') {
                setDraftTitle(t.title);
                setEditing(false);
              }
            }}
            aria-label="Título"
            tabIndex={interactive ? 0 : -1}
          />
        ) : (
          <button
            type="button"
            className="tp-task-title"
            onClick={() => setEditing(true)}
            title={t.title}
            tabIndex={interactive ? 0 : -1}
          >
            {t.title}
          </button>
        )}
        {(s || (t.priority > 0 && !t.done) || t.due) && (
          <div className="tp-task-sub">
            {t.priority > 0 && !t.done && <span className={`flag p${t.priority}`}>{t.priority === 2 ? 'Urgente' : 'Alta'}</span>}
            {s && <span className="tp-task-subj"><i className="dot" style={inkVar(s.ink)} />{s.name}</span>}
            <label className={`tp-task-due num${late ? ' late' : isToday ? ' today' : ''}`} style={{ position: 'relative', cursor: 'pointer' }}>
              {t.due ? (late ? `${relDay(t.due)} · atrasada` : relDay(t.due)) : 'Sem data'}
              <input
                type="date"
                value={t.due || ''}
                onChange={(e) => updateTask(t.id, { due: e.target.value || undefined })}
                style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
                aria-label="Alterar data"
                tabIndex={interactive ? 0 : -1}
                onClick={(e) => (e.target as any).showPicker?.()}
              />
            </label>
          </div>
        )}
      </div>
      {!s && !(t.priority > 0 && !t.done) && !t.due && (
        <label className="tp-task-due num" style={{ position: 'relative', cursor: 'pointer' }}>
          Data
          <input
            type="date"
            value=""
            onChange={(e) => updateTask(t.id, { due: e.target.value || undefined })}
            style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
            aria-label="Definir data"
            tabIndex={interactive ? 0 : -1}
            onClick={(e) => (e.target as any).showPicker?.()}
          />
        </label>
      )}
      <button
        type="button"
        className="icon-btn sm del"
        onClick={() => removeTask(t.id)}
        aria-label="Excluir tarefa"
        tabIndex={interactive ? 0 : -1}
      >
        <Trash2 />
      </button>
    </div>
  );
}
