import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckSquare, Eye, EyeOff, Flag, LogOut, RotateCw, Trash2, X } from 'lucide-react';
import { useStore } from '../lib/store';
import type { Task } from '../lib/types';
import { addDays, dayKey, relDay, shortDate, todayKey, weekdayShort } from '../lib/util';
import { Check, Empty, Modal, inkVar } from '../components/ui';
import { ask } from '../lib/confirm';
import { ensureGoogleAuthInit, useGoogleTasks } from '../lib/googleTasks';

type Filter = 'hoje' | 'semana' | 'todas' | 'feitas';

export default function Tasks() {
  const tasks = useStore((s) => s.data.tasks);
  const subjects = useStore((s) => s.data.subjects);
  const googleTaskListId = useStore((s) => s.data.googleTaskListId);
  const hiddenListIds = useStore((s) => s.data.hiddenGoogleTaskListIds) || [];
  const { addTask, setGoogleTaskListId, toggleHiddenGoogleTaskList, notify } = useStore.getState();
  const gt = useGoogleTasks();
  const today = todayKey();
  const [filter, setFilter] = useState<Filter>('todas');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState<string>(today);
  const [subjectId, setSubjectId] = useState('');
  const [priority, setPriority] = useState<0 | 1 | 2>(0);
  const [listsModal, setListsModal] = useState(false);

  const visibleLists = useMemo(
    () => gt.lists.filter((l) => !hiddenListIds.includes(l.id)),
    [gt.lists, hiddenListIds]
  );

  useEffect(() => {
    ensureGoogleAuthInit();
  }, []);

  const submit = async () => {
    const clean = title.trim();
    if (!clean) return;
    if (gt.connected) {
      const ok = await ask(`Criar "${clean}" no Google Tasks?`, {
        text: 'A tarefa será adicionada ao Vértice e enviada para a sua lista sincronizada do Google Tasks.',
        action: 'Criar e sincronizar',
      });
      if (!ok) return;
    }
    const created = addTask({ title: clean, due: due || undefined, subjectId: subjectId || undefined, priority });
    setTitle(''); setPriority(0);
    if (gt.connected) await gt.pushCreate(created);
  };

  const handleSyncClick = async () => {
    const ok = await ask('Sincronizar tarefas com o Google Tasks?', {
      text: 'As tarefas da lista selecionada do Google Tasks serão atualizadas e novas tarefas locais serão enviadas ao Google Tasks.',
      action: 'Sincronizar agora',
    });
    if (ok) await gt.syncNow();
  };

  const handleListChange = async (newListId: string) => {
    setGoogleTaskListId(newListId);
    const listName = gt.lists.find((l) => l.id === newListId)?.title || 'selecionada';
    const ok = await ask(`Sincronizar com a lista "${listName}" do Google Tasks?`, {
      text: 'Suas tarefas serão sincronizadas com a nova lista escolhida.',
      action: 'Sincronizar lista',
    });
    if (ok) await gt.syncNow();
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
  const syncTime = gt.lastSyncAt ? new Date(gt.lastSyncAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Tarefas</h1>
          <p>
            {counts.todas ? `${counts.todas} abertas, ${counts.hoje} para hoje.` : 'Tudo em dia.'}
            {gt.connected && syncTime ? ` · Google Tasks sincronizado às ${syncTime}` : ''}
          </p>
        </div>
        <div className="actions">
          {!gt.connected ? (
            <button className="gsi-material-button" onClick={() => gt.signIn()} disabled={gt.loading}>
              <div className="gsi-material-button-state" />
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style={{ display: 'block' }}>
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  {gt.loading ? 'Conectando…' : 'Sincronizar com Google Tasks'}
                </span>
              </div>
            </button>
          ) : (
            <div className="gtasks-bar">
              {visibleLists.length > 0 && (
                <select
                  className="field gtasks-list"
                  value={
                    googleTaskListId && visibleLists.some((l) => l.id === googleTaskListId)
                      ? googleTaskListId
                      : visibleLists[0]?.id || ''
                  }
                  onChange={(e) => handleListChange(e.target.value)}
                  aria-label="Lista do Google Tasks"
                  title="Lista do Google Tasks"
                >
                  {visibleLists.map((l) => (
                    <option key={l.id} value={l.id}>{l.title}</option>
                  ))}
                </select>
              )}
              {gt.lists.length > 0 && (
                <button
                  className="icon-btn"
                  onClick={() => setListsModal(true)}
                  aria-label="Ocultar ou mostrar listas"
                  title="Ocultar ou mostrar listas"
                >
                  <EyeOff />
                </button>
              )}
              <button className="btn" onClick={handleSyncClick} disabled={gt.syncing} title="Sincronizar com Google Tasks">
                <RotateCw className={gt.syncing ? 'spinning' : ''} />
                {gt.syncing ? 'Sincronizando…' : 'Sincronizar'}
              </button>
              <button className="icon-btn" onClick={() => gt.signOut()} aria-label="Desconectar Google Tasks" title={`Desconectar Google Tasks (${gt.user?.email || ''})`}>
                <LogOut />
              </button>
            </div>
          )}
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
          <Flag style={{ color: priority === 2 ? '#ff8a8a' : priority === 1 ? '#f7ae6b' : undefined }} />{['Normal', 'Alta', 'Urgente'][priority]}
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
              const syncedDone = doneTasks.filter((t) => t.googleId);
              const msg = gt.connected && syncedDone.length
                ? `Elas saem da lista e ${syncedDone.length} tarefa(s) também serão excluídas do Google Tasks.`
                : 'Elas saem da lista e das contagens.';
              if (await ask(`Apagar ${doneTasks.length} tarefa(s) concluída(s)?`, { text: msg, action: 'Apagar concluídas', danger: true })) {
                if (gt.connected && syncedDone.length) {
                  for (const dt of syncedDone) if (dt.googleId) await gt.pushDelete(dt.googleId);
                }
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
      {listsModal && (
        <Modal
          title="Ocultar listas"
          onClose={() => setListsModal(false)}
          footer={<button className="btn primary" onClick={() => setListsModal(false)}>Concluir</button>}
        >
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Oculte as listas que você não quer que apareçam no seletor de tarefas do Vértice.
          </p>
          <div className="gtasks-hide-list">
            {gt.lists.map((l) => {
              const hidden = hiddenListIds.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  className={`gtasks-hide-row${hidden ? ' hidden-row' : ''}`}
                  onClick={() => {
                    if (!hidden && visibleLists.length <= 1) {
                      notify('Mantenha pelo menos uma lista visível.');
                      return;
                    }
                    toggleHiddenGoogleTaskList(l.id);
                    if (!hidden && googleTaskListId === l.id) {
                      const nextVisible = visibleLists.find((x) => x.id !== l.id);
                      if (nextVisible) setGoogleTaskListId(nextVisible.id);
                    }
                  }}
                >
                  <span className="gtasks-hide-name">{l.title}</span>
                  <span className="gtasks-hide-badge">
                    {hidden ? <><EyeOff size={14} />Oculta</> : <><Eye size={14} />Visível</>}
                  </span>
                </button>
              );
            })}
          </div>
        </Modal>
      )}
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
  const gt = useGoogleTasks();
  const [draftTitle, setDraftTitle] = useState(t.title);
  useEffect(() => { setDraftTitle(t.title); }, [t.title]);

  const s = subjects.find((x) => x.id === t.subjectId);
  const today = todayKey();
  const late = !t.done && t.due && t.due < today;

  const toggleDone = async (v: boolean) => {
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
  };

  const commitTitle = async () => {
    const clean = draftTitle.trim();
    if (!clean || clean === t.title) {
      setDraftTitle(t.title);
      return;
    }
    if (gt.connected) {
      const ok = await ask(`Atualizar título para "${clean}" no Google Tasks?`, {
        text: 'O novo nome da tarefa será salvo no Vértice e no Google Tasks.',
        action: 'Atualizar tarefa',
      });
      if (!ok) {
        setDraftTitle(t.title);
        return;
      }
    }
    updateTask(t.id, { title: clean });
    if (gt.connected) {
      const updated = useStore.getState().data.tasks.find((x) => x.id === t.id);
      if (updated) await gt.pushUpdate(updated);
    }
  };

  const changeDue = async (newDue?: string) => {
    if (newDue === t.due) return;
    if (gt.connected) {
      const ok = await ask(`Alterar data de "${t.title}" no Google Tasks?`, {
        text: newDue ? `A data será alterada para ${relDay(newDue)} no Vértice e no Google Tasks.` : 'A data de vencimento será removida no Vértice e no Google Tasks.',
        action: 'Atualizar data',
      });
      if (!ok) return;
    }
    updateTask(t.id, { due: newDue });
    if (gt.connected) {
      const updated = useStore.getState().data.tasks.find((x) => x.id === t.id);
      if (updated) await gt.pushUpdate(updated);
    }
  };

  const handleDelete = async () => {
    if (gt.connected && t.googleId) {
      const ok = await ask(`Excluir "${t.title}" também do Google Tasks?`, {
        text: 'A tarefa será apagada do Vértice e da sua lista no Google Tasks.',
        action: 'Excluir tarefa',
        danger: true,
      });
      if (!ok) return;
      await gt.pushDelete(t.googleId);
    }
    removeTask(t.id);
  };

  return (
    <div className={`task${t.done ? ' done' : ''}`}>
      <Check on={t.done} onChange={toggleDone} ink={s?.ink} round label={t.title} />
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
        <input type="date" value={t.due || ''} onChange={(e) => changeDue(e.target.value || undefined)}
          style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} aria-label="Alterar data" onClick={(e) => (e.target as any).showPicker?.()} />
      </label>
      <button className="icon-btn sm del" onClick={handleDelete} aria-label="Excluir tarefa"><Trash2 /></button>
    </div>
  );
}

