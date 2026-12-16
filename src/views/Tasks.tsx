import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, CheckSquare, ChevronUp, Flag, GripHorizontal, Plus, Trash2, X } from 'lucide-react';
import { useStore } from '../lib/store';
import type { Task } from '../lib/types';
import { addDays, dayKey, inkHex, relDay, shortDate, todayKey } from '../lib/util';
import { Check, Empty, Select, inkVar } from '../components/ui';
import { ask } from '../lib/confirm';
import { getBindingLabel } from '../lib/keybindings';

type Filter = 'hoje' | 'semana' | 'todas' | 'feitas';
type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface PadRect {
  x: number;
  y: number;
  w: number;
  h: number;
  collapsed?: boolean;
}

const STORAGE_KEY = 'vertice-tasks-pad-v1';
const MIN_W = 320;
const MIN_H = 280;
const MIN_TOP = 42;

function clampRect(r: PadRect): PadRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const w = Math.max(MIN_W, Math.min(r.w, vw - 24));
  const h = Math.max(MIN_H, Math.min(r.h, vh - MIN_TOP - 12));
  const maxX = Math.max(12, vw - w - 12);
  const maxY = Math.max(MIN_TOP, vh - (r.collapsed ? 48 : h) - 12);
  const x = Math.max(12, Math.min(r.x, maxX));
  const y = Math.max(MIN_TOP, Math.min(r.y, maxY));
  return { x, y, w, h, collapsed: !!r.collapsed };
}

function loadRect(): PadRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const fallback: PadRect = { x: Math.max(250, vw - 440 - 28), y: 56, w: 430, h: 520, collapsed: false };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return clampRect(fallback);
    const parsed = JSON.parse(raw);
    if (typeof parsed.x === 'number' && typeof parsed.y === 'number' && typeof parsed.w === 'number' && typeof parsed.h === 'number') {
      return clampRect(parsed);
    }
  } catch {}
  return clampRect(fallback);
}

export default function Tasks() {
  const tasksOpen = useStore((s) => s.tasksOpen);
  const tasks = useStore((s) => s.data.tasks);
  const subjects = useStore((s) => s.data.subjects);
  const keybindings = useStore((s) => s.data.settings.keybindings);
  const minuteTick = useStore((s) => Math.floor(s.now / 60000));
  const { addTask, toggleTasks } = useStore.getState();
  const today = useMemo(() => todayKey(minuteTick * 60000), [minuteTick]);
  const tasksShortcut = getBindingLabel('nav:tarefas', keybindings);

  const [rect, setRect] = useState<PadRect>(loadRect);
  const [interacting, setInteracting] = useState(false);
  const [filter, setFilter] = useState<Filter>('todas');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState<string>(today);
  const [subjectId, setSubjectId] = useState('');
  const [priority, setPriority] = useState<0 | 1 | 2>(0);
  const lastDayRef = useRef(today);
  const rectRef = useRef(rect);
  rectRef.current = rect;

  useEffect(() => {
    if (today !== lastDayRef.current) {
      setDue((cur) => (cur === lastDayRef.current ? today : cur));
      lastDayRef.current = today;
    }
  }, [today, tasksOpen]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(rect)); } catch {}
  }, [rect]);

  useEffect(() => {
    const onResize = () => setRect((r) => clampRect(r));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('tasks-dragging', interacting);
    return () => { document.documentElement.classList.remove('tasks-dragging'); };
  }, [interacting]);

  const startMove = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, select, label')) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const init = rectRef.current;
    setInteracting(true);

    const onMove = (ev: MouseEvent) => {
      const next = clampRect({
        ...init,
        x: init.x + (ev.clientX - startX),
        y: init.y + (ev.clientY - startY),
      });
      setRect(next);
    };
    const onUp = () => {
      setInteracting(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  const startResize = (dir: ResizeDir, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const init = rectRef.current;
    setInteracting(true);

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let { x, y, w, h } = init;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      if (dir.includes('e')) {
        w = Math.max(MIN_W, Math.min(vw - x - 12, init.w + dx));
      }
      if (dir.includes('s')) {
        h = Math.max(MIN_H, Math.min(vh - y - 12, init.h + dy));
      }
      if (dir.includes('w')) {
        const maxLeft = init.x + init.w - MIN_W;
        const newX = Math.max(12, Math.min(maxLeft, init.x + dx));
        w = init.w + (init.x - newX);
        x = newX;
      }
      if (dir.includes('n')) {
        const maxTop = init.y + init.h - MIN_H;
        const newY = Math.max(MIN_TOP, Math.min(maxTop, init.y + dy));
        h = init.h + (init.y - newY);
        y = newY;
      }
      setRect({ x, y, w, h, collapsed: false });
    };
    const onUp = () => {
      setInteracting(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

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

  const [mounted, setMounted] = useState(tasksOpen);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (tasksOpen) {
      setMounted(true);
      setClosing(false);
      return;
    }
    setClosing(true);
    const t = setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, 185);
    return () => clearTimeout(t);
  }, [tasksOpen]);

  const since7d = addDays(today, -6);
  const doneWeek = tasks.filter((t) => t.doneAt && dayKey(t.doneAt) >= since7d).length;
  const dueToday = tasks.filter((t) => t.due === today);
  const doneToday = dueToday.filter((t) => t.done).length;

  if (!mounted) return null;

  return (
    <>
      {interacting && <div className="tasks-pad-shield" />}
      <aside
        className={`tasks-pad${rect.collapsed ? ' collapsed' : ''}${interacting ? ' interacting' : ''}${closing ? ' closing' : ''}`}
        style={{
          left: rect.x,
          top: rect.y,
          width: rect.w,
          height: rect.collapsed ? 45 : rect.h,
        }}
        aria-label="Bloco de tarefas"
      >
        {!rect.collapsed && (
          <>
            <div className="tp-resizer n" onMouseDown={(e) => startResize('n', e)} />
            <div className="tp-resizer s" onMouseDown={(e) => startResize('s', e)} />
            <div className="tp-resizer e" onMouseDown={(e) => startResize('e', e)} />
            <div className="tp-resizer w" onMouseDown={(e) => startResize('w', e)} />
            <div className="tp-resizer ne" onMouseDown={(e) => startResize('ne', e)} />
            <div className="tp-resizer nw" onMouseDown={(e) => startResize('nw', e)} />
            <div className="tp-resizer sw" onMouseDown={(e) => startResize('sw', e)} />
            <div className="tp-resizer se" onMouseDown={(e) => startResize('se', e)} title="Arraste para ajustar o tamanho" />
          </>
        )}

        <header
          className="tasks-pad-head"
          onMouseDown={startMove}
          onDragStart={(e) => e.preventDefault()}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            setRect((r) => clampRect({ ...r, collapsed: !r.collapsed }));
          }}
        >
          <div className="tp-title">
            <CheckSquare size={15} className="tp-icon" />
            <b>Tarefas</b>
            <span className="tp-sub num">
              {counts.todas ? `${counts.todas} ${counts.todas === 1 ? 'aberta' : 'abertas'}${counts.hoje ? ` · ${counts.hoje} hoje` : ''}` : 'Tudo em dia'}
            </span>
          </div>
          <GripHorizontal size={14} className="tp-grip" />
          <div className="tp-actions">
            <button
              className="icon-btn sm tp-collapse-btn"
              onClick={() => setRect((r) => clampRect({ ...r, collapsed: !r.collapsed }))}
              aria-label={rect.collapsed ? 'Expandir tarefas' : 'Recolher tarefas'}
              title={rect.collapsed ? 'Expandir' : 'Recolher'}
            >
              <ChevronUp className={`tp-chevron${rect.collapsed ? ' is-collapsed' : ''}`} />
            </button>
            <button
              className="icon-btn sm"
              onClick={() => toggleTasks(false)}
              aria-label="Fechar tarefas"
              title={tasksShortcut ? `Fechar (${tasksShortcut})` : 'Fechar'}
            >
              <X />
            </button>
          </div>
        </header>

        <div className="tp-content" aria-hidden={rect.collapsed}>
          <div className="tp-add">
            <div className="tp-add-top">
              <input
                placeholder="O que precisa ser feito?"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
                aria-label="Nova tarefa"
              />
              <button className="btn primary tp-add-btn" onClick={submit} disabled={!title.trim()} title="Adicionar tarefa">
                <Plus />Adicionar
              </button>
            </div>
            <div className="tp-add-meta">
              <DueChip value={due} onChange={setDue} />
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
                className={`chip tp-prio-chip${priority ? ' on' : ''}`}
                onClick={() => setPriority(((priority + 1) % 3) as 0 | 1 | 2)}
                title="Prioridade"
                aria-label="Prioridade"
              >
                <Flag style={{ color: priority === 2 ? 'var(--red)' : priority === 1 ? 'var(--fire)' : undefined }} />
                {['Normal', 'Alta', 'Urgente'][priority]}
              </button>
            </div>
          </div>

          <div className="tp-bar">
            <div className="seg tp-seg" role="group" aria-label="Filtro">
              <button aria-pressed={filter === 'hoje'} onClick={() => setFilter('hoje')}>Hoje<span className="count">{counts.hoje}</span></button>
              <button aria-pressed={filter === 'semana'} onClick={() => setFilter('semana')}>7 dias<span className="count">{counts.semana}</span></button>
              <button aria-pressed={filter === 'todas'} onClick={() => setFilter('todas')}>Todas<span className="count">{counts.todas}</span></button>
              <button aria-pressed={filter === 'feitas'} onClick={() => setFilter('feitas')}>Feitas<span className="count">{counts.feitas}</span></button>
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
                  {g.items.map((t) => <TaskRow key={t.id} t={t} />)}
                </div>
              ))
            )}

            {filter === 'feitas' && counts.feitas > 0 && (
              <div style={{ padding: '8px 4px 4px' }}>
                <button
                  className="btn ghost"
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
            <span className="num">Últimos 7 dias: <b>{doneWeek}</b></span>
          </footer>
        </div>
      </aside>
    </>
  );
}

function DueChip({ value, onChange }: { value: string; onChange: (v: string) => void }) {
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
    <div className={`tp-task${t.done ? ' done' : ''}`}>
      <Check on={t.done} onChange={(v) => updateTask(t.id, { done: v })} ink={s?.ink} round label={t.title} />
      <div className="tp-task-main">
        <input
          className="inline-edit tp-task-input"
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          aria-label="Título"
        />
        {(s || (t.priority > 0 && !t.done) || t.due) && (
          <div className="tp-task-sub">
            {t.priority > 0 && !t.done && <span className={`flag p${t.priority}`}>{t.priority === 2 ? 'Urgente' : 'Alta'}</span>}
            {s && <span className="tp-task-subj"><i className="dot" style={inkVar(s.ink)} />{s.name}</span>}
            <label className={`tp-task-due num${late ? ' late' : ''}`} style={{ position: 'relative', cursor: 'pointer' }}>
              {t.due ? (late ? `${relDay(t.due)} · atrasada` : relDay(t.due)) : 'Sem data'}
              <input
                type="date"
                value={t.due || ''}
                onChange={(e) => updateTask(t.id, { due: e.target.value || undefined })}
                style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
                aria-label="Alterar data"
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
            onClick={(e) => (e.target as any).showPicker?.()}
          />
        </label>
      )}
      <button className="icon-btn sm del" onClick={() => removeTask(t.id)} aria-label="Excluir tarefa">
        <Trash2 />
      </button>
    </div>
  );
}
