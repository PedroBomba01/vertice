import { Suspense, lazy, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpenCheck,
  ChevronRight,
  FileText,
  FolderOpen,
  GripVertical,
  IndentDecrease,
  IndentIncrease,
  ListChecks,
  MoreHorizontal,
  NotebookText,
  Palette,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import type { Ink, Subject, Topic } from '../lib/types';
import { INKS, fmtMinutes, inkHex, parseEdital, pct, subjectStats } from '../lib/util';
import { Check, Empty, Mark, Modal, Select, inkVar, useMenu } from '../components/ui';
import { ask } from '../lib/confirm';
import { aggregateQuestionStats, questionAccuracyColor } from '../lib/questionReview';
import { useIsMobile } from '../lib/useIsMobile';

const TopicClassroom = lazy(() => import('./TopicClassroom'));

export default function Edital() {
  const subjects = useStore((s) => s.data.subjects);
  const sessions = useStore((s) => s.data.sessions);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const editalPdfId = useStore((s) => s.data.editalPdfId);
  const selectedId = useStore((s) => s.subjectId);
  const topicId = useStore((s) => s.topicId);
  const mobileSubjectOpen = useStore((s) => s.mobileSubjectOpen);
  const {
    selectSubject,
    setMobileSubjectOpen,
    addPdfs,
    openPdf,
    setEditalPdf,
    notify,
  } = useStore.getState();

  const isMobile = useIsMobile();
  const [modal, setModal] = useState<null | 'new' | 'import' | { edit: Subject }>(null);
  const importMenu = useMenu();

  const subject = subjects.find((s) => s.id === selectedId) ?? subjects[0];
  const activeTopic = subject && topicId ? subject.topics.find((t) => t.id === topicId) ?? null : null;
  const editalPdf = pdfs.find((p) => p.id === editalPdfId) ?? null;

  const pickEditalPdf = async () => {
    const list = await bridge.pdfPick();
    if (!list.length) return;
    const ids = addPdfs([list[0]]);
    if (ids[0]) {
      setEditalPdf(ids[0]);
      notify(`Edital anexado: ${list[0].name}.`);
    }
  };

  const openImportMenu = (e: React.MouseEvent) => {
    importMenu.open(e, [
      { label: 'Colar texto do edital', icon: <Upload />, onClick: () => setModal('import') },
      { label: editalPdf ? 'Trocar PDF do edital' : 'Anexar PDF do edital', icon: <Paperclip />, onClick: pickEditalPdf },
      ...(editalPdf ? [
        'sep' as const,
        { label: `Abrir PDF: ${editalPdf.name}`, icon: <FileText />, onClick: () => openPdf(editalPdf.id) },
        ...(bridge.native ? [{ label: 'Mostrar na pasta', icon: <FolderOpen />, onClick: () => bridge.pdfReveal(editalPdf.path) }] : []),
        { label: 'Desanexar edital', icon: <Trash2 />, danger: true, onClick: () => { setEditalPdf(undefined); notify('Edital desanexado.'); } },
      ] : []),
    ]);
  };

  const totals = useMemo(() => {
    let wDone = 0;
    let wAll = 0;
    let done = 0;
    let all = 0;
    for (const s of subjects) {
      const st = subjectStats(s);
      wDone += st.progress * s.weight;
      wAll += s.weight;
      done += st.done;
      all += st.total;
    }
    return { weighted: wAll ? wDone / wAll : 0, done, all };
  }, [subjects]);

  const totalPct = pct(totals.done, totals.all);
  const subtitle = subjects.length === 0
    ? 'Organize suas matérias, PDFs, resumos, flashcards e questões por assunto.'
    : [
        `${subjects.length} ${subjects.length === 1 ? 'matéria' : 'matérias'}`,
        `${totals.all} ${totals.all === 1 ? 'assunto' : 'assuntos'}`,
        `${totalPct}% do edital`,
      ].join(' · ');

  const openMobileAddMenu = (e: React.MouseEvent) => {
    importMenu.open(e, [
      { label: 'Nova matéria', icon: <Plus />, onClick: () => setModal('new') },
      { label: 'Importar texto do edital', icon: <Upload />, onClick: () => setModal('import') },
    ]);
  };

  if (isMobile) {
    // Nível 3: Assunto em tela inteira
    if (subject && activeTopic) {
      return (
        <div className="page edital-page m-edital-topic-page">
          <Suspense fallback={null}>
            <TopicClassroom key={`${subject.id}:${activeTopic.id}`} subject={subject} topic={activeTopic} />
          </Suspense>
        </div>
      );
    }

    // Nível 2: Lista de assuntos da matéria (C3)
    if (subject && mobileSubjectOpen) {
      return (
        <div className="page edital-page m-edital-subj-page">
          <SubjectPanel
            key={subject.id}
            subject={subject}
            minutes={sessions.filter((x) => x.subjectId === subject.id).reduce((a, b) => a + b.minutes, 0)}
            onEdit={() => setModal({ edit: subject })}
            isMobile
            onBack={() => setMobileSubjectOpen(false)}
          />
          {modal && typeof modal === 'object' && <SubjectModal subject={modal.edit} onClose={() => setModal(null)} />}
        </div>
      );
    }

    // Nível 1: Lista de matérias (C2)
    return (
      <div className="page edital-page m-edital-list-page">
        <div className="m-top-head">
          <div>
            <h1>Matérias</h1>
            <p className="m-head-sub">
              {subjects.length === 0
                ? 'Organize seu edital por matéria e assunto.'
                : `${totals.all} ${totals.all === 1 ? 'assunto' : 'assuntos'} · ${totalPct}% do edital`}
            </p>
          </div>
          <button
            type="button"
            className="m-icon-box"
            onClick={openMobileAddMenu}
            aria-label="Adicionar ou importar matéria"
            title="Adicionar ou importar matéria"
          >
            <Plus size={19} />
          </button>
        </div>

        {!subjects.length ? (
          <Empty
            icon={<BookOpenCheck size={20} />}
            title="Monte suas matérias"
            text="Crie as matérias uma a uma ou importe o conteúdo programático inteiro."
          >
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={() => setModal('import')}><Upload />Importar edital</button>
              <button type="button" className="btn primary" onClick={() => setModal('new')}><Plus />Nova matéria</button>
            </div>
          </Empty>
        ) : (
          <div className="m-subj-list">
            {subjects.map((s) => {
              const st = subjectStats(s);
              const p = Math.round(st.progress * 100);
              return (
                <button
                  key={s.id}
                  type="button"
                  className="m-subj-card"
                  style={inkVar(s.ink)}
                  onClick={() => {
                    selectSubject(s.id);
                    setMobileSubjectOpen(true);
                  }}
                >
                  <span className="m-subj-card-top">
                    <i className="dot" style={inkVar(s.ink)} />
                    <span className="m-subj-name">{s.name}</span>
                    <span className="m-subj-pct num">{p}%</span>
                    <ChevronRight size={16} className="m-subj-chev" />
                  </span>
                  <span className="subj-item-bar">
                    <i style={{ width: `${p}%`, background: 'var(--ink)' }} />
                  </span>
                  <span className="m-subj-sub num">
                    {st.done} de {st.total}
                    {s.weight !== 1 ? ` · peso ${s.weight}` : ''}
                  </span>
                </button>
              );
            })}
            <div className="m-edital-weighted">
              <span>Ponderado pelos pesos</span>
              <b className="num">{Math.round(totals.weighted * 100)}%</b>
            </div>
          </div>
        )}

        {modal === 'new' && <SubjectModal onClose={() => setModal(null)} />}
        {modal === 'import' && <ImportModal onClose={() => setModal(null)} defaultSubject={subject?.id} />}
        {modal && typeof modal === 'object' && <SubjectModal subject={modal.edit} onClose={() => setModal(null)} />}
        {importMenu.node}
      </div>
    );
  }

  return (
    <div className="page edital-page">
      <div className="page-head">
        <div>
          <h1>Matérias</h1>
          <p>{subtitle}</p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={openImportMenu} title="Colar texto ou anexar PDF do edital">
            <Upload />Importar edital
          </button>
          <button type="button" className="btn primary" onClick={() => setModal('new')}>
            <Plus />Nova matéria
          </button>
        </div>
      </div>

      {!subjects.length ? (
        <Empty
          icon={<BookOpenCheck size={20} />}
          title="Monte suas matérias"
          text="Crie as matérias uma a uma ou importe o conteúdo programático inteiro. Dentro de cada assunto você guarda PDFs, resumos, flashcards e questões."
        >
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={openImportMenu}><Upload />Importar edital</button>
            <button type="button" className="btn" onClick={() => setModal('new')}><Plus />Nova matéria</button>
          </div>
        </Empty>
      ) : (
        <div className="edital">
          <nav className="subjects" aria-label="Matérias">
            {subjects.map((s) => {
              const st = subjectStats(s);
              const p = Math.round(st.progress * 100);
              return (
                <button
                  key={s.id}
                  type="button"
                  className="item"
                  style={inkVar(s.ink)}
                  aria-current={s.id === subject?.id ? 'page' : undefined}
                  onClick={() => selectSubject(s.id)}
                >
                  <span className="subj-item-top">
                    <i className="dot" style={inkVar(s.ink)} />
                    <span className="name">{s.name}</span>
                    <span className="pc num">{p}%</span>
                  </span>
                  <span className="subj-item-bar">
                    <i style={{ width: `${p}%`, background: 'var(--ink)' }} />
                  </span>
                  <span className="sub num">
                    {st.done} de {st.total}
                    {s.weight !== 1 ? ` · peso ${s.weight}` : ''}
                  </span>
                </button>
              );
            })}
            <div className="total">
              <div>
                <span>Edital concluído</span>
                <b className="num">{totalPct}%</b>
              </div>
              <div>
                <span>Ponderado pelos pesos</span>
                <b className="num">{Math.round(totals.weighted * 100)}%</b>
              </div>
            </div>
          </nav>

          {subject && activeTopic ? (
            <Suspense fallback={null}>
              <TopicClassroom key={`${subject.id}:${activeTopic.id}`} subject={subject} topic={activeTopic} />
            </Suspense>
          ) : subject ? (
            <SubjectPanel
              key={subject.id}
              subject={subject}
              minutes={sessions.filter((x) => x.subjectId === subject.id).reduce((a, b) => a + b.minutes, 0)}
              onEdit={() => setModal({ edit: subject })}
            />
          ) : null}
        </div>
      )}

      {modal === 'new' && <SubjectModal onClose={() => setModal(null)} />}
      {modal === 'import' && <ImportModal onClose={() => setModal(null)} defaultSubject={subject?.id} />}
      {modal && typeof modal === 'object' && <SubjectModal subject={modal.edit} onClose={() => setModal(null)} />}
      {importMenu.node}
    </div>
  );
}

function SubjectPanel({
  subject,
  minutes,
  onEdit,
  isMobile = false,
  onBack,
}: {
  subject: Subject;
  minutes: number;
  onEdit: () => void;
  isMobile?: boolean;
  onBack?: () => void;
}) {
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const summaries = useStore((s) => s.data.summaries) || [];
  const questions = useStore((s) => s.data.questions) || [];
  const questionLogs = useStore((s) => s.data.questionLogs) || [];
  const flashcards = useStore((s) => s.data.flashcards) || [];
  const {
    updateSubject,
    addTopics,
    updateTopic,
    removeTopic,
    moveTopic,
    moveSubject,
    removeSubject,
    openTopic,
    openPdf,
    addPdfs,
    updatePdf,
    notify,
  } = useStore.getState();

  const [filter, setFilter] = useState<'all' | 'open' | 'done'>('all');
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number | null; after: boolean } | null>(null);
  const menu = useMenu();
  const st = subjectStats(subject);

  const subjectPdfs = useMemo(
    () => pdfs.filter((p) => p.subjectId === subject.id && !p.topicId),
    [pdfs, subject.id],
  );

  // Contagens consolidadas por assunto para a coluna Materiais
  const countsByTopic = useMemo(() => {
    const map = new Map<string, { pdfs: number; summaries: number; questions: number; flashcards: number }>();
    const get = (id: string) => {
      let c = map.get(id);
      if (!c) {
        c = { pdfs: 0, summaries: 0, questions: 0, flashcards: 0 };
        map.set(id, c);
      }
      return c;
    };

    for (const p of pdfs) {
      if (p.subjectId === subject.id && p.topicId) {
        get(p.topicId).pdfs++;
      }
      for (const ex of p.excerpts || []) {
        if (ex.subjectId === subject.id) get(ex.topicId).pdfs++;
      }
    }
    for (const s of summaries) {
      if (s.subjectId !== subject.id) continue;
      for (const tid of s.topicIds) get(tid).summaries++;
    }
    for (const qu of questions) {
      if (qu.subjectId === subject.id && qu.topicId) {
        get(qu.topicId).questions++;
      }
    }
    for (const fc of flashcards) {
      if (fc.subjectId === subject.id && fc.topicId) {
        get(fc.topicId).flashcards++;
      }
    }
    return map;
  }, [subject.id, pdfs, summaries, questions, flashcards]);

  const questionAccuracyByTopic = useMemo(() => {
    const agg = aggregateQuestionStats(questions, questionLogs);
    return agg.bySubjectTopic;
  }, [questions, questionLogs]);

  const pickPdfFor = async (topicId?: string) => {
    const list = await bridge.pdfPick();
    if (!list.length) return;
    const ids = addPdfs(list);
    for (const id of ids) updatePdf(id, { subjectId: subject.id, topicId });
    notify(topicId ? 'PDF vinculado ao assunto.' : `PDF vinculado a ${subject.name}.`);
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
    { label: 'Vincular PDF geral à matéria…', icon: <Paperclip />, onClick: () => pickPdfFor(undefined) },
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
    {
      label: 'Excluir matéria',
      icon: <Trash2 />,
      danger: true,
      onClick: async () => {
        if (await ask(`Excluir ${subject.name}?`, {
          text: `A matéria e os ${subject.topics.length} assuntos dela serão apagados. O tempo de foco registrado continua no histórico.`,
          action: 'Excluir matéria',
          danger: true,
        })) removeSubject(subject.id);
      },
    },
  ]);

  const topicMenu = (e: React.MouseEvent, t: Topic, idx: number) => menu.open(e, [
    { label: 'Abrir assunto', icon: <BookOpenCheck />, onClick: () => openTopic(subject.id, t.id) },
    ...(isMobile ? [] : [{ label: 'Ir para PDFs', icon: <FileText />, onClick: () => openTopic(subject.id, t.id, { tab: 'pdfs' }) }]),
    { label: 'Ir para resumos', icon: <NotebookText />, onClick: () => openTopic(subject.id, t.id, { tab: 'resumos' }) },
    { label: 'Ir para questões', icon: <ListChecks />, onClick: () => openTopic(subject.id, t.id, { tab: 'questoes' }) },
    'sep',
    { label: 'Renomear', icon: <Pencil />, onClick: () => setEditing(t.id) },
    { label: 'Avançar nível', icon: <IndentIncrease />, onClick: () => updateTopic(subject.id, t.id, { level: Math.min(2, t.level + 1) }) },
    { label: 'Recuar nível', icon: <IndentDecrease />, onClick: () => updateTopic(subject.id, t.id, { level: Math.max(0, t.level - 1) }) },
    ...(isMobile && idx > 0 ? [{ label: 'Mover para cima', icon: <ArrowUp />, onClick: () => moveTopic(subject.id, idx, idx - 1) }] : []),
    ...(isMobile && idx < subject.topics.length - 1 ? [{ label: 'Mover para baixo', icon: <ArrowDown />, onClick: () => moveTopic(subject.id, idx, idx + 1) }] : []),
    'sep',
    {
      label: 'Excluir assunto',
      icon: <Trash2 />,
      danger: true,
      onClick: async () => {
        if (await ask(`Excluir “${t.title}”?`, {
          text: 'As anotações deste assunto serão removidas. PDFs e resumos continuam na biblioteca.',
          action: 'Excluir assunto',
          danger: true,
        })) removeTopic(subject.id, t.id);
      },
    },
  ]);

  const subjMetaText = [
    `${st.done} de ${st.total} ${st.total === 1 ? 'assunto' : 'assuntos'}`,
    minutes ? `${fmtMinutes(minutes)} de foco` : 'sem foco registrado',
    `peso ${subject.weight}`,
  ].join(' · ');

  return (
    <section className={`subj-panel${isMobile ? ' m-subj-panel' : ''}`} style={inkVar(subject.ink)} aria-label={subject.name}>
      {isMobile ? (
        <div className="m-subj-head">
          <div className="m-nav-bar">
            <button type="button" className="m-icon-box" onClick={onBack} aria-label="Voltar para matérias">
              <ArrowLeft size={18} />
            </button>
            <h1 className="m-nav-title">{subject.name}</h1>
            <button type="button" className="m-icon-box" onClick={subjectMenu} aria-label="Opções da matéria">
              <MoreHorizontal size={18} />
            </button>
          </div>
          <div className="m-subj-prog-row">
            <span className="num">{st.done} de {st.total}</span>
            <div className="progress-line"><i style={{ width: `${st.progress * 100}%` }} /></div>
            <span className="num">{minutes ? fmtMinutes(minutes) : '0 min'}</span>
          </div>
          <div className="seg m-full-seg" role="group" aria-label="Filtro">
            <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Todos</button>
            <button aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>Pendentes</button>
            <button aria-pressed={filter === 'done'} onClick={() => setFilter('done')}>Estudados</button>
          </div>
        </div>
      ) : (
        <>
          <div className="subj-head">
            <div className="title-row">
              <div className="subj-title-inline">
                <h2 className="subj-name-wrap">
                  <span className="subj-name-sizer" aria-hidden="true">{subject.name || 'Matéria'}</span>
                  <input
                    className="inline-edit"
                    value={subject.name}
                    onChange={(e) => updateSubject(subject.id, { name: e.target.value })}
                    aria-label="Nome da matéria"
                  />
                </h2>
                <span className="subj-meta-inline num">{subjMetaText}</span>
              </div>
              <button type="button" className="btn icon-only-btn" onClick={subjectMenu} aria-label="Opções da matéria" title="Opções da matéria">
                <MoreHorizontal size={15} />
              </button>
            </div>
            {subjectPdfs.length > 0 && (
              <div className="edital-pdfs" aria-label="PDFs gerais da matéria">
                {subjectPdfs.map((p) => {
                  const exCount = (p.excerpts || []).filter((ex) => ex.subjectId === subject.id).length;
                  return (
                    <button
                      key={p.id}
                      type="button"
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
            <div className="search">
              <Search />
              <input className="field" placeholder="Buscar assunto" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="seg" role="group" aria-label="Filtro">
              <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Todos<span className="count">{st.total}</span></button>
              <button aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>Pendentes<span className="count">{st.total - st.done}</span></button>
              <button aria-pressed={filter === 'done'} onClick={() => setFilter('done')}>Estudados<span className="count">{st.done}</span></button>
            </div>
          </div>
        </>
      )}

      <div className="topics" role="table" aria-label="Assuntos">
        <div className="topics-head" role="row">
          <span />
          <span>Assunto</span>
          <span>Questões</span>
          <span>Materiais</span>
          <span />
        </div>
        {visible.map(({ t, i }) => {
          const c = countsByTopic.get(t.id);
          const acc = questionAccuracyByTopic[`${subject.id}::${t.id}`];
          const matParts: string[] = [];
          if (c?.pdfs) matParts.push(`${c.pdfs} ${c.pdfs === 1 ? 'PDF' : 'PDFs'}`);
          if (c?.summaries) matParts.push(`${c.summaries} ${c.summaries === 1 ? 'resumo' : 'resumos'}`);
          if (c?.flashcards) matParts.push(`${c.flashcards} ${c.flashcards === 1 ? 'card' : 'cards'}`);
          if (c?.questions) matParts.push(`${c.questions} ${c.questions === 1 ? 'questão' : 'questões'}`);
          if (t.tecUrl) matParts.push('Tec');

          const cls = [
            'topic topic-card-row',
            `l${t.level}`,
            t.done ? 'done' : '',
            drag?.from === i ? 'dragging' : '',
            drag?.over === i && drag.from !== i ? (drag.after ? 'drop-after' : 'drop-before') : '',
          ].join(' ');

          return (
            <div
              key={t.id}
              className={cls}
              role="row"
              draggable={!isMobile && !q && filter === 'all' && editing !== t.id}
              onDragStart={(e) => { if (isMobile) return; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); setDrag({ from: i, over: null, after: false }); }}
              onDragOver={(e) => { if (isMobile || !drag) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setDrag({ ...drag, over: i, after: e.clientY > r.top + r.height / 2 }); }}
              onDrop={(e) => { if (isMobile) return; e.preventDefault(); if (drag && drag.over !== null) { let to = drag.over + (drag.after ? 1 : 0); if (drag.from < to) to--; if (to !== drag.from) moveTopic(subject.id, drag.from, to); } setDrag(null); }}
              onDragEnd={() => setDrag(null)}
              onContextMenu={(e) => topicMenu(e, t, i)}
            >
              {!isMobile && <GripVertical size={14} className="grip" />}
              <div className="topic-check-cell">
                <Check on={t.done} onChange={(v) => updateTopic(subject.id, t.id, { done: v })} ink={subject.ink} label={t.title} />
              </div>
              <div
                className="ttl topic-open-area"
                onClick={() => editing !== t.id && openTopic(subject.id, t.id)}
                role={editing === t.id ? undefined : 'button'}
                tabIndex={editing === t.id ? undefined : 0}
                onKeyDown={(e) => {
                  if (editing !== t.id && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    openTopic(subject.id, t.id);
                  }
                }}
              >
                {editing === t.id ? (
                  <input
                    className="inline-edit"
                    autoFocus
                    defaultValue={t.title}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => { updateTopic(subject.id, t.id, { title: e.target.value.trim() || t.title }); setEditing(null); }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setEditing(null);
                    }}
                  />
                ) : (
                  <span className="topic-title-text">
                    {t.done ? (
                      <Mark ink={subject.ink} soft progress={1}>{t.title}</Mark>
                    ) : (
                      <span className="topic-plain">{t.title}</span>
                    )}
                  </span>
                )}
                {isMobile && editing !== t.id && (
                  <span className="m-topic-sub num">
                    {acc && acc.pct !== null && (
                      <span style={{ color: questionAccuracyColor(acc.pct), fontWeight: 500 }}>
                        {acc.pct}% de acerto
                      </span>
                    )}
                    {acc && acc.pct !== null && matParts.length > 0 && ' · '}
                    {matParts.length > 0 ? matParts.join(' · ') : (!acc || acc.pct === null ? 'sem material' : '')}
                  </span>
                )}
              </div>
              {!isMobile && (
                <>
                  <div
                    className="topic-col-q num"
                    onClick={() => editing !== t.id && openTopic(subject.id, t.id, { tab: 'questoes' })}
                  >
                    {acc && acc.pct !== null ? (
                      <span
                        className="topic-acc-txt"
                        style={{ color: questionAccuracyColor(acc.pct) }}
                        title={`${acc.correct} ${acc.correct === 1 ? 'acerto' : 'acertos'} em ${acc.total} ${acc.total === 1 ? 'questão' : 'questões'}`}
                      >
                        {acc.pct}% de acerto
                      </span>
                    ) : (
                      <span className="faint">sem questões</span>
                    )}
                  </div>
                  <div
                    className="topic-col-mat num"
                    onClick={() => editing !== t.id && openTopic(subject.id, t.id)}
                  >
                    {matParts.length > 0 ? (
                      <span>{matParts.join(' · ')}</span>
                    ) : (
                      <span className="faint">sem material</span>
                    )}
                  </div>
                </>
              )}
              <div className="topic-end-cell">
                <button
                  type="button"
                  className="icon-btn sm topic-more-btn"
                  onClick={(e) => { e.stopPropagation(); topicMenu(e, t, i); }}
                  aria-label="Opções do assunto"
                  title="Opções do assunto"
                >
                  <MoreHorizontal size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn sm topic-chev-btn"
                  onClick={() => openTopic(subject.id, t.id)}
                  aria-label={`Abrir ${t.title}`}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          );
        })}
        <div className="add-topic">
          <Plus />
          <input
            placeholder="Adicionar assunto (cole várias linhas para adicionar de uma vez)"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            onPaste={(e) => {
              const text = e.clipboardData.getData('text');
              if (text.includes('\n')) {
                e.preventDefault();
                const p = parseEdital(text).flatMap((b) => b.topics);
                addTopics(subject.id, p);
              }
            }}
          />
        </div>
        {visible.length === 0 && subject.topics.length > 0 && (
          <p className="faint" style={{ padding: '18px 6px' }}>Nenhum assunto encontrado com esse filtro.</p>
        )}
      </div>

      {menu.node}
    </section>
  );
}

function SubjectModal({ subject, onClose }: { subject?: Subject; onClose: () => void }) {
  const subjectsAll = useStore((s) => s.data.subjects);
  const used = subjectsAll.map((x) => x.ink);
  const [name, setName] = useState(subject?.name ?? '');
  const [ink, setInk] = useState<Ink>(subject?.ink ?? (INKS.find((i) => !used.includes(i.id))?.id || 'amarelo'));
  const [weight, setWeight] = useState(subject?.weight ?? 1);
  const save = (close: () => void) => {
    if (!name.trim()) return;
    const s = useStore.getState();
    if (subject) s.updateSubject(subject.id, { name: name.trim(), ink, weight });
    else { const id = s.addSubject(name.trim()); s.updateSubject(id, { ink, weight }); }
    close();
  };
  return (
    <Modal
      title={subject ? 'Editar matéria' : 'Nova matéria'}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" onClick={() => save(close)} disabled={!name.trim()}>{subject ? 'Salvar' : 'Criar matéria'}</button>
        </>
      )}
    >
      {(close) => (
        <>
          <div>
            <label className="label" htmlFor="sn">Nome</label>
            <input
              id="sn"
              className="field"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && save(close)}
              placeholder="Ex.: Direito Constitucional"
            />
          </div>
          <div>
            <span className="label">Cor do marca-texto</span>
            <div className="swatches">
              {INKS.map((i) => (
                <button
                  key={i.id}
                  className="swatch"
                  style={{ '--ink': i.hex } as any}
                  aria-pressed={ink === i.id}
                  aria-label={i.name}
                  title={i.name}
                  onClick={() => setInk(i.id)}
                />
              ))}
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
        </>
      )}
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
  const run = (close: () => void) => {
    const s = useStore.getState();
    let fb = target;
    if (needsTarget && !fb) fb = s.addSubject('Nova matéria');
    const n = s.importEdital(blocks, fb);
    s.notify(`${n} assuntos importados.`);
    close();
  };
  return (
    <Modal
      wide
      title="Colar edital"
      onClose={onClose}
      footer={(close) => (
        <>
          <span className="left faint" style={{ fontSize: 12 }}>
            {count ? `${count} ${count === 1 ? 'assunto' : 'assuntos'}${hasHeaders ? ` em ${blocks.filter((b) => b.subject).length} ${blocks.filter((b) => b.subject).length === 1 ? 'matéria' : 'matérias'}` : ''}` : ''}
          </span>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!count} onClick={() => run(close)}>Importar assuntos</button>
        </>
      )}
    >
      <div>
        <textarea
          className="field"
          rows={10}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          style={{ fontSize: 13 }}
          placeholder={'# Língua Portuguesa\n1 Compreensão e interpretação de textos.\n2 Ortografia oficial.\n2.1 Acentuação gráfica.\n\n# Direito Constitucional\n1 Princípios fundamentais.'}
        />
        <p className="hint">Comece uma linha com # para criar uma matéria. A numeração (1, 1.1, 1.1.1) vira o nível do assunto. Itens corridos numa mesma linha, como “1 Texto. 2 Ortografia.”, são separados.</p>
      </div>
      {needsTarget && (
        <div>
          <label className="label" htmlFor="tg">Assuntos sem matéria vão para</label>
          <Select
            id="tg"
            value={target}
            onChange={setTarget}
            ariaLabel="Assuntos sem matéria vão para"
            options={[
              { value: '', label: 'Criar “Nova matéria”' },
              ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
            ]}
          />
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
