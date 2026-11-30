import { useMemo, useState } from 'react';
import { BookOpenCheck, Bookmark, ExternalLink, FileText, FolderOpen, Globe, GripVertical, IndentDecrease, IndentIncrease, Link2, MoreHorizontal, NotebookText, Paperclip, Pencil, Plus, Search, Trash2, Upload, ArrowUp, ArrowDown, Palette, StickyNote } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { useWeb, normalizeUrl } from '../lib/web';
import type { Ink, PdfDoc, PdfExcerpt, Subject, Summary, Topic } from '../lib/types';
import { INKS, fmtMinutes, parseEdital, pct, subjectPctColor, subjectStats } from '../lib/util';
import { Check, Empty, Mark, Modal, inkVar, useMenu } from '../components/ui';
import { ask } from '../lib/confirm';

const fmtRange = (start: number, end?: number) => (end && end > start ? `p. ${start}–${end}` : `p. ${start}`);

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
            const p = Math.round(st.progress * 100);
            return (
              <button key={s.id} className="item" aria-current={s.id === subject?.id} onClick={() => selectSubject(s.id)}>
                <span className="name"><Mark ink={s.ink} progress={st.progress}>{s.name}</Mark></span>
                <span className="pc num" style={{ color: subjectPctColor(p) }}>{p}%</span>
                <span className="sub num">{st.done} de {st.total} tópicos{s.weight !== 1 ? `, peso ${s.weight}` : ''}</span>
              </button>
            );
          })}
          <div className="total">
            <div><span>Concluído</span><b className="num" style={{ color: subjectPctColor(pct(totals.done, totals.all)) }}>{pct(totals.done, totals.all)}%</b></div>
            <div><span>Ponderado pelos pesos</span><b className="num" style={{ color: subjectPctColor(Math.round(totals.weighted * 100)) }}>{Math.round(totals.weighted * 100)}%</b></div>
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
  const summaries = useStore((s) => s.data.summaries) || [];
  const { updateSubject, addTopics, updateTopic, removeTopic, moveTopic, moveSubject, removeSubject, openPdf, addPdfs, updatePdf, removePdfExcerpt, openSummary, startNewSummary, notify } = useStore.getState();
  const [filter, setFilter] = useState<'all' | 'open' | 'done'>('all');
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState('');
  const [notes, setNotes] = useState<Topic | null>(null);
  const [tecModal, setTecModal] = useState<Topic | null>(null);
  const [excerptModal, setExcerptModal] = useState<null | { topic: Topic; pdfId?: string; excerpt?: PdfExcerpt }>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number | null; after: boolean } | null>(null);
  const menu = useMenu();
  const st = subjectStats(subject);

  const openTec = (t: Topic, forceExternal = false) => {
    if (!t.tecUrl) return;
    const url = normalizeUrl(t.tecUrl);
    if (forceExternal) { bridge.external(url); return; }
    const w = useWeb.getState();
    const existing = w.tabs.find((tab) => !tab.closing && tab.current === url);
    if (existing) w.activate(existing.id);
    else w.open(url, { title: `Tec · ${t.title}` });
    useStore.getState().go('web');
  };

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

  const excerptsByTopic = useMemo(() => {
    const m = new Map<string, { pdf: PdfDoc; excerpt: PdfExcerpt }[]>();
    for (const p of pdfs) {
      for (const ex of p.excerpts || []) {
        if (ex.subjectId !== subject.id) continue;
        const list = m.get(ex.topicId) || [];
        list.push({ pdf: p, excerpt: ex });
        m.set(ex.topicId, list);
      }
    }
    return m;
  }, [pdfs, subject.id]);

  const summariesByTopic = useMemo(() => {
    const m = new Map<string, Summary[]>();
    for (const s of summaries) {
      if (s.subjectId !== subject.id) continue;
      for (const tid of s.topicIds) {
        const list = m.get(tid) || [];
        list.push(s);
        m.set(tid, list);
      }
    }
    return m;
  }, [summaries, subject.id]);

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

  const excerptMenu = (e: React.MouseEvent, p: PdfDoc, ex: PdfExcerpt, t: Topic) => {
    e.stopPropagation();
    menu.open(e, [
      { label: `Abrir trecho (${fmtRange(ex.startPage, ex.endPage)})`, icon: <FileText />, onClick: () => openPdf(p.id, ex.startPage) },
      { label: 'Editar trecho…', icon: <Pencil />, onClick: () => setExcerptModal({ topic: t, pdfId: p.id, excerpt: ex }) },
      'sep',
      { label: 'Desvincular trecho', icon: <Trash2 />, danger: true, onClick: () => { removePdfExcerpt(p.id, ex.id); notify('Trecho desvinculado.'); } },
    ]);
  };

  const tecMenu = (e: React.MouseEvent, t: Topic) => {
    e.stopPropagation();
    menu.open(e, [
      { label: 'Abrir no Navegador do Vértice', icon: <Globe />, onClick: () => openTec(t) },
      { label: 'Abrir no navegador padrão', icon: <ExternalLink />, onClick: () => openTec(t, true) },
      { label: 'Editar link do caderno…', icon: <Pencil />, onClick: () => setTecModal(t) },
      'sep',
      { label: 'Remover link do TecConcursos', icon: <Trash2 />, danger: true, onClick: () => { updateTopic(subject.id, t.id, { tecUrl: undefined }); notify('Link do TecConcursos removido.'); } },
    ]);
  };

  const openTopicSummary = (e: React.MouseEvent, t: Topic, list: Summary[]) => {
    e.stopPropagation();
    if (list.length === 1) {
      openSummary(list[0].id);
      return;
    }
    menu.open(e, [
      ...list.map((s) => ({
        label: s.title,
        icon: <NotebookText />,
        onClick: () => openSummary(s.id),
      })),
      'sep',
      { label: 'Adicionar resumo', icon: <Plus />, onClick: () => startNewSummary({ subjectId: subject.id, topicIds: [t.id] }) },
    ]);
  };

  const topicMenu = (e: React.MouseEvent, t: Topic) => {
    const topicSums = summariesByTopic.get(t.id) || [];
    return menu.open(e, [
      ...(topicSums.length > 0
        ? [
            ...(topicSums.length === 1
              ? [{ label: 'Ver resumo', icon: <NotebookText />, onClick: () => openSummary(topicSums[0].id) }]
              : topicSums.slice(0, 6).map((s) => ({
                  label: `Ver resumo: ${s.title}`,
                  icon: <NotebookText />,
                  onClick: () => openSummary(s.id),
                }))),
            { label: 'Adicionar resumo', icon: <Plus />, onClick: () => startNewSummary({ subjectId: subject.id, topicIds: [t.id] }) },
          ]
        : [{ label: 'Adicionar resumo', icon: <NotebookText />, onClick: () => startNewSummary({ subjectId: subject.id, topicIds: [t.id] }) }]),
      { label: t.notes ? 'Ver anotações' : 'Adicionar anotação', icon: <StickyNote />, onClick: () => setNotes(t) },
      ...(t.tecUrl ? [{ label: 'Abrir caderno do TecConcursos', icon: <Globe />, onClick: () => openTec(t) }] : []),
      { label: t.tecUrl ? 'Editar caderno do TecConcursos…' : 'Vincular caderno do TecConcursos…', icon: <Link2 />, onClick: () => setTecModal(t) },
      { label: 'Vincular trecho de PDF…', icon: <Bookmark />, onClick: () => setExcerptModal({ topic: t }) },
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
      { label: 'Renomear', icon: <Pencil />, onClick: () => setEditing(t.id) },
      { label: 'Avançar nível', icon: <IndentIncrease />, onClick: () => updateTopic(subject.id, t.id, { level: Math.min(2, t.level + 1) }) },
      { label: 'Recuar nível', icon: <IndentDecrease />, onClick: () => updateTopic(subject.id, t.id, { level: Math.max(0, t.level - 1) }) },
      'sep',
      { label: 'Excluir tópico', icon: <Trash2 />, danger: true, onClick: () => removeTopic(subject.id, t.id) },
    ]);
  };

  return (
    <section style={inkVar(subject.ink)} aria-label={subject.name}>
      <div className="subj-head">
        <div className="title-row">
          <h1><input className="inline-edit" value={subject.name} onChange={(e) => updateSubject(subject.id, { name: e.target.value })} aria-label="Nome da matéria" /></h1>
          <button className="icon-btn" onClick={subjectMenu} aria-label="Opções da matéria"><MoreHorizontal /></button>
        </div>
        <div className="subj-stats">
          <div><b className="num">{st.done}/{st.total}</b><span>tópicos estudados</span></div>
          <div><b className="num">{minutes ? fmtMinutes(minutes) : '–'}</b><span>de foco</span></div>
          <div><b className="num">{subject.weight}</b><span>peso</span></div>
        </div>
        {subjectPdfs.length > 0 && (
          <div className="edital-pdfs" aria-label="PDFs vinculados à matéria">
            {subjectPdfs.map((p) => {
              const exCount = (p.excerpts || []).filter((ex) => ex.subjectId === subject.id).length;
              return (
                <button
                  key={p.id}
                  className="edital-pdf-btn"
                  onClick={() => openPdf(p.id)}
                  title={`Abrir PDF: ${p.name}${exCount ? ` (${exCount} ${exCount === 1 ? 'trecho vinculado' : 'trechos vinculados'})` : ''}`}
                >
                  <FileText size={13} />
                  <span>{p.name}</span>
                  {exCount > 0 && <em className="pg num">{exCount}</em>}
                </button>
              );
            })}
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
          <span />
        </div>
        {visible.map(({ t, i }) => {
          const topicPdfs = pdfsByTopic.get(t.id) || [];
          const topicExcerpts = excerptsByTopic.get(t.id) || [];
          const topicSummaries = summariesByTopic.get(t.id) || [];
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
                {topicSummaries.length > 0 && (
                  <button
                    className="topic-sum-btn"
                    onClick={(e) => openTopicSummary(e, t, topicSummaries)}
                    title={
                      topicSummaries.length === 1
                        ? `Abrir resumo: ${topicSummaries[0].title}`
                        : `${topicSummaries.length} resumos ligados a este tópico`
                    }
                    aria-label={topicSummaries.length === 1 ? `Abrir resumo: ${topicSummaries[0].title}` : `Ver ${topicSummaries.length} resumos`}
                  >
                    <NotebookText size={12} />
                    {topicSummaries.length > 1 && <span className="num">{topicSummaries.length}</span>}
                  </button>
                )}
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
                {topicExcerpts.map(({ pdf: p, excerpt: ex }) => (
                  <button
                    key={ex.id}
                    className="topic-pdf-btn excerpt"
                    onClick={(e) => { e.stopPropagation(); openPdf(p.id, ex.startPage); }}
                    onContextMenu={(e) => excerptMenu(e, p, ex, t)}
                    title={`Abrir ${p.name} (${fmtRange(ex.startPage, ex.endPage)})${ex.label ? ` · ${ex.label}` : ''} — clique direito para editar`}
                  >
                    <Bookmark size={11} />
                    <span>{ex.label || p.name}</span>
                    <em className="pg num">{fmtRange(ex.startPage, ex.endPage)}</em>
                  </button>
                ))}
                {t.tecUrl && (
                  <button
                    className="topic-tec-btn"
                    onClick={(e) => { e.stopPropagation(); openTec(t); }}
                    onContextMenu={(e) => tecMenu(e, t)}
                    title={`Abrir caderno do TecConcursos (${t.tecUrl}) — clique direito para editar`}
                  >
                    <ExternalLink size={11} />
                    <span>TecConcursos</span>
                  </button>
                )}
              </div>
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
      {tecModal && <TecLinkModal subjectId={subject.id} topic={tecModal} onClose={() => setTecModal(null)} />}
      {excerptModal && (
        <TopicExcerptModal
          subject={subject}
          topic={excerptModal.topic}
          initialPdfId={excerptModal.pdfId}
          excerpt={excerptModal.excerpt}
          onClose={() => setExcerptModal(null)}
        />
      )}
      {menu.node}
    </section>
  );
}

function TecLinkModal({ subjectId, topic, onClose }: { subjectId: string; topic: Topic; onClose: () => void }) {
  const [url, setUrl] = useState(topic.tecUrl || '');
  const clean = url.trim();
  const parsed = (() => {
    if (!clean) return null;
    if (/\s/.test(clean)) return null;
    const candidate = /^[a-z][a-z0-9+.-]*:/i.test(clean) ? clean : `https://${clean}`;
    try {
      const u = new URL(candidate);
      if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname.includes('.')) return null;
      return u.href;
    } catch {
      return null;
    }
  })();
  const valid = !clean || Boolean(parsed);

  const save = () => {
    if (!valid) return;
    const finalUrl = parsed || undefined;
    useStore.getState().updateTopic(subjectId, topic.id, { tecUrl: finalUrl });
    useStore.getState().notify(finalUrl ? 'Caderno do TecConcursos vinculado ao assunto.' : 'Link do TecConcursos removido.');
    onClose();
  };

  return (
    <Modal
      title="Caderno do TecConcursos"
      onClose={onClose}
      footer={
        <>
          {topic.tecUrl && (
            <button
              className="btn ghost left"
              onClick={() => {
                useStore.getState().updateTopic(subjectId, topic.id, { tecUrl: undefined });
                useStore.getState().notify('Link do TecConcursos removido.');
                onClose();
              }}
            >
              Remover link
            </button>
          )}
          <button className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={!valid || !clean} onClick={save}>Salvar link</button>
        </>
      }
    >
      <div>
        <span className="label">Assunto</span>
        <div style={{ fontSize: 13.5, color: 'var(--text)' }}>{topic.title}</div>
      </div>
      <div>
        <label className="label" htmlFor="tec-url">Link do caderno</label>
        <input
          id="tec-url"
          className="field"
          autoFocus
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && valid && clean && save()}
          placeholder="https://www.tecconcursos.com.br/questoes/cadernos/..."
        />
        <p className="hint">Um botão “TecConcursos” aparecerá ao lado deste assunto para abrir o caderno direto no navegador do Vértice.</p>
      </div>
    </Modal>
  );
}

function TopicExcerptModal({
  subject,
  topic,
  initialPdfId,
  excerpt,
  onClose,
}: {
  subject: Subject;
  topic: Topic;
  initialPdfId?: string;
  excerpt?: PdfExcerpt;
  onClose: () => void;
}) {
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const { addPdfs, addPdfExcerpt, updatePdfExcerpt, removePdfExcerpt, notify } = useStore.getState();

  const sortedPdfs = useMemo(() => {
    return [...pdfs].sort((a, b) => {
      const aMatch = a.subjectId === subject.id ? 0 : 1;
      const bMatch = b.subjectId === subject.id ? 0 : 1;
      return aMatch - bMatch || (b.openedAt || b.addedAt) - (a.openedAt || a.addedAt);
    });
  }, [pdfs, subject.id]);

  const [pdfId, setPdfId] = useState(initialPdfId || sortedPdfs[0]?.id || '');
  const [startStr, setStartStr] = useState(String(excerpt?.startPage ?? 1));
  const [endStr, setEndStr] = useState(excerpt?.endPage ? String(excerpt.endPage) : '');
  const [label, setLabel] = useState(excerpt?.label || '');

  const selectedPdf = pdfs.find((p) => p.id === pdfId);

  const pickNewPdf = async () => {
    const list = await bridge.pdfPick();
    if (!list.length) return;
    const ids = addPdfs([list[0]]);
    if (ids[0]) setPdfId(ids[0]);
  };

  const save = () => {
    if (!pdfId) return;
    const maxP = selectedPdf?.pages || 99999;
    const startPage = Math.max(1, Math.min(maxP, Number(startStr) || 1));
    const endPage = endStr.trim() ? Math.max(startPage, Math.min(maxP, Number(endStr) || startPage)) : undefined;
    if (excerpt && initialPdfId) {
      if (initialPdfId !== pdfId) {
        removePdfExcerpt(initialPdfId, excerpt.id);
        addPdfExcerpt(pdfId, { subjectId: subject.id, topicId: topic.id, startPage, endPage, label: label.trim() || undefined });
      } else {
        updatePdfExcerpt(pdfId, excerpt.id, { startPage, endPage, label: label.trim() || undefined });
      }
      notify('Trecho atualizado.');
    } else {
      addPdfExcerpt(pdfId, { subjectId: subject.id, topicId: topic.id, startPage, endPage, label: label.trim() || undefined });
      notify(`Trecho (${fmtRange(startPage, endPage)}) vinculado a este assunto.`);
    }
    onClose();
  };

  return (
    <Modal
      title={excerpt ? 'Editar trecho de PDF' : 'Vincular trecho de PDF'}
      onClose={onClose}
      footer={
        <>
          {excerpt && initialPdfId && (
            <button
              className="btn ghost left"
              onClick={() => { removePdfExcerpt(initialPdfId, excerpt.id); notify('Trecho removido.'); onClose(); }}
            >
              Desvincular
            </button>
          )}
          <button className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={!pdfId || !startStr.trim()} onClick={save}>
            {excerpt ? 'Salvar trecho' : 'Vincular trecho'}
          </button>
        </>
      }
    >
      <div>
        <span className="label">Assunto</span>
        <div style={{ fontSize: 13.5, color: 'var(--text)' }}>{topic.title}</div>
      </div>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <label className="label" htmlFor="te-pdf" style={{ margin: 0 }}>PDF</label>
          <button type="button" className="ex-now" onClick={pickNewPdf}>Escolher outro arquivo…</button>
        </div>
        <select id="te-pdf" className="field" value={pdfId} onChange={(e) => setPdfId(e.target.value)}>
          {sortedPdfs.length === 0 && <option value="">Nenhum PDF aberto ainda</option>}
          {sortedPdfs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}{p.pages ? ` (${p.pages} pág.)` : ''}
            </option>
          ))}
        </select>
      </div>
      <div className="excerpts-pages-row">
        <div>
          <label className="label" htmlFor="te-start">Página inicial</label>
          <input
            id="te-start"
            className="field num"
            inputMode="numeric"
            autoFocus
            value={startStr}
            onChange={(e) => setStartStr(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            placeholder="Ex.: 15"
          />
        </div>
        <div>
          <label className="label" htmlFor="te-end">Página final (opcional)</label>
          <input
            id="te-end"
            className="field num"
            inputMode="numeric"
            value={endStr}
            onChange={(e) => setEndStr(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            placeholder="Ex.: 42"
          />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="te-lbl">Rótulo (opcional)</label>
        <input
          id="te-lbl"
          className="field"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
          placeholder="Ex.: Teoria, Lei seca, Questões"
        />
        <p className="hint">Ao clicar no trecho neste assunto, o PDF abrirá direto na página inicial.</p>
      </div>
    </Modal>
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
