import { useMemo, useRef, useState } from 'react';
import { BookOpenCheck, FileText, FolderOpen, GripVertical, IndentDecrease, IndentIncrease, MoreHorizontal, Paperclip, Plus, Search, Trash2, Upload, ArrowUp, ArrowDown, Palette, StickyNote } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import type { Ink, Subject, Topic } from '../lib/types';
import { INKS, fmtMinutes, parseEdital, pct, subjectStats } from '../lib/util';
import { Check, Empty, Mark, Modal, inkVar, useMenu } from '../components/ui';
import { ask } from '../lib/confirm';

export default function Edital() {
  const subjects = useStore((s) => s.data.subjects);
  const sessions = useStore((s) => s.data.sessions);
  const pdfs = useStore((s) => s.data.pdfs);
  const editalPdfId = useStore((s) => s.data.editalPdfId);
  const selectedId = useStore((s) => s.subjectId);
  const { selectSubject, addPdfs, openPdf, setEditalPdf, notify } = useStore.getState();
  const [modal, setModal] = useState<null | 'new' | 'import' | { edit: Subject }>(null);
  const docMenu = useMenu();

  const subject = subjects.find((s) => s.id === selectedId) ?? subjects[0];
  const editalPdf = (pdfs || []).find((p) => p.id === editalPdfId) ?? null;

  const pickEditalPdf = async () => {
    const list = await bridge.pdfPick();
    if (!list.length) return;
    const ids = addPdfs([list[0]]);
    if (ids[0]) {
      setEditalPdf(ids[0]);
      notify(`Edital anexado: ${list[0].name}.`);
    }
  };

  const openEditalDocMenu = (e: React.MouseEvent) => {
    if (!editalPdf) return;
    docMenu.open(e, [
      { label: 'Abrir edital no leitor', icon: <FileText />, onClick: () => openPdf(editalPdf.id) },
      ...(bridge.native ? [{ label: 'Mostrar na pasta', icon: <FolderOpen />, onClick: () => bridge.pdfReveal(editalPdf.path) }] : []),
      { label: 'Trocar PDF do edital', icon: <Paperclip />, onClick: pickEditalPdf },
      'sep',
      { label: 'Desanexar edital', icon: <Trash2 />, danger: true, onClick: () => { setEditalPdf(undefined); notify('Edital desanexado.'); } },
    ]);
  };

  const editalDocControl = editalPdf ? (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
      <button className="btn" onClick={() => openPdf(editalPdf.id)} onContextMenu={openEditalDocMenu} title={`Abrir ${editalPdf.name}`}>
        <FileText />
        <span style={{ maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{editalPdf.name}</span>
      </button>
      <button className="icon-btn" onClick={openEditalDocMenu} aria-label="Opções do edital anexado" title="Opções do edital anexado">
        <MoreHorizontal />
      </button>
    </div>
  ) : (
    <button className="btn" onClick={pickEditalPdf} title="Anexar o PDF do último edital para abrir rapidamente aqui">
      <Paperclip />Anexar PDF do edital
    </button>
  );

  const totals = useMemo(() => {
    let wDone = 0, wAll = 0, done = 0, all = 0;
    for (const s of subjects) {
      const st = subjectStats(s);
      wDone += st.progress * s.weight; wAll += s.weight; done += st.done; all += st.total;
    }
    return { weighted: wAll ? wDone / wAll : 0, done, all };
  }, [subjects]);

  if (!subjects.length) {
    return (
      <div className="page">
        <div className="page-head">
          <div><h1>Matérias</h1><p>Suas matérias e tópicos do edital verticalizado.</p></div>
          <div className="actions">{editalDocControl}</div>
        </div>
        <Empty icon={<BookOpenCheck size={20} />} title="Monte suas matérias" text="Crie as matérias uma a uma ou cole o conteúdo programático inteiro e o Vértice separa matérias e tópicos.">
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => setModal('import')}><Upload />Colar edital</button>
            <button className="btn" onClick={() => setModal('new')}><Plus />Nova matéria</button>
            {!editalPdf && <button className="btn" onClick={pickEditalPdf}><Paperclip />Anexar PDF do edital</button>}
          </div>
        </Empty>
        {modal === 'new' && <SubjectModal onClose={() => setModal(null)} />}
        {modal === 'import' && <ImportModal onClose={() => setModal(null)} />}
        {docMenu.node}
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Matérias</h1><p>{subjects.length} matérias, {totals.all} tópicos.</p></div>
        <div className="actions">
          {editalDocControl}
          <button className="btn" onClick={() => setModal('import')}><Upload />Colar edital</button>
          <button className="btn primary" onClick={() => setModal('new')}><Plus />Nova matéria</button>
        </div>
      </div>

      <div className="edital">
        <nav className="subjects" aria-label="Matérias">
          {subjects.map((s) => {
            const st = subjectStats(s);
            return (
              <button key={s.id} className="item" aria-current={s.id === subject?.id} onClick={() => selectSubject(s.id)}>
                <span className="name"><Mark ink={s.ink} progress={st.progress}>{s.name}</Mark></span>
                <span className="pc num">{Math.round(st.progress * 100)}%</span>
                <span className="sub num">{st.done} de {st.total} tópicos{s.weight !== 1 ? `, peso ${s.weight}` : ''}</span>
              </button>
            );
          })}
          <div className="total">
            <div><span>Concluído</span><b className="num">{pct(totals.done, totals.all)}%</b></div>
            <div><span>Ponderado pelos pesos</span><b className="num">{Math.round(totals.weighted * 100)}%</b></div>
          </div>
        </nav>

        {subject && <SubjectPanel key={subject.id} subject={subject} minutes={sessions.filter((x) => x.subjectId === subject.id).reduce((a, b) => a + b.minutes, 0)} onEdit={() => setModal({ edit: subject })} />}
      </div>

      {modal === 'new' && <SubjectModal onClose={() => setModal(null)} />}
      {modal === 'import' && <ImportModal onClose={() => setModal(null)} defaultSubject={subject?.id} />}
      {modal && typeof modal === 'object' && <SubjectModal subject={modal.edit} onClose={() => setModal(null)} />}
      {docMenu.node}
    </div>
  );
}

function SubjectPanel({ subject, minutes, onEdit }: { subject: Subject; minutes: number; onEdit: () => void }) {
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const { updateSubject, addTopics, updateTopic, removeTopic, moveTopic, moveSubject, removeSubject, openPdf, addPdfs, updatePdf, notify } = useStore.getState();
  const [filter, setFilter] = useState<'all' | 'open' | 'done'>('all');
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState('');
  const [notes, setNotes] = useState<Topic | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number | null; after: boolean } | null>(null);
  const menu = useMenu();
  const st = subjectStats(subject);

  const subjectPdfs = useMemo(
    () => pdfs.filter((p) => p.subjectId === subject.id && !p.topicId),
    [pdfs, subject.id]
  );
  const pdfsByTopic = useMemo(() => {
    const m = new Map<string, typeof pdfs>();
    for (const p of pdfs) {
      if (p.subjectId === subject.id && p.topicId) {
        const list = m.get(p.topicId) || [];
        list.push(p);
        m.set(p.topicId, list);
      }
    }
    return m;
  }, [pdfs, subject.id]);

  const pickPdfFor = async (topicId?: string) => {
    const list = await bridge.pdfPick();
    if (!list.length) return;
    const ids = addPdfs(list);
    for (const id of ids) updatePdf(id, { subjectId: subject.id, topicId });
    notify(topicId ? 'PDF vinculado ao tópico.' : `PDF vinculado a ${subject.name}.`);
  };

  const visible = subject.topics
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => (filter === 'all' ? true : filter === 'done' ? t.done : !t.done))
    .filter(({ t }) => !q || t.title.toLowerCase().includes(q.toLowerCase()));

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    const parsed = parseEdital(text).flatMap((b) => b.topics);
    addTopics(subject.id, parsed.length ? parsed : [{ title: text, level: 0 }]);
    setDraft('');
  };

  const subjectMenu = (e: React.MouseEvent) => menu.open(e, [
    { label: 'Vincular novo PDF à matéria…', icon: <Paperclip />, onClick: () => pickPdfFor(undefined) },
    ...(pdfs.length ? [
      'sep' as const,
      ...pdfs.slice(0, 12).map((p) => ({
        label: p.subjectId === subject.id && !p.topicId ? `✓ ${p.name}` : `Vincular: ${p.name}`,
        icon: <FileText />,
        onClick: () => updatePdf(p.id, {
          subjectId: p.subjectId === subject.id && !p.topicId ? undefined : subject.id,
          topicId: undefined,
        }),
      })),
    ] : []),
    'sep',
    { label: 'Cor e peso', icon: <Palette />, onClick: onEdit },
    { label: 'Mover para cima', icon: <ArrowUp />, onClick: () => moveSubject(subject.id, -1) },
    { label: 'Mover para baixo', icon: <ArrowDown />, onClick: () => moveSubject(subject.id, 1) },
    'sep',
    { label: 'Excluir matéria', icon: <Trash2 />, danger: true, onClick: async () => { if (await ask(`Excluir ${subject.name}?`, { text: `A matéria e os ${subject.topics.length} tópicos dela serão apagados. O tempo de foco registrado continua no histórico.`, action: 'Excluir matéria', danger: true })) removeSubject(subject.id); } },
  ]);

  const topicMenu = (e: React.MouseEvent, t: Topic) => menu.open(e, [
    { label: t.notes ? 'Ver anotações' : 'Adicionar anotação', icon: <StickyNote />, onClick: () => setNotes(t) },
    { label: 'Vincular novo PDF a este tópico…', icon: <Paperclip />, onClick: () => pickPdfFor(t.id) },
    ...(pdfs.length ? [
      ...pdfs.slice(0, 10).map((p) => ({
        label: p.topicId === t.id ? `✓ PDF: ${p.name}` : `Vincular PDF: ${p.name}`,
        icon: <FileText />,
        onClick: () => updatePdf(p.id, {
          subjectId: p.topicId === t.id ? p.subjectId : subject.id,
          topicId: p.topicId === t.id ? undefined : t.id,
        }),
      })),
    ] : []),
    'sep',
    { label: 'Renomear', icon: <FileText />, onClick: () => setEditing(t.id) },
    { label: 'Avançar nível', icon: <IndentIncrease />, onClick: () => updateTopic(subject.id, t.id, { level: Math.min(2, t.level + 1) }) },
    { label: 'Recuar nível', icon: <IndentDecrease />, onClick: () => updateTopic(subject.id, t.id, { level: Math.max(0, t.level - 1) }) },
    'sep',
    { label: 'Excluir tópico', icon: <Trash2 />, danger: true, onClick: () => removeTopic(subject.id, t.id) },
  ]);

  return (
    <section style={inkVar(subject.ink)} aria-label={subject.name}>
      <div className="subj-head">
        <div className="title-row">
          <h1><input className="inline-edit" value={subject.name} onChange={(e) => updateSubject(subject.id, { name: e.target.value })} aria-label="Nome da matéria" /></h1>
          <button className="icon-btn" onClick={subjectMenu} aria-label="Opções da matéria"><MoreHorizontal /></button>
        </div>
        <div className="subj-stats">
          <div><b className="num">{st.done}/{st.total}</b><span>tópicos estudados</span></div>
          <div><b className="num">{st.qT ? `${pct(st.qR, st.qT)}%` : '–'}</b><span>{st.qT ? `de ${st.qT} questões` : 'questões'}</span></div>
          <div><b className="num">{minutes ? fmtMinutes(minutes) : '–'}</b><span>de foco</span></div>
          <div><b className="num">{subject.weight}</b><span>peso</span></div>
        </div>
        {subjectPdfs.length > 0 && (
          <div className="edital-pdfs" aria-label="PDFs vinculados à matéria">
            {subjectPdfs.map((p) => (
              <button
                key={p.id}
                className="edital-pdf-btn"
                onClick={() => openPdf(p.id)}
                title={`Abrir PDF: ${p.name}`}
              >
                <FileText size={13} />
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="progress-line"><i style={{ width: `${st.progress * 100}%` }} /></div>
      </div>

      <div className="toolbar">
        <div className="search"><Search /><input className="field" placeholder="Buscar tópico" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="seg" role="group" aria-label="Filtro">
          <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Todos<span className="count">{st.total}</span></button>
          <button aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>Pendentes<span className="count">{st.total - st.done}</span></button>
          <button aria-pressed={filter === 'done'} onClick={() => setFilter('done')}>Estudados<span className="count">{st.done}</span></button>
        </div>
      </div>

      <div className="topics" role="table" aria-label="Tópicos">
        <div className="topics-head" role="row">
          <span />
          <span>Tópico</span>
          <span className="r">Acertos / questões</span>
          <span className="r">%</span>
          <span />
        </div>
        {visible.map(({ t, i }) => {
          const acc = t.qTotal ? t.qRight / t.qTotal : null;
          const topicPdfs = pdfsByTopic.get(t.id) || [];
          const cls = ['topic', `l${t.level}`, t.done ? 'done' : '', drag?.from === i ? 'dragging' : '', drag?.over === i && drag.from !== i ? (drag.after ? 'drop-after' : 'drop-before') : ''].join(' ');
          return (
            <div
              key={t.id} className={cls} role="row"
              draggable={!q && filter === 'all' && editing !== t.id}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); setDrag({ from: i, over: null, after: false }); }}
              onDragOver={(e) => { if (!drag) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setDrag({ ...drag, over: i, after: e.clientY > r.top + r.height / 2 }); }}
              onDrop={(e) => { e.preventDefault(); if (drag && drag.over !== null) { let to = drag.over + (drag.after ? 1 : 0); if (drag.from < to) to--; if (to !== drag.from) moveTopic(subject.id, drag.from, to); } setDrag(null); }}
              onDragEnd={() => setDrag(null)}
              onContextMenu={(e) => topicMenu(e, t)}
            >
              <GripVertical size={14} className="grip" />
              <Check on={t.done} onChange={(v) => updateTopic(subject.id, t.id, { done: v })} ink={subject.ink} label={t.title} />
              <div className="ttl" onDoubleClick={() => setEditing(t.id)}>
                {editing === t.id ? (
                  <input
                    className="inline-edit" autoFocus defaultValue={t.title}
                    onBlur={(e) => { updateTopic(subject.id, t.id, { title: e.target.value.trim() || t.title }); setEditing(null); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(null); }}
                  />
                ) : (
                  <Mark ink={subject.ink} soft progress={t.done ? 1 : 0}>{t.title}</Mark>
                )}
                {t.notes && <button className="note-dot" title="Tem anotação" onClick={() => setNotes(t)} aria-label="Ver anotação" />}
                {topicPdfs.map((p) => (
                  <button
                    key={p.id}
                    className="topic-pdf-btn"
                    onClick={(e) => { e.stopPropagation(); openPdf(p.id); }}
                    title={`Abrir PDF: ${p.name}`}
                  >
                    <FileText size={12} />
                    <span>{p.name}</span>
                  </button>
                ))}
              </div>
              <div className="qs">
                <NumberCell value={t.qRight} label="Acertos" onChange={(v) => updateTopic(subject.id, t.id, { qRight: v })} />
                <span>/</span>
                <NumberCell value={t.qTotal} label="Questões" onChange={(v) => updateTopic(subject.id, t.id, { qTotal: Math.max(v, t.qRight) })} />
              </div>
              <span className={`acc num ${acc === null ? 'faint' : acc >= 0.8 ? 'good' : acc >= 0.6 ? 'mid' : 'bad'}`}>{acc === null ? '–' : `${Math.round(acc * 100)}`}</span>
              <button className="icon-btn sm" onClick={(e) => topicMenu(e, t)} aria-label="Opções do tópico"><MoreHorizontal /></button>
            </div>
          );
        })}
        <div className="add-topic">
          <Plus />
          <input
            placeholder="Adicionar tópico (cole várias linhas para adicionar de uma vez)"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            onPaste={(e) => {
              const text = e.clipboardData.getData('text');
              if (text.includes('\n')) { e.preventDefault(); const p = parseEdital(text).flatMap((b) => b.topics); addTopics(subject.id, p); }
            }}
          />
        </div>
        {visible.length === 0 && subject.topics.length > 0 && <p className="faint" style={{ padding: '18px 6px' }}>Nenhum tópico encontrado com esse filtro.</p>}
      </div>

      {notes && <NotesModal subjectId={subject.id} topic={notes} onClose={() => setNotes(null)} />}
      {menu.node}
    </section>
  );
}

function NumberCell({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <input
      ref={ref} aria-label={label} inputMode="numeric" defaultValue={value || ''} key={value} placeholder="0"
      onFocus={(e) => e.target.select()}
      onBlur={(e) => { const n = Math.max(0, parseInt(e.target.value.replace(/\D/g, '') || '0', 10)); if (n !== value) onChange(n); else e.target.value = value ? String(value) : ''; }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(0, value + (e.key === 'ArrowUp' ? 1 : -1))); }
      }}
    />
  );
}

function NotesModal({ subjectId, topic, onClose }: { subjectId: string; topic: Topic; onClose: () => void }) {
  const [text, setText] = useState(topic.notes);
  const save = () => { useStore.getState().updateTopic(subjectId, topic.id, { notes: text }); onClose(); };
  return (
    <Modal title={topic.title} onClose={save} footer={<><button className="btn ghost" onClick={onClose}>Descartar</button><button className="btn primary" onClick={save}>Salvar anotação</button></>}>
      <textarea className="field" rows={9} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Artigos, pegadinhas da banca, links de aulas, o que revisar…" />
    </Modal>
  );
}

function SubjectModal({ subject, onClose }: { subject?: Subject; onClose: () => void }) {
  const subjectsAll = useStore((s) => s.data.subjects);
  const used = subjectsAll.map((x) => x.ink);
  const [name, setName] = useState(subject?.name ?? '');
  const [ink, setInk] = useState<Ink>(subject?.ink ?? (INKS.find((i) => !used.includes(i.id))?.id || 'amarelo'));
  const [weight, setWeight] = useState(subject?.weight ?? 1);
  const save = () => {
    if (!name.trim()) return;
    const s = useStore.getState();
    if (subject) s.updateSubject(subject.id, { name: name.trim(), ink, weight });
    else { const id = s.addSubject(name.trim()); s.updateSubject(id, { ink, weight }); }
    onClose();
  };
  return (
    <Modal title={subject ? 'Editar matéria' : 'Nova matéria'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save} disabled={!name.trim()}>{subject ? 'Salvar' : 'Criar matéria'}</button></>}>
      <div>
        <label className="label" htmlFor="sn">Nome</label>
        <input id="sn" className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder="Ex.: Direito Constitucional" />
      </div>
      <div>
        <span className="label">Cor do marca-texto</span>
        <div className="swatches">
          {INKS.map((i) => <button key={i.id} className="swatch" style={{ '--ink': i.hex } as any} aria-pressed={ink === i.id} aria-label={i.name} title={i.name} onClick={() => setInk(i.id)} />)}
        </div>
        <div style={{ marginTop: 14, fontSize: 15 }}><Mark ink={ink} progress={0.6}>{name || 'Prévia da matéria'}</Mark></div>
      </div>
      <div>
        <label className="label">Peso no edital</label>
        <div className="stepper">
          <button onClick={() => setWeight(Math.max(1, weight - 1))} aria-label="Diminuir peso">−</button>
          <span className="num">{weight}</span>
          <button onClick={() => setWeight(Math.min(10, weight + 1))} aria-label="Aumentar peso">+</button>
        </div>
        <p className="hint">Matérias com peso maior contam mais no progresso ponderado.</p>
      </div>
    </Modal>
  );
}

function ImportModal({ onClose, defaultSubject }: { onClose: () => void; defaultSubject?: string }) {
  const subjects = useStore((s) => s.data.subjects);
  const [text, setText] = useState('');
  const [target, setTarget] = useState(defaultSubject ?? '');
  const blocks = useMemo(() => parseEdital(text), [text]);
  const hasHeaders = blocks.some((b) => b.subject);
  const needsTarget = blocks.some((b) => !b.subject && b.topics.length);
  const count = blocks.reduce((a, b) => a + b.topics.length, 0);
  const run = () => {
    const s = useStore.getState();
    let fb = target;
    if (needsTarget && !fb) fb = s.addSubject('Nova matéria');
    const n = s.importEdital(blocks, fb);
    s.notify(`${n} tópicos importados.`);
    onClose();
  };
  return (
    <Modal wide title="Colar edital" onClose={onClose}
      footer={<><span className="left faint" style={{ fontSize: 12.5 }}>{count ? `${count} ${count === 1 ? 'tópico' : 'tópicos'}${hasHeaders ? ` em ${blocks.filter((b) => b.subject).length} ${blocks.filter((b) => b.subject).length === 1 ? 'matéria' : 'matérias'}` : ''}` : ''}</span><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!count} onClick={run}>Importar tópicos</button></>}>
      <div>
        <textarea className="field" rows={10} autoFocus value={text} onChange={(e) => setText(e.target.value)} style={{ fontSize: 13 }}
          placeholder={'# Língua Portuguesa\n1 Compreensão e interpretação de textos.\n2 Ortografia oficial.\n2.1 Acentuação gráfica.\n\n# Direito Constitucional\n1 Princípios fundamentais.'} />
        <p className="hint">Comece uma linha com # para criar uma matéria. A numeração (1, 1.1, 1.1.1) vira o nível do tópico. Itens corridos numa mesma linha, como “1 Texto. 2 Ortografia.”, são separados.</p>
      </div>
      {needsTarget && (
        <div>
          <label className="label" htmlFor="tg">Tópicos sem matéria vão para</label>
          <select id="tg" className="field" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Criar “Nova matéria”</option>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      )}
      {count > 0 && (
        <div className="import-preview" aria-label="Prévia">
          {blocks.map((b, i) => (
            <div key={i}>
              {b.subject && <div className="s">{b.subject}</div>}
              {b.topics.slice(0, 40).map((t, j) => <div key={j} className="t" style={{ paddingLeft: t.level * 16 }}>{t.title}</div>)}
              {b.topics.length > 40 && <div className="t faint">e mais {b.topics.length - 40}</div>}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
