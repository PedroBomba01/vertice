import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowUp, Bookmark, Check as CheckIcon, Columns2, ExternalLink, FileText,
  Film, FolderOpen, Globe, Highlighter, Layers, Link2, ListChecks, MoreHorizontal, NotebookText,
  Pause, Pencil, Play, Plus, RotateCcw, RotateCw, StickyNote, Trash2, Upload, Video, X,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { normalizeUrl, useWeb } from '../lib/web';
import { openFlashcardModal } from '../lib/flashcardDraft';
import type { PdfDoc, PdfExcerpt, Subject, Summary, Topic, VideoLesson } from '../lib/types';
import { fmtSeconds, parseYoutubePlaylistId, parseYoutubeVideoId, pct } from '../lib/util';
import { Check, Empty, Mark, Modal, inkVar, useMenu } from '../components/ui';
import { useDelayedUnmount } from '../lib/motion';
import { ask } from '../lib/confirm';
import Questions from './Questions';
import Flashcards from './Flashcards';
import { PdfReader } from './Pdfs';
import { SummaryReader } from './Summaries';

const fmtRange = (start: number, end?: number) => (end && end > start ? `p. ${start}–${end}` : `p. ${start}`);
const SPEEDS = [1, 1.25, 1.5, 1.75, 2];
const VIDEO_RATE_KEY = 'vertice-video-rate';

function loadSavedRate(): number {
  try {
    const v = Number(localStorage.getItem(VIDEO_RATE_KEY));
    if (SPEEDS.includes(v)) return v;
  } catch {}
  return 1;
}

export default function TopicClassroom({
  subject,
  topic,
}: {
  subject: Subject;
  topic: Topic;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const summaries = useStore((s) => s.data.summaries) || [];
  const questions = useStore((s) => s.data.questions) || [];
  const flashcards = useStore((s) => s.data.flashcards) || [];
  const videos = useStore((s) => s.data.videos) || [];
  const topicTab = useStore((s) => s.topicTab);
  const activeVideoId = useStore((s) => s.activeVideoId);
  const timer = useStore((s) => s.timer);

  const {
    closeTopic, setTopicTab, setActiveVideo, setReturnTopic, recordLastStudied,
    updateTopic, addVideos, updateVideo, removeVideo, moveVideo,
    addPdfs, updatePdf, addPdfExcerpt, removePdfExcerpt, openPdf,
    openSummary, startNewSummary, updateSummary,
    setTimerSubject, start, pause, go, notify,
  } = useStore.getState();

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(topic.title);
  const [notesDraft, setNotesDraft] = useState(topic.notes || '');
  const [notesSavedAt, setNotesSavedAt] = useState<number | null>(null);
  const [ytModal, setYtModal] = useState(false);
  const [tecModal, setTecModal] = useState(false);
  const [excerptModal, setExcerptModal] = useState(false);
  const [linkSumModal, setLinkSumModal] = useState(false);
  const [renameVideo, setRenameVideo] = useState<VideoLesson | null>(null);
  const [companion, setCompanion] = useState<null | { kind: 'pdf'; id: string } | { kind: 'summary'; id: string }>(null);
  const companionMenu = useMenu();
  const videoMenu = useMenu();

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
    setCompanion(null);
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

  const topicVideos = useMemo(
    () =>
      videos
        .filter((v) => v.subjectId === subject.id && v.topicId === topic.id)
        .sort((a, b) => (a.order ?? a.addedAt) - (b.order ?? b.addedAt)),
    [videos, subject.id, topic.id],
  );
  const watchedVideos = useMemo(() => topicVideos.filter((v) => v.watched).length, [topicVideos]);

  const activeVideo = useMemo(
    () => topicVideos.find((v) => v.id === activeVideoId) || topicVideos[0] || null,
    [topicVideos, activeVideoId],
  );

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

  const { rendered: activeCompanion, closing: companionClosing } = useDelayedUnmount(companion, 175);
  const companionPdf = activeCompanion?.kind === 'pdf' ? pdfs.find((p) => p.id === activeCompanion.id) || null : null;
  const companionSummary = activeCompanion?.kind === 'summary' ? summaries.find((s) => s.id === activeCompanion.id) || null : null;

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

  const handlePickVideos = async () => {
    const list = await bridge.videoPick();
    if (!list.length) return;
    const ids = addVideos(
      list.map((f) => ({
        subjectId: subject.id,
        topicId: topic.id,
        kind: 'local' as const,
        title: f.name,
        source: f.path,
      })),
    );
    if (ids.length) {
      setActiveVideo(ids[0]);
      notify(`${ids.length} ${ids.length === 1 ? 'videoaula adicionada' : 'videoaulas adicionadas'}.`);
    } else {
      notify('Esses vídeos já estavam neste assunto.');
    }
  };

  const handlePickVideoFolder = async () => {
    const list = await bridge.videoPickFolder();
    if (!list.length) {
      notify('Nenhum arquivo de vídeo encontrado na pasta escolhida.');
      return;
    }
    const ids = addVideos(
      list.map((f) => ({
        subjectId: subject.id,
        topicId: topic.id,
        kind: 'local' as const,
        title: f.name,
        source: f.path,
      })),
    );
    if (ids.length) {
      setActiveVideo(ids[0]);
      notify(`${ids.length} ${ids.length === 1 ? 'videoaula importada' : 'videoaulas importadas'} da pasta.`);
    } else {
      notify('Todos os vídeos dessa pasta já estavam cadastrados aqui.');
    }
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

  const openCompanionMenu = (e: React.MouseEvent) => {
    const availablePdfs = [
      ...topicPdfs,
      ...topicExcerpts.map((x) => x.pdf).filter((p) => !topicPdfs.some((tp) => tp.id === p.id)),
      ...subjectGeneralPdfs,
    ];
    const items: any[] = [];
    if (companion) {
      items.push({ label: 'Fechar material ao lado', icon: <X />, danger: true, onClick: () => setCompanion(null) });
      items.push('sep');
    }
    if (topicSummaries.length) {
      for (const sum of topicSummaries) {
        items.push({
          label: `${companion?.kind === 'summary' && companion.id === sum.id ? '✓ ' : ''}Resumo: ${sum.title}`,
          icon: <NotebookText />,
          onClick: () => setCompanion({ kind: 'summary', id: sum.id }),
        });
      }
      if (availablePdfs.length) items.push('sep');
    }
    if (availablePdfs.length) {
      for (const p of availablePdfs.slice(0, 12)) {
        items.push({
          label: `${companion?.kind === 'pdf' && companion.id === p.id ? '✓ ' : ''}PDF: ${p.name}`,
          icon: <FileText />,
          onClick: () => setCompanion({ kind: 'pdf', id: p.id }),
        });
      }
    }
    if (!items.length) {
      items.push({
        label: 'Adicione um PDF ou Resumo neste assunto primeiro',
        icon: <FileText />,
        onClick: () => setTopicTab('pdfs'),
      });
    }
    companionMenu.open(e, items);
  };

  const isFocusingThisSubject = timer.running && timer.mode === 'focus' && timer.subjectId === subject.id;
  const toggleFocusSubject = () => {
    if (isFocusingThisSubject) {
      pause();
      notify('Pomodoro pausado.');
    } else {
      setTimerSubject(subject.id);
      start();
      notify(`Foco iniciado em ${subject.name}.`);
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
              title={isFocusingThisSubject ? 'Pausar Pomodoro' : `Iniciar Pomodoro em ${subject.name}`}
            >
              {isFocusingThisSubject ? <><Pause size={13} />Pausar foco</> : <><Play size={13} />Focar matéria</>}
            </button>
            {topicTab === 'aulas' && activeVideo && (
              <button
                type="button"
                className={`btn sm${companion ? ' primary' : ''}`}
                onClick={openCompanionMenu}
                title="Abrir PDF ou Resumo ao lado da videoaula"
              >
                <Columns2 size={13} />
                {companion ? 'Material ao lado' : 'PDF/Resumo ao lado'}
              </button>
            )}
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
              <Mark ink={subject.ink} progress={topic.done ? 1 : (topicVideos.length ? watchedVideos / topicVideos.length : 0)}>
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
          <button role="tab" aria-selected={topicTab === 'aulas'} onClick={() => setTopicTab('aulas')}>
            <Video size={14} />
            <span>Videoaulas</span>
            <em className="num">{topicVideos.length ? `${watchedVideos}/${topicVideos.length}` : '0'}</em>
          </button>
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

      {/* ==================== ABA: VIDEOAULAS ==================== */}
      {topicTab === 'aulas' && (
        <div className="class-body">
          <div className={`class-stage-grid${activeCompanion ? ' split' : ''}`}>
            <div className="class-video-col">
              {activeVideo ? (
                <VideoPlayer
                  key={activeVideo.id}
                  video={activeVideo}
                  onUpdate={(patch) => updateVideo(activeVideo.id, patch)}
                  onOpenExternal={() => {
                    if (activeVideo.kind === 'local') bridge.videoOpenExternal(activeVideo.source);
                    else bridge.external(activeVideo.url || `https://www.youtube.com/watch?v=${activeVideo.source}`);
                  }}
                  onOpenInBrowser={() => {
                    if (activeVideo.kind !== 'youtube') return;
                    const url = activeVideo.url || `https://www.youtube.com/watch?v=${activeVideo.source}`;
                    const w = useWeb.getState();
                    w.open(url, { title: activeVideo.title });
                    go('web');
                  }}
                />
              ) : (
                <div className="class-empty-player">
                  <Film size={24} />
                  <h3>Nenhuma videoaula neste assunto ainda</h3>
                  <p>Adicione arquivos de vídeo baixados no seu computador (MP4, MKV, WebM…) ou cole links/playlists do YouTube.</p>
                  <div className="class-add-row">
                    <button type="button" className="btn primary" onClick={handlePickVideos}><Upload size={14} />Vídeo do PC</button>
                    <button type="button" className="btn" onClick={handlePickVideoFolder}><FolderOpen size={14} />Pasta de vídeos</button>
                    <button type="button" className="btn" onClick={() => setYtModal(true)}><Link2 size={14} />YouTube</button>
                  </div>
                </div>
              )}

              {/* Lista de aulas do assunto */}
              <div className="class-playlist">
                <div className="sec-row" style={{ marginBottom: 10 }}>
                  <span className="class-sec-label">
                    Aulas deste assunto
                    {topicVideos.length > 0 && (
                      <small className="num"> · {watchedVideos} de {topicVideos.length} assistidas ({pct(watchedVideos, topicVideos.length)}%)</small>
                    )}
                  </span>
                  <div className="class-add-row">
                    <button type="button" className="btn sm" onClick={handlePickVideos} title="Escolher um ou mais vídeos no PC">
                      <Plus size={13} />Vídeo do PC
                    </button>
                    <button type="button" className="btn sm" onClick={handlePickVideoFolder} title="Importar todos os vídeos de uma pasta">
                      <FolderOpen size={13} />Pasta
                    </button>
                    <button type="button" className="btn sm" onClick={() => setYtModal(true)} title="Adicionar vídeo ou playlist do YouTube">
                      <Link2 size={13} />YouTube
                    </button>
                  </div>
                </div>

                {topicVideos.length > 0 && (
                  <div className="video-list">
                    {topicVideos.map((v, idx) => {
                      const isCurrent = activeVideo?.id === v.id;
                      const progressPct =
                        v.durationSec && v.positionSec
                          ? Math.min(100, Math.round((v.positionSec / v.durationSec) * 100))
                          : v.watched ? 100 : 0;
                      return (
                        <div key={v.id} className={`video-row${isCurrent ? ' on' : ''}${v.watched ? ' watched' : ''}`}>
                          <Check
                            on={v.watched}
                            onChange={(val) => updateVideo(v.id, { watched: val })}
                            ink={subject.ink}
                            round
                            label={`Marcar ${v.title} como assistida`}
                          />
                          <button
                            type="button"
                            className="video-row-main"
                            onClick={() => setActiveVideo(v.id)}
                          >
                            <span className="video-num num">{String(idx + 1).padStart(2, '0')}</span>
                            <span className="video-info">
                              <span className="video-title">{v.title}</span>
                              <span className="video-sub num">
                                <span>{v.kind === 'youtube' ? 'YouTube' : 'Vídeo local'}</span>
                                {v.positionSec && v.positionSec > 5 && !v.watched && (
                                  <span> · parou em {fmtSeconds(v.positionSec)}{v.durationSec ? ` / ${fmtSeconds(v.durationSec)}` : ''}</span>
                                )}
                                {v.watched && v.durationSec && <span> · {fmtSeconds(v.durationSec)}</span>}
                              </span>
                              {progressPct > 0 && progressPct < 100 && (
                                <span className="video-prog"><i style={{ width: `${progressPct}%` }} /></span>
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="icon-btn sm"
                            aria-label="Opções da videoaula"
                            onClick={(e) => {
                              videoMenu.open(e, [
                                { label: v.watched ? 'Desmarcar assistida' : 'Marcar como assistida', icon: <CheckIcon />, onClick: () => updateVideo(v.id, { watched: !v.watched }) },
                                { label: 'Renomear aula', icon: <Pencil />, onClick: () => setRenameVideo(v) },
                                ...(idx > 0 ? [{ label: 'Subir na lista', icon: <ArrowUp />, onClick: () => moveVideo(v.id, -1) }] : []),
                                ...(idx < topicVideos.length - 1 ? [{ label: 'Descer na lista', icon: <ArrowDown />, onClick: () => moveVideo(v.id, 1) }] : []),
                                'sep',
                                ...(v.kind === 'local' && bridge.native
                                  ? [
                                      { label: 'Abrir no player do Windows', icon: <ExternalLink />, onClick: () => bridge.videoOpenExternal(v.source) },
                                      { label: 'Mostrar na pasta', icon: <FolderOpen />, onClick: () => bridge.videoReveal(v.source) },
                                    ]
                                  : v.kind === 'youtube'
                                    ? [{ label: 'Abrir no YouTube', icon: <ExternalLink />, onClick: () => bridge.external(v.url || `https://www.youtube.com/watch?v=${v.source}`) }]
                                    : []),
                                'sep',
                                {
                                  label: 'Remover da lista',
                                  icon: <Trash2 />,
                                  danger: true,
                                  onClick: async () => {
                                    if (await ask(`Remover "${v.title}" deste assunto?`, { text: 'O arquivo original no seu computador não será apagado.', action: 'Remover aula', danger: true })) {
                                      removeVideo(v.id);
                                      notify('Videoaula removida.');
                                    }
                                  },
                                },
                              ]);
                            }}
                          >
                            <MoreHorizontal size={14} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Painel lateral opcional (PDF ou Resumo ao lado da videoaula) */}
            {activeCompanion && (
              <aside className={`class-companion${companionClosing ? ' closing' : ''}`}>
                {companionPdf && (
                  <PdfReader
                    key={companionPdf.id}
                    doc={companionPdf}
                    inBrowser
                    onCloseSplit={() => setCompanion(null)}
                  />
                )}
                {companionSummary && (
                  <SummaryReader
                    key={companionSummary.id}
                    summary={companionSummary}
                    subject={subjects.find((s) => s.id === companionSummary.subjectId)}
                    subjects={subjects}
                    inBrowser
                    onCloseSplit={() => setCompanion(null)}
                  />
                )}
              </aside>
            )}
          </div>
        </div>
      )}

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
          <Questions embedded scopeSubjectId={subject.id} scopeTopicId={topic.id} />
        </div>
      )}

      {/* ==================== ABA: FLASHCARDS ==================== */}
      {topicTab === 'flashcards' && (
        <div className="class-body">
          <Flashcards embedded scopeSubjectId={subject.id} scopeTopicId={topic.id} />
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

      {/* Modais */}
      {ytModal && (
        <AddYoutubeModal
          subjectId={subject.id}
          topicId={topic.id}
          onAdded={(firstId) => { if (firstId) setActiveVideo(firstId); setYtModal(false); }}
          onClose={() => setYtModal(false)}
        />
      )}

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

      {renameVideo && (
        <RenameVideoModal
          video={renameVideo}
          onSave={(title) => { updateVideo(renameVideo.id, { title }); setRenameVideo(null); }}
          onClose={() => setRenameVideo(null)}
        />
      )}

      {companionMenu.node}
      {videoMenu.node}
    </section>
  );
}

/* ==================== Player de Vídeo (Local & YouTube) ==================== */

function VideoPlayer({
  video,
  onUpdate,
  onOpenExternal,
  onOpenInBrowser,
}: {
  video: VideoLesson;
  onUpdate: (patch: Partial<VideoLesson>) => void;
  onOpenExternal: () => void;
  onOpenInBrowser: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastSavedRef = useRef<number>(video.positionSec || 0);
  const livePosRef = useRef<number>(video.positionSec || 0);
  const liveDurRef = useRef<number>(video.durationSec || 0);
  const endedRef = useRef<boolean>(false);
  const watchedRef = useRef<boolean>(video.watched);
  watchedRef.current = video.watched;

  const [rate, setRate] = useState<number>(loadSavedRate);
  const [missing, setMissing] = useState(false);
  const [playErr, setPlayErr] = useState(false);

  const streamUrl = video.kind === 'local' ? bridge.videoStreamUrl(video.source) : null;

  useEffect(() => {
    setMissing(false);
    setPlayErr(false);
    endedRef.current = false;
    livePosRef.current = video.positionSec || 0;
    liveDurRef.current = video.durationSec || 0;
    if (video.kind !== 'local') return;
    let alive = true;
    bridge.videoExists(video.source).then((ok) => {
      if (alive && !ok) setMissing(true);
    });
    return () => { alive = false; };
  }, [video.id, video.kind, video.source]);

  // Salva posição ao sair/trocar de aula sem sobrescrever reset de conclusão
  useEffect(() => {
    const id = video.id;
    const kind = video.kind;
    return () => {
      if (kind !== 'local' || endedRef.current) return;
      const pos = livePosRef.current;
      const dur = liveDurRef.current;
      if (pos > 2) {
        useStore.getState().updateVideo(id, {
          positionSec: Math.floor(pos),
          ...(dur > 0 ? { durationSec: Math.floor(dur) } : {}),
        });
      }
    };
  }, [video.id, video.kind]);

  const applyRate = (next: number) => {
    setRate(next);
    try { localStorage.setItem(VIDEO_RATE_KEY, String(next)); } catch {}
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  const seekBy = (delta: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(el.duration || Infinity, el.currentTime + delta));
  };

  if (video.kind === 'youtube') {
    const ytWatchUrl = video.url || `https://www.youtube.com/watch?v=${video.source}`;
    const ytEmbedUrl = `https://www.youtube-nocookie.com/embed/${video.source}?rel=0`;
    return (
      <div className="vp-wrap">
        <div className="vp-frame">
          {bridge.native ? (
            <webview
              key={video.source}
              className="vp-embed"
              src={ytWatchUrl}
              partition="persist:vertice-web"
              allowpopups
            />
          ) : (
            <iframe
              key={video.source}
              className="vp-embed"
              src={ytEmbedUrl}
              title={video.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
            />
          )}
        </div>
        <div className="vp-bar">
          <div className="vp-title-meta">
            <b>{video.title}</b>
            <span>YouTube</span>
          </div>
          <div className="vp-ctrls">
            <button
              type="button"
              className={`btn sm${video.watched ? ' primary' : ''}`}
              onClick={() => onUpdate({ watched: !video.watched })}
            >
              <CheckIcon size={13} />{video.watched ? 'Assistida' : 'Marcar assistida'}
            </button>
            <button type="button" className="btn sm" onClick={onOpenInBrowser} title="Abrir numa aba do Navegador">
              <Globe size={13} />Navegador
            </button>
            <button type="button" className="icon-btn sm" onClick={onOpenExternal} title="Abrir no navegador externo" aria-label="Abrir no navegador externo">
              <ExternalLink size={13} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="vp-wrap">
      <div className="vp-frame">
        {missing || !streamUrl ? (
          <div className="vp-fallback">
            <Film size={24} />
            <b>Arquivo de vídeo não encontrado</b>
            <p>
              {bridge.native
                ? 'O arquivo pode ter sido movido ou renomeado no computador.'
                : 'Na prévia do navegador, selecione o vídeo novamente para assistir.'}
            </p>
            <span className="vp-path">{video.source}</span>
          </div>
        ) : playErr ? (
          <div className="vp-fallback">
            <Film size={24} />
            <b>Codec não suportado no player interno</b>
            <p>Alguns arquivos .mkv/.avi usam áudio ou vídeo fora do padrão do navegador. Você pode abrir direto no player do Windows.</p>
            {bridge.native && (
              <button type="button" className="btn primary" onClick={onOpenExternal}>
                <ExternalLink size={14} />Abrir no player do Windows
              </button>
            )}
          </div>
        ) : (
          <video
            ref={videoRef}
            className="vp-video"
            src={streamUrl}
            controls
            playsInline
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              el.playbackRate = rate;
              const dur = Number.isFinite(el.duration) && el.duration > 0 ? Math.floor(el.duration) : undefined;
              if (dur && dur !== video.durationSec) onUpdate({ durationSec: dur });
              if (video.positionSec && video.positionSec > 5 && (!dur || video.positionSec < dur - 8)) {
                el.currentTime = video.positionSec;
              }
            }}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              const cur = Math.floor(el.currentTime);
              const dur = Number.isFinite(el.duration) && el.duration > 0 ? Math.floor(el.duration) : 0;
              livePosRef.current = cur;
              if (dur) liveDurRef.current = dur;
              if (cur > 0 && cur < (dur || Infinity) - 2) endedRef.current = false;
              if (Math.abs(cur - lastSavedRef.current) >= 4) {
                lastSavedRef.current = cur;
                const autoWatched = !watchedRef.current && dur > 30 && cur / dur >= 0.92;
                onUpdate({
                  positionSec: cur,
                  ...(dur ? { durationSec: dur } : {}),
                  ...(autoWatched ? { watched: true } : {}),
                });
              }
            }}
            onPause={(e) => {
              const el = e.currentTarget;
              const cur = Math.floor(el.currentTime);
              livePosRef.current = cur;
              if (cur > 2 && !endedRef.current) {
                lastSavedRef.current = cur;
                onUpdate({ positionSec: cur });
              }
            }}
            onEnded={() => {
              endedRef.current = true;
              livePosRef.current = 0;
              lastSavedRef.current = 0;
              onUpdate({ watched: true, positionSec: 0 });
            }}
            onError={() => setPlayErr(true)}
          />
        )}
      </div>
      <div className="vp-bar">
        <div className="vp-title-meta">
          <b>{video.title}</b>
          <span className="num">
            {video.durationSec ? fmtSeconds(video.durationSec) : 'Vídeo local'}
          </span>
        </div>
        <div className="vp-ctrls">
          {!missing && !playErr && streamUrl && (
            <>
              <button type="button" className="icon-btn sm" onClick={() => seekBy(-10)} title="Voltar 10s" aria-label="Voltar 10 segundos">
                <RotateCcw size={13} />
              </button>
              <button type="button" className="icon-btn sm" onClick={() => seekBy(10)} title="Avançar 10s" aria-label="Avançar 10 segundos">
                <RotateCw size={13} />
              </button>
              <div className="vp-speeds" role="group" aria-label="Velocidade de reprodução">
                {SPEEDS.map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    className={`num${rate === sp ? ' on' : ''}`}
                    onClick={() => applyRate(sp)}
                  >
                    {sp}×
                  </button>
                ))}
              </div>
            </>
          )}
          <button
            type="button"
            className={`btn sm${video.watched ? ' primary' : ''}`}
            onClick={() => onUpdate({ watched: !video.watched })}
          >
            <CheckIcon size={13} />{video.watched ? 'Assistida' : 'Concluir aula'}
          </button>
          {bridge.native && (
            <button type="button" className="icon-btn sm" onClick={onOpenExternal} title="Abrir no player do Windows" aria-label="Abrir no player do Windows">
              <ExternalLink size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ==================== Modais auxiliares ==================== */

function AddYoutubeModal({
  subjectId,
  topicId,
  onAdded,
  onClose,
}: {
  subjectId: string;
  topicId: string;
  onAdded: (firstId?: string) => void;
  onClose: () => void;
}) {
  const { addVideos, notify } = useStore.getState();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (close: () => void) => {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length || busy) return;
    setBusy(true);
    try {
      const toAdd: { subjectId: string; topicId: string; kind: 'youtube'; title: string; source: string; url: string }[] = [];
      const seen = new Set<string>();

      for (const line of lines) {
        const listId = parseYoutubePlaylistId(line);
        const videoId = parseYoutubeVideoId(line);
        if (listId && (!videoId || /\/playlist\b/i.test(line))) {
          const playlistItems = await bridge.youtubePlaylist(listId);
          if (playlistItems.length) {
            for (const it of playlistItems) {
              if (seen.has(it.videoId)) continue;
              seen.add(it.videoId);
              toAdd.push({
                subjectId,
                topicId,
                kind: 'youtube',
                title: it.title,
                source: it.videoId,
                url: `https://www.youtube.com/watch?v=${it.videoId}`,
              });
            }
            continue;
          }
        }
        if (videoId && !seen.has(videoId)) {
          seen.add(videoId);
          const metaTitle = await bridge.youtubeMeta(videoId);
          toAdd.push({
            subjectId,
            topicId,
            kind: 'youtube',
            title: metaTitle || `Aula YouTube (${videoId})`,
            source: videoId,
            url: `https://www.youtube.com/watch?v=${videoId}`,
          });
        }
      }

      if (!toAdd.length) {
        notify('Cole pelo menos um link válido de vídeo ou playlist do YouTube.');
        return;
      }
      const ids = addVideos(toAdd);
      if (ids.length) {
        notify(`${ids.length} ${ids.length === 1 ? 'aula do YouTube adicionada' : 'aulas do YouTube adicionadas'}.`);
        onAdded(ids[0]);
      } else {
        notify('Esses vídeos já estavam neste assunto.');
        close();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Adicionar videoaulas do YouTube"
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!text.trim() || busy} onClick={() => submit(close)}>
            {busy ? 'Buscando títulos…' : 'Adicionar aulas'}
          </button>
        </>
      )}
    >
      <div>
        <label className="label" htmlFor="yt-links">Links do YouTube (vídeo ou playlist)</label>
        <textarea
          id="yt-links"
          className="field"
          rows={5}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'Cole um ou mais links (um por linha):\nhttps://www.youtube.com/watch?v=...\nhttps://www.youtube.com/playlist?list=...'}
        />
        <p className="hint">Os títulos são preenchidos automaticamente. Playlists públicas são importadas inteiras na ordem.</p>
      </div>
    </Modal>
  );
}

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
        <select id="ex-pdf" className="field" value={pdfId} onChange={(e) => setPdfId(e.target.value)}>
          {pdfs.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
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

function RenameVideoModal({
  video,
  onSave,
  onClose,
}: {
  video: VideoLesson;
  onSave: (title: string) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(video.title);
  return (
    <Modal
      title="Renomear videoaula"
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!title.trim()} onClick={() => onSave(title.trim())}>Salvar nome</button>
        </>
      )}
    >
      <input
        className="field"
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && title.trim() && onSave(title.trim())}
      />
    </Modal>
  );
}
