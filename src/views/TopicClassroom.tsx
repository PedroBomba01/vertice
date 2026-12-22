import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Bookmark, Copy, ExternalLink, FileText, Globe, Highlighter, Layers,
  Link2, ListChecks, NotebookText, Pause, Pencil, Play, Plus, ScanSearch, Sparkles, StickyNote,
  Trash2, Upload, X,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { normalizeUrl, useWeb } from '../lib/web';
import { openAiWidget } from '../lib/aiWidget';
import { openFlashcardModal } from '../lib/flashcardDraft';
import type { PdfDoc, PdfExcerpt, Subject, Summary, Topic } from '../lib/types';
import { Check, Empty, Mark, Modal, Select, useMenu } from '../components/ui';
import { ask } from '../lib/confirm';

const Questions = lazy(() => import('./Questions'));
const Flashcards = lazy(() => import('./Flashcards'));

const fmtRange = (start: number, end?: number) => (end && end > start ? `p. ${start}–${end}` : `p. ${start}`);

export default function TopicClassroom({
  subject,
  topic,
}: {
  subject: Subject;
  topic: Topic;
}) {
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const summaries = useStore((s) => s.data.summaries) || [];
  const questions = useStore((s) => s.data.questions) || [];
  const flashcards = useStore((s) => s.data.flashcards) || [];
  const topicTab = useStore((s) => s.topicTab);
  const timer = useStore((s) => s.timer);

  const {
    closeTopic, setTopicTab, setReturnTopic, recordLastStudied,
    updateTopic,
    addPdfs, updatePdf, addPdfExcerpt, removePdfExcerpt, openPdf,
    openSummary, startNewSummary, updateSummary,
    setTimerSubject, start, pause, go, notify,
  } = useStore.getState();
  const hlMenu = useMenu();

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(topic.title);
  const [notesDraft, setNotesDraft] = useState(topic.notes || '');
  const [notesSavedAt, setNotesSavedAt] = useState<number | null>(null);
  const [tecModal, setTecModal] = useState(false);
  const [excerptModal, setExcerptModal] = useState(false);
  const [linkSumModal, setLinkSumModal] = useState(false);

  const notesDraftRef = useRef(notesDraft);
  notesDraftRef.current = notesDraft;
  const savedNotesRef = useRef(topic.notes || '');
  savedNotesRef.current = topic.notes || '';
  const subjectIdRef = useRef(subject.id);
  subjectIdRef.current = subject.id;
  const topicIdRef = useRef(topic.id);
  topicIdRef.current = topic.id;

  const flushNotesNow = () => {
    if (notesDraftRef.current !== savedNotesRef.current) {
      useStore.getState().updateTopic(subjectIdRef.current, topicIdRef.current, { notes: notesDraftRef.current });
      savedNotesRef.current = notesDraftRef.current;
      setNotesSavedAt(Date.now());
    }
  };

  useEffect(() => {
    setTitleDraft(topic.title);
    setEditingTitle(false);
    setNotesDraft(topic.notes || '');
    setNotesSavedAt(null);
  }, [topic.id]);

  // Auto-save das anotações do assunto (e flush imediato ao sair para nunca perder digitação rápida)
  useEffect(() => {
    if (notesDraft === (topic.notes || '')) return;
    const t = setTimeout(() => {
      updateTopic(subject.id, topic.id, { notes: notesDraft });
      savedNotesRef.current = notesDraft;
      setNotesSavedAt(Date.now());
    }, 550);
    return () => clearTimeout(t);
  }, [notesDraft, topic.notes, subject.id, topic.id, updateTopic]);

  useEffect(() => () => {
    if (notesDraftRef.current !== savedNotesRef.current) {
      useStore.getState().updateTopic(subjectIdRef.current, topicIdRef.current, { notes: notesDraftRef.current });
    }
  }, []);



  const topicPdfs = useMemo(
    () => pdfs.filter((p) => p.subjectId === subject.id && p.topicId === topic.id),
    [pdfs, subject.id, topic.id],
  );

  const topicExcerpts = useMemo(() => {
    const out: { pdf: PdfDoc; excerpt: PdfExcerpt }[] = [];
    for (const p of pdfs) {
      for (const ex of p.excerpts || []) {
        if (ex.subjectId === subject.id && ex.topicId === topic.id) {
          out.push({ pdf: p, excerpt: ex });
        }
      }
    }
    return out;
  }, [pdfs, subject.id, topic.id]);

  const subjectGeneralPdfs = useMemo(
    () => pdfs.filter((p) => p.subjectId === subject.id && !p.topicId),
    [pdfs, subject.id],
  );

  const topicSummaries = useMemo(
    () => summaries.filter((s) => s.subjectId === subject.id && s.topicIds.includes(topic.id)),
    [summaries, subject.id, topic.id],
  );

  const topicQuestionsCount = useMemo(
    () => questions.filter((q) => q.subjectId === subject.id && q.topicId === topic.id).length,
    [questions, subject.id, topic.id],
  );

  const topicFlashcardsCount = useMemo(
    () => flashcards.filter((fc) => fc.subjectId === subject.id && fc.topicId === topic.id).length,
    [flashcards, subject.id, topic.id],
  );

  const topicHighlights = useMemo(() => {
    const out: { summary: Summary; id: string; text: string; color: string; headingText?: string }[] = [];
    for (const sum of topicSummaries) {
      for (const hl of sum.highlights || []) {
        out.push({ summary: sum, id: hl.id, text: hl.text, color: hl.color, headingText: hl.headingText });
      }
    }
    return out;
  }, [topicSummaries]);



  const openPdfFromTopic = (doc: PdfDoc, page?: number) => {
    setReturnTopic({ subjectId: subject.id, topicId: topic.id });
    recordLastStudied({
      subjectId: subject.id,
      topicId: topic.id,
      kind: 'pdf',
      itemId: doc.id,
      title: doc.name,
    });
    openPdf(doc.id, page);
  };

  const openSummaryFromTopic = (sum: Summary, highlightId?: string) => {
    setReturnTopic({ subjectId: subject.id, topicId: topic.id });
    recordLastStudied({
      subjectId: subject.id,
      topicId: topic.id,
      kind: 'summary',
      itemId: sum.id,
      title: sum.title,
    });
    openSummary(sum.id, highlightId);
  };



  const handlePickPdfForTopic = async () => {
    const list = await bridge.pdfPick();
    if (!list.length) return;
    const ids = addPdfs(list);
    for (const id of ids) updatePdf(id, { subjectId: subject.id, topicId: topic.id });
    notify(ids.length === 1 ? 'PDF adicionado ao assunto.' : `${ids.length} PDFs adicionados ao assunto.`);
  };

  const openTec = (forceExternal = false) => {
    if (!topic.tecUrl) return;
    const url = normalizeUrl(topic.tecUrl);
    if (forceExternal) { bridge.external(url); return; }
    const w = useWeb.getState();
    const existing = w.tabs.find((tab) => !tab.closing && tab.current === url);
    if (existing) w.activate(existing.id);
    else w.open(url, { title: `Tec · ${topic.title}` });
    go('web');
  };



  const isFocusingThisSubject = timer.running && timer.subjectId === subject.id;
  const toggleFocusSubject = () => {
    if (isFocusingThisSubject) {
      pause();
      notify('Cronômetro pausado.');
    } else {
      setTimerSubject(subject.id);
      start();
      notify(`Cronômetro iniciado em ${subject.name}.`);
    }
  };

  const saveTitle = () => {
    const clean = titleDraft.trim();
    if (clean && clean !== topic.title) updateTopic(subject.id, topic.id, { title: clean });
    else setTitleDraft(topic.title);
    setEditingTitle(false);
  };

  const pdfCount = topicPdfs.length + topicExcerpts.length;
  const notesCount = (topic.notes?.trim() ? 1 : 0) + topicHighlights.length;

  return (
    <section className="classroom">
      {/* Cabeçalho da Sala de Aula */}
      <header className="class-head">
        <div className="class-crumb-row">
          <button type="button" className="class-back" onClick={closeTopic}>
            <ArrowLeft size={14} />
            <span>{subject.name}</span>
          </button>
          <div className="class-head-actions">
            <button
              type="button"
              className="btn sm"
              onClick={() => openFlashcardModal({ subjectId: subject.id, topicId: topic.id })}
              title="Criar um flashcard rápido vinculado a este assunto"
            >
              <Layers size={13} />Novo flashcard
            </button>
            <button
              type="button"
              className={`btn sm${isFocusingThisSubject ? ' primary' : ''}`}
              onClick={toggleFocusSubject}
              title={isFocusingThisSubject ? 'Pausar cronômetro' : `Iniciar cronômetro em ${subject.name}`}
            >
              {isFocusingThisSubject ? <><Pause size={13} />Pausar foco</> : <><Play size={13} />Focar matéria</>}
            </button>
          </div>
        </div>

        <div className="class-title-row">
          <Check
            on={topic.done}
            onChange={(v) => updateTopic(subject.id, topic.id, { done: v })}
            ink={subject.ink}
            label={topic.title}
          />
          {editingTitle ? (
            <input
              className="class-title-input"
              value={titleDraft}
              autoFocus
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveTitle();
                if (e.key === 'Escape') { setTitleDraft(topic.title); setEditingTitle(false); }
              }}
            />
          ) : (
            <h2
              className={`class-title${topic.done ? ' done' : ''}`}
              onDoubleClick={() => setEditingTitle(true)}
              title="Duplo clique para renomear o assunto"
            >
              <Mark ink={subject.ink} progress={topic.done ? 1 : 0}>
                {topic.title}
              </Mark>
            </h2>
          )}
          {!editingTitle && (
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => setEditingTitle(true)}
              aria-label="Renomear assunto"
              title="Renomear assunto"
            >
              <Pencil size={13} />
            </button>
          )}
        </div>

        {/* Sub-abas do Assunto */}
        <nav className="class-tabs" role="tablist" aria-label="Conteúdo do assunto">
          <button role="tab" aria-selected={topicTab === 'pdfs'} onClick={() => setTopicTab('pdfs')}>
            <FileText size={14} />
            <span>PDFs</span>
            <em className="num">{pdfCount}</em>
          </button>
          <button role="tab" aria-selected={topicTab === 'resumos'} onClick={() => setTopicTab('resumos')}>
            <NotebookText size={14} />
            <span>Resumos</span>
            <em className="num">{topicSummaries.length}</em>
          </button>
          <button role="tab" aria-selected={topicTab === 'questoes'} onClick={() => setTopicTab('questoes')}>
            <ListChecks size={14} />
            <span>Questões</span>
            <em className="num">{topicQuestionsCount}</em>
          </button>
          <button role="tab" aria-selected={topicTab === 'flashcards'} onClick={() => setTopicTab('flashcards')}>
            <Layers size={14} />
            <span>Flashcards</span>
            <em className="num">{topicFlashcardsCount}</em>
          </button>
          <button role="tab" aria-selected={topicTab === 'notas'} onClick={() => setTopicTab('notas')}>
            <StickyNote size={14} />
            <span>Anotações</span>
            {notesCount > 0 && <em className="num">{notesCount}</em>}
          </button>
        </nav>
      </header>

      {/* ==================== ABA: PDFs E TRECHOS ==================== */}
      {topicTab === 'pdfs' && (
        <div className="class-body">
          <div className="class-bar">
            <span className="class-sec-label">Materiais em PDF vinculados a este assunto</span>
            <div className="class-add-row">
              <button type="button" className="btn sm primary" onClick={handlePickPdfForTopic}>
                <Upload size={13} />Adicionar PDF do PC
              </button>
              {pdfs.length > 0 && (
                <button type="button" className="btn sm" onClick={() => setExcerptModal(true)}>
                  <Bookmark size={13} />Vincular trecho de PDF
                </button>
              )}
            </div>
          </div>

          {topicPdfs.length === 0 && topicExcerpts.length === 0 ? (
            <Empty
              icon={<FileText size={20} />}
              title="Nenhum PDF neste assunto ainda"
              text="Adicione um PDF exclusivo deste assunto ou marque o intervalo de páginas (trecho) dentro de uma apostila maior."
            >
              <div className="class-add-row" style={{ justifyContent: 'center' }}>
                <button type="button" className="btn primary" onClick={handlePickPdfForTopic}><Upload size={14} />Adicionar PDF</button>
                {pdfs.length > 0 && (
                  <button type="button" className="btn" onClick={() => setExcerptModal(true)}><Bookmark size={14} />Vincular trecho</button>
                )}
              </div>
            </Empty>
          ) : (
            <div className="class-cards">
              {topicExcerpts.map(({ pdf, excerpt }) => (
                <div key={excerpt.id} className="class-card">
                  <button
                    type="button"
                    className="class-card-main"
                    onClick={() => openPdfFromTopic(pdf, excerpt.startPage)}
                  >
                    <span className="class-card-ic excerpt"><Bookmark size={16} /></span>
                    <span className="class-card-info">
                      <b>{excerpt.label || pdf.name}</b>
                      <span className="num">
                        {pdf.name} · {fmtRange(excerpt.startPage, excerpt.endPage)}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn sm"
                    title="Remover trecho"
                    aria-label="Remover trecho"
                    onClick={async () => {
                      if (await ask('Remover este trecho do assunto?', { text: 'O arquivo PDF continua salvo na biblioteca.', action: 'Remover trecho', danger: true })) {
                        removePdfExcerpt(pdf.id, excerpt.id);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              {topicPdfs.map((p) => (
                <div key={p.id} className="class-card">
                  <button
                    type="button"
                    className="class-card-main"
                    onClick={() => openPdfFromTopic(p)}
                  >
                    <span className="class-card-ic"><FileText size={16} /></span>
                    <span className="class-card-info">
                      <b>{p.name}</b>
                      <span className="num">
                        {p.pages ? `pág. ${p.lastPage || 1} de ${p.pages}` : 'Abrir no leitor'}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn sm"
                    title="Desvincular PDF deste assunto"
                    aria-label="Desvincular PDF deste assunto"
                    onClick={() => { updatePdf(p.id, { topicId: undefined }); notify('PDF desvinculado do assunto.'); }}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {subjectGeneralPdfs.length > 0 && (
            <div className="class-subsec">
              <div className="class-sec-label" style={{ marginBottom: 8 }}>Apostilas gerais de {subject.name}</div>
              <div className="class-cards compact">
                {subjectGeneralPdfs.map((p) => (
                  <div key={p.id} className="class-card">
                    <button type="button" className="class-card-main" onClick={() => openPdfFromTopic(p)}>
                      <span className="class-card-ic"><FileText size={15} /></span>
                      <span className="class-card-info">
                        <b>{p.name}</b>
                        <span className="num">{p.pages ? `pág. ${p.lastPage || 1}/${p.pages}` : 'PDF da matéria'}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn sm ghost"
                      onClick={() => { updatePdf(p.id, { topicId: topic.id }); notify('PDF movido para este assunto.'); }}
                    >
                      Trazer para cá
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== ABA: RESUMOS ==================== */}
      {topicTab === 'resumos' && (
        <div className="class-body">
          <div className="class-bar">
            <span className="class-sec-label">Resumos em Markdown deste assunto</span>
            <div className="class-add-row">
              <button
                type="button"
                className="btn sm primary"
                onClick={() => {
                  setReturnTopic({ subjectId: subject.id, topicId: topic.id });
                  startNewSummary({ subjectId: subject.id, topicIds: [topic.id] });
                }}
              >
                <Plus size={13} />Novo resumo
              </button>
              {summaries.some((s) => !s.topicIds.includes(topic.id)) && (
                <button type="button" className="btn sm" onClick={() => setLinkSumModal(true)}>
                  <Link2 size={13} />Vincular existente
                </button>
              )}
            </div>
          </div>

          {topicSummaries.length === 0 ? (
            <Empty
              icon={<NotebookText size={20} />}
              title="Nenhum resumo vinculado a este assunto"
              text="Crie um resumo em Markdown com questões ocultas e marca-texto, ou vincule um resumo que já está na sua Biblioteca."
            >
              <div className="class-add-row" style={{ justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    setReturnTopic({ subjectId: subject.id, topicId: topic.id });
                    startNewSummary({ subjectId: subject.id, topicIds: [topic.id] });
                  }}
                >
                  <Plus size={14} />Criar resumo
                </button>
                {summaries.some((s) => !s.topicIds.includes(topic.id)) && (
                  <button type="button" className="btn" onClick={() => setLinkSumModal(true)}>
                    <Link2 size={14} />Vincular resumo existente
                  </button>
                )}
              </div>
            </Empty>
          ) : (
            <div className="class-cards">
              {topicSummaries.map((sum) => (
                <div key={sum.id} className="class-card">
                  <button type="button" className="class-card-main" onClick={() => openSummaryFromTopic(sum)}>
                    <span className="class-card-ic summary"><NotebookText size={16} /></span>
                    <span className="class-card-info">
                      <b>{sum.title}</b>
                      <span className="num">
                        {sum.status === 'conferido' ? 'Conferido' : 'A conferir'}
                        {sum.highlights?.length ? ` · ${sum.highlights.length} ${sum.highlights.length === 1 ? 'marcação' : 'marcações'}` : ''}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn sm"
                    title="Desvincular resumo deste assunto"
                    aria-label="Desvincular resumo deste assunto"
                    onClick={() => {
                      updateSummary(sum.id, { topicIds: sum.topicIds.filter((id) => id !== topic.id) });
                      notify('Resumo desvinculado do assunto.');
                    }}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== ABA: QUESTÕES ==================== */}
      {topicTab === 'questoes' && (
        <div className="class-body">
          {/* Caderno externo / TecConcursos */}
          <div className="class-tec-bar">
            <div className="class-tec-info">
              <Globe size={15} />
              <div>
                <b>Caderno externo (TecConcursos / QConcursos)</b>
                <span>{topic.tecUrl ? topic.tecUrl : 'Vincule o link do seu caderno de questões para abrir em 1 clique.'}</span>
              </div>
            </div>
            <div className="class-add-row">
              {topic.tecUrl && (
                <>
                  <button type="button" className="btn sm primary" onClick={() => openTec(false)}>
                    <Globe size={13} />Abrir no Navegador
                  </button>
                  <button type="button" className="icon-btn sm" onClick={() => openTec(true)} title="Abrir no navegador externo" aria-label="Abrir no navegador externo">
                    <ExternalLink size={13} />
                  </button>
                </>
              )}
              <button type="button" className="btn sm" onClick={() => setTecModal(true)}>
                <Link2 size={13} />{topic.tecUrl ? 'Alterar link' : 'Vincular caderno'}
              </button>
            </div>
          </div>

          {/* Banco interativo de questões filtrado para este assunto */}
          <Suspense fallback={null}>
            <Questions embedded scopeSubjectId={subject.id} scopeTopicId={topic.id} />
          </Suspense>
        </div>
      )}

      {/* ==================== ABA: FLASHCARDS ==================== */}
      {topicTab === 'flashcards' && (
        <div className="class-body">
          <Suspense fallback={null}>
            <Flashcards embedded scopeSubjectId={subject.id} scopeTopicId={topic.id} />
          </Suspense>
        </div>
      )}

      {/* ==================== ABA: ANOTAÇÕES E MARCAÇÕES ==================== */}
      {topicTab === 'notas' && (
        <div className="class-body">
          <div className="class-notes-box">
            <div className="sec-row" style={{ marginBottom: 8 }}>
              <span className="class-sec-label">Anotações rápidas do assunto</span>
              <span className="aside">{notesSavedAt ? 'Salvo automaticamente' : 'Editável — salva ao digitar'}</span>
            </div>
            <textarea
              className="field class-notes-area"
              rows={8}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              onBlur={flushNotesNow}
              placeholder="Escreva bizus, artigos de lei, pegadinhas de banca, prazos ou pontos que você sempre erra neste assunto…"
            />
          </div>

          {topicHighlights.length > 0 && (
            <div className="class-subsec">
              <div className="class-sec-label" style={{ marginBottom: 10 }}>
                Marcações nos resumos deste assunto ({topicHighlights.length})
              </div>
              <div className="class-hl-list">
                {topicHighlights.map((hl) => (
                  <button
                    key={`${hl.summary.id}:${hl.id}`}
                    type="button"
                    className="class-hl-item"
                    onClick={() => openSummaryFromTopic(hl.summary, hl.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      hlMenu.open(e, [
                        {
                          label: 'Copiar',
                          icon: <Copy />,
                          shortcut: 'Ctrl+C',
                          onClick: () => {
                            navigator.clipboard?.writeText(hl.text).catch(() => {});
                            notify('Marcação copiada.');
                          },
                        },
                        'sep',
                        {
                          label: 'Perguntar à IA',
                          icon: <Sparkles />,
                          tone: 'fire',
                          onClick: () => openAiWidget({
                            text: hl.text,
                            title: hl.summary.title,
                            sourceLabel: hl.summary.title,
                          }),
                        },
                        {
                          label: 'Procurar em cards',
                          icon: <ScanSearch />,
                          tone: 'amber',
                          onClick: () => useStore.getState().searchFlashcards(hl.text),
                        },
                        {
                          label: 'Criar flashcard',
                          icon: <Layers />,
                          tone: 'amber',
                          onClick: () => openFlashcardModal({
                            front: hl.text,
                            aiSourceText: hl.text,
                            subjectId: subject.id,
                            topicId: topic.id,
                            source: { kind: 'summary', id: hl.summary.id, title: hl.summary.title },
                          }),
                        },
                      ]);
                    }}
                  >
                    <span className="class-hl-swatch" style={{ background: hl.color }} />
                    <span className="class-hl-body">
                      <span className="class-hl-text">{hl.text}</span>
                      <span className="class-hl-meta">
                        <Highlighter size={11} />
                        {hl.summary.title}{hl.headingText ? ` · ${hl.headingText}` : ''}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {hlMenu.node}

      {/* Modais */}

      {tecModal && (
        <TecLinkModal
          subjectId={subject.id}
          topic={topic}
          onClose={() => setTecModal(false)}
        />
      )}

      {excerptModal && (
        <QuickExcerptModal
          subjectId={subject.id}
          topicId={topic.id}
          pdfs={pdfs}
          onAdd={(pdfId, ex) => {
            addPdfExcerpt(pdfId, ex);
            notify('Trecho vinculado ao assunto.');
            setExcerptModal(false);
          }}
          onClose={() => setExcerptModal(false)}
        />
      )}

      {linkSumModal && (
        <LinkSummaryModal
          subjectId={subject.id}
          topicId={topic.id}
          summaries={summaries}
          onLink={(sum) => {
            const baseTopics = sum.subjectId === subject.id ? sum.topicIds : [];
            const nextTopics = baseTopics.includes(topic.id) ? baseTopics : [...baseTopics, topic.id];
            updateSummary(sum.id, { subjectId: subject.id, topicIds: nextTopics });
            notify(`"${sum.title}" vinculado a este assunto.`);
            setLinkSumModal(false);
          }}
          onClose={() => setLinkSumModal(false)}
        />
      )}

    </section>
  );
}

/* ==================== Modais auxiliares ==================== */

function TecLinkModal({ subjectId, topic, onClose }: { subjectId: string; topic: Topic; onClose: () => void }) {
  const { updateTopic, notify } = useStore.getState();
  const [url, setUrl] = useState(topic.tecUrl || '');
  const clean = url.trim();
  const parsed = (() => {
    if (!clean || /\s/.test(clean)) return null;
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

  const save = (close: () => void) => {
    if (!valid) return;
    updateTopic(subjectId, topic.id, { tecUrl: parsed || undefined });
    notify(parsed ? 'Link do caderno salvo.' : 'Link removido.');
    close();
  };
  return (
    <Modal
      title="Caderno de questões externo"
      onClose={onClose}
      footer={(close) => (
        <>
          {topic.tecUrl && (
            <button
              className="btn danger"
              style={{ marginRight: 'auto' }}
              onClick={() => { updateTopic(subjectId, topic.id, { tecUrl: undefined }); notify('Link removido.'); close(); }}
            >
              Remover
            </button>
          )}
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!valid || !clean} onClick={() => save(close)}>Salvar link</button>
        </>
      )}
    >
      {(close) => (
        <div>
          <label className="label" htmlFor="tec-url">Endereço do caderno (TecConcursos, QConcursos…)</label>
          <input
            id="tec-url"
            className="field"
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && valid && clean && save(close)}
            placeholder="https://www.tecconcursos.com.br/questoes/cadernos/..."
          />
          {!valid && <p className="hint" style={{ color: 'var(--red)' }}>Informe um endereço web válido (http:// ou https://).</p>}
        </div>
      )}
    </Modal>
  );
}

function QuickExcerptModal({
  subjectId,
  topicId,
  pdfs,
  onAdd,
  onClose,
}: {
  subjectId: string;
  topicId: string;
  pdfs: PdfDoc[];
  onAdd: (pdfId: string, ex: Omit<PdfExcerpt, 'id'>) => void;
  onClose: () => void;
}) {
  const preferred = pdfs.filter((p) => p.subjectId === subjectId);
  const [pdfId, setPdfId] = useState(preferred[0]?.id || pdfs[0]?.id || '');
  const [startPage, setStartPage] = useState('1');
  const [endPage, setEndPage] = useState('');
  const [label, setLabel] = useState('');

  const sNum = Math.max(1, parseInt(startPage, 10) || 0);
  const eNum = parseInt(endPage, 10) || 0;
  const valid = Boolean(pdfId && sNum >= 1);

  const save = () => {
    if (!valid) return;
    onAdd(pdfId, {
      subjectId,
      topicId,
      startPage: sNum,
      endPage: eNum >= sNum ? eNum : undefined,
      label: label.trim() || undefined,
    });
  };

  return (
    <Modal
      title="Vincular trecho de PDF"
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!valid} onClick={save}>Salvar trecho</button>
        </>
      )}
    >
      <div>
        <label className="label" htmlFor="ex-pdf">Arquivo PDF</label>
        <Select
          id="ex-pdf"
          value={pdfId}
          onChange={setPdfId}
          ariaLabel="Arquivo PDF"
          options={pdfs.map((p) => ({ value: p.id, label: p.name }))}
        />
      </div>
      <div className="sess-form-grid">
        <div>
          <label className="label" htmlFor="ex-start">Página inicial</label>
          <input id="ex-start" type="number" min={1} className="field num" value={startPage} onChange={(e) => setStartPage(e.target.value)} autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="ex-end">Página final (opcional)</label>
          <input id="ex-end" type="number" min={1} className="field num" value={endPage} onChange={(e) => setEndPage(e.target.value)} />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="ex-label">Título do trecho (opcional)</label>
        <input id="ex-label" className="field" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex.: Teoria + Lei seca comentada" onKeyDown={(e) => e.key === 'Enter' && save()} />
      </div>
    </Modal>
  );
}

function LinkSummaryModal({
  subjectId,
  topicId,
  summaries,
  onLink,
  onClose,
}: {
  subjectId: string;
  topicId: string;
  summaries: Summary[];
  onLink: (sum: Summary) => void;
  onClose: () => void;
}) {
  const candidates = summaries.filter((s) => !s.topicIds.includes(topicId));
  const [q, setQ] = useState('');
  const filtered = candidates
    .filter((s) => !q || s.title.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(b.subjectId === subjectId) - Number(a.subjectId === subjectId));

  return (
    <Modal title="Vincular resumo existente" onClose={onClose}>
      <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar resumos pelo título…" autoFocus />
      <div className="class-link-list">
        {filtered.length ? (
          filtered.map((s) => (
            <button key={s.id} type="button" className="class-link-item" onClick={() => onLink(s)}>
              <NotebookText size={14} />
              <span>{s.title}</span>
              <small>{s.subjectId === subjectId ? 'Mesma matéria' : 'Outra matéria'}</small>
            </button>
          ))
        ) : (
          <p className="faint" style={{ margin: '12px 0' }}>Nenhum resumo disponível para vincular.</p>
        )}
      </div>
    </Modal>
  );
}


