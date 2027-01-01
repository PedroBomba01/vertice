import { Suspense, lazy, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft, Bookmark, Check, ChevronDown, ChevronUp, CircleHelp, Columns2, Copy, Crop, Eraser, FileText, FolderOpen, Globe, Highlighter, Layers, Library as LibraryIcon, Link2, Minus, Moon, MousePointer2, MoreHorizontal,
  NotebookText, Pause, PenLine, PenTool, Pencil, Play, Plus, Redo2, RotateCcw, Save, ScanSearch, Search, Sparkles, Trash2, Type, Undo2, X, Brush,
} from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist';
import { timerTotalElapsed, useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { HL_COLORS, PEN_COLORS, bakeNotes, loadPdf, pdfjs, smoothPath, type Note } from '../lib/pdf';
import { useWeb } from '../lib/web';
import { openAiWidget, startSnipToAi } from '../lib/aiWidget';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { startScreenSnip } from '../lib/snip';
import { fmtStopwatch, googleSearchUrl, inkHex, uid } from '../lib/util';
import type { PdfDoc, PdfExcerpt, TrashItem } from '../lib/types';
import { Empty, Modal, Select, inkVar, useMenu } from '../components/ui';
import { usePresence } from '../lib/motion';
import { ask } from '../lib/confirm';
import {
  hasOpenBlockingOverlay,
  hasOpenBlockingPopup,
  hasOpenFlashcardDrawer,
  isInsideFloatingPanel,
  isTextInputTarget,
} from '../lib/uiGuards';
import { resolvePdfStudyContext, type PdfDetectionHints } from '../lib/studyDetect';
import { getBindingLabel, matchesKeybinding } from '../lib/keybindings';
const Summaries = lazy(() => import('./Summaries'));

type Tool = 'select' | 'hl' | 'pen' | 'marker' | 'text' | 'eraser';
const GAP = 18;

function PdfToolbarTimer() {
  const timer = useStore((s) => s.timer);
  const now = useStore((s) => s.now);
  const { start, pause, go } = useStore.getState();
  const elapsed = timerTotalElapsed(timer, now);
  return (
    <div className={`pdf-bar-timer${timer.running ? ' running' : ''}`} role="group" aria-label="Cronômetro">
      <button
        type="button"
        className="pdf-bar-timer-time num"
        onClick={() => go('foco')}
        title="Abrir tela Foco"
      >
        <i className="pdf-bar-timer-dot" aria-hidden="true" />
        <span>{fmtStopwatch(elapsed)}</span>
      </button>
      <button
        type="button"
        className="pdf-bar-timer-play"
        onClick={() => (timer.running ? pause() : start())}
        aria-label={timer.running ? 'Pausar cronômetro' : 'Iniciar cronômetro'}
        title={timer.running ? 'Pausar cronômetro' : 'Iniciar cronômetro'}
      >
        {timer.running ? <Pause size={12} /> : <Play size={12} />}
      </button>
    </div>
  );
}

function PdfTabBar() {
  const openId = useStore((s) => s.pdfOpen);
  const splitId = useStore((s) => s.pdfSplit);
  const returnTopic = useStore((s) => s.returnTopic);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const openPdfIds = useStore((s) => s.data.openPdfIds) || [];
  const subjects = useStore((s) => s.data.subjects);
  const { openPdf, openPdfSplit, closePdfSplit, closePdfTab, movePdfTab, addPdfs, openLibrary, returnToTopic } = useStore.getState();
  const [dragTab, setDragTab] = useState<{ id: string; over: string | null; after: boolean } | null>(null);
  const [closingIds, setClosingIds] = useState<string[]>([]);
  const closeTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => () => {
    const pendingIds = Array.from(closeTimersRef.current.keys());
    closeTimersRef.current.forEach((t) => clearTimeout(t));
    closeTimersRef.current.clear();
    if (pendingIds.length) {
      const { closePdfTab: closeNow } = useStore.getState();
      for (const id of pendingIds) closeNow(id);
    }
  }, []);

  const requestCloseTab = useCallback((id: string) => {
    if (closeTimersRef.current.has(id)) return;
    setClosingIds((cur) => (cur.includes(id) ? cur : [...cur, id]));
    const t = setTimeout(() => {
      closeTimersRef.current.delete(id);
      setClosingIds((cur) => cur.filter((x) => x !== id));
      closePdfTab(id);
    }, 240);
    closeTimersRef.current.set(id, t);
  }, [closePdfTab]);

  const returnTopicTitle = useMemo(() => {
    if (!returnTopic) return null;
    const s = subjects.find((x) => x.id === returnTopic.subjectId);
    const t = s?.topics.find((x) => x.id === returnTopic.topicId);
    return t ? t.title : s?.name || null;
  }, [returnTopic, subjects]);

  const tabIds = useMemo(() => {
    const valid = openPdfIds.filter((id) => pdfs.some((p) => p.id === id));
    if (openId && !valid.includes(openId) && pdfs.some((p) => p.id === openId)) valid.push(openId);
    if (splitId && !valid.includes(splitId) && pdfs.some((p) => p.id === splitId)) valid.push(splitId);
    return valid;
  }, [openPdfIds, pdfs, openId, splitId]);

  const pick = async () => {
    const list = await bridge.pdfPick();
    if (!list.length) return;
    const ids = addPdfs(list);
    if (ids[0]) openPdf(ids[0]);
  };

  return (
    <div className="web-tabs pdf-tabs" role="tablist" aria-label="Abas de PDF">
      {returnTopicTitle && (
        <button
          type="button"
          className="web-tab pdf-return-tab"
          onClick={returnToTopic}
          title={`Voltar para o assunto: ${returnTopicTitle}`}
        >
          <ArrowLeft size={13} />
          <span className="tl">{returnTopicTitle}</span>
        </button>
      )}
      <div
        role="tab"
        aria-selected={openId === null}
        className={`web-tab pdf-lib-tab${openId === null ? ' on' : ''}`}
        onClick={() => openLibrary('arquivos')}
        title="Biblioteca de PDFs"
      >
        <LibraryIcon size={14} />
        <span className="tl">Biblioteca</span>
      </div>
      {tabIds.map((id) => {
        const p = pdfs.find((x) => x.id === id);
        if (!p) return null;
        const s = subjects.find((x) => x.id === p.subjectId);
        const activeLeft = openId === p.id;
        const activeRight = splitId === p.id;
        const active = activeLeft || activeRight;
        const isDragging = dragTab?.id === p.id;
        const isDropTarget = dragTab && dragTab.over === p.id && dragTab.id !== p.id;
        return (
          <div
            key={p.id}
            role="tab"
            aria-selected={active}
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('application/x-vertice-pdf-tab', p.id);
              setDragTab({ id: p.id, over: null, after: false });
            }}
            onDragOver={(e) => {
              if (!dragTab) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              const rect = e.currentTarget.getBoundingClientRect();
              const after = e.clientX > rect.left + rect.width / 2;
              if (dragTab.over !== p.id || dragTab.after !== after) {
                setDragTab({ id: dragTab.id, over: p.id, after });
              }
            }}
            onDrop={(e) => {
              if (!dragTab) return;
              e.preventDefault();
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const after = e.clientX > rect.left + rect.width / 2;
              movePdfTab(dragTab.id, p.id, after);
              setDragTab(null);
            }}
            onDragEnd={() => setDragTab(null)}
            className={`web-tab${activeLeft ? ' on' : ''}${activeRight ? ' on split-tab' : ''}${closingIds.includes(p.id) ? ' closing' : ''}${isDragging ? ' tab-dragging' : ''}${isDropTarget ? (dragTab.after ? ' tab-drop-right' : ' tab-drop-left') : ''}`}
            onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); requestCloseTab(p.id); } }}
            onClick={() => !closingIds.includes(p.id) && openPdf(p.id)}
            title={activeRight ? `${p.name} (aberto ao lado)` : `${p.name} — arraste para mover a aba`}
          >
            {s ? <i className="dot" style={inkVar(s.ink)} /> : <FileText size={14} />}
            <span className="tl">{p.name}</span>
            {openId && openId !== p.id && (
              <button
                className="x split-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  if (closingIds.includes(p.id)) return;
                  if (activeRight) closePdfSplit();
                  else openPdfSplit(p.id);
                }}
                aria-label={activeRight ? 'Fechar visualização lateral' : 'Abrir lado a lado'}
                title={activeRight ? 'Fechar visualização lateral' : 'Abrir ao lado do PDF atual'}
              >
                <Columns2 size={12} />
              </button>
            )}
            <button className="x" onClick={(e) => { e.stopPropagation(); requestCloseTab(p.id); }} aria-label="Fechar aba">
              <X size={12} />
            </button>
          </div>
        );
      })}
      <button className="web-new" onClick={pick} aria-label="Abrir PDF em nova aba" title="Abrir PDF em nova aba">
        <Plus size={15} />
      </button>
    </div>
  );
}

function fmtPageRange(start: number, end?: number) {
  return end && end > start ? `p. ${start}–${end}` : `p. ${start}`;
}

function LinkPdfModal({ doc, onClose }: { doc: PdfDoc; onClose: () => void }) {
  const subjects = useStore((s) => s.data.subjects);
  const liveDoc = useStore((s) => (s.data.pdfs || []).find((p) => p.id === doc.id)) || doc;
  const { updatePdf, removePdfExcerpt, openPdf, notify } = useStore.getState();
  const [subjectId, setSubjectId] = useState(liveDoc.subjectId || '');
  const [topicId, setTopicId] = useState(liveDoc.topicId || '');
  const subject = subjects.find((s) => s.id === subjectId);
  const excerpts = liveDoc.excerpts || [];

  const save = (close: () => void) => {
    updatePdf(liveDoc.id, {
      subjectId: subjectId || undefined,
      topicId: subjectId && topicId ? topicId : undefined,
    });
    notify(subjectId ? 'PDF vinculado à matéria.' : 'Vínculo removido do PDF.');
    close();
  };

  return (
    <Modal
      title="Vincular PDF a matéria"
      onClose={onClose}
      footer={(close) => (
        <>
          {liveDoc.subjectId && (
            <button
              className="btn ghost left"
              onClick={() => {
                updatePdf(liveDoc.id, { subjectId: undefined, topicId: undefined });
                notify('Vínculo removido.');
                close();
              }}
            >
              Desvincular
            </button>
          )}
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" onClick={() => save(close)}>Salvar vínculo</button>
        </>
      )}
    >
      <div>
        <span className="label">Arquivo</span>
        <div style={{ fontSize: 13.5, color: 'var(--text)' }}>{liveDoc.name}</div>
      </div>
      <div>
        <label className="label" htmlFor="pdf-link-subj">Matéria</label>
        <Select
          id="pdf-link-subj"
          value={subjectId}
          onChange={(val) => { setSubjectId(val); setTopicId(''); }}
          ariaLabel="Matéria"
          options={[
            { value: '', label: 'Sem matéria vinculada' },
            ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
          ]}
        />
      </div>
      {subject && (
        <div>
          <label className="label" htmlFor="pdf-link-top">Assunto / tópico único (opcional)</label>
          <Select
            id="pdf-link-top"
            value={topicId}
            onChange={setTopicId}
            ariaLabel="Assunto ou tópico único"
            options={[
              { value: '', label: 'Matéria inteira (geral)' },
              ...subject.topics.map((t) => ({ value: t.id, label: t.title, depth: t.level })),
            ]}
          />
          <p className="hint">Se este PDF for grande e cobrir vários assuntos, deixe em “Matéria inteira” e use o painel Trechos no leitor para vincular intervalos de páginas a cada assunto.</p>
        </div>
      )}
      {excerpts.length > 0 && (
        <div>
          <span className="label">Trechos vinculados ({excerpts.length})</span>
          <div className="modal-excerpts">
            {excerpts.map((ex) => {
              const s = subjects.find((x) => x.id === ex.subjectId);
              const t = s?.topics.find((x) => x.id === ex.topicId);
              return (
                <div key={ex.id} className="modal-excerpt-row">
                  <button
                    className="modal-excerpt-go"
                    onClick={() => { onClose(); openPdf(liveDoc.id, ex.startPage); }}
                    title={`Abrir na página ${ex.startPage}`}
                  >
                    {s && <i className="dot" style={inkVar(s.ink)} />}
                    <span className="t">{t?.title || 'Assunto'}{ex.label ? ` · ${ex.label}` : ''}</span>
                    <span className="pg num">{fmtPageRange(ex.startPage, ex.endPage)}</span>
                  </button>
                  <button
                    className="icon-btn sm"
                    onClick={() => removePdfExcerpt(liveDoc.id, ex.id)}
                    aria-label="Remover trecho"
                    title="Remover trecho"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}

function MaterialsTabs() {
  const materialsTab = useStore((s) => s.materialsTab);
  const pdfsCount = useStore((s) => (s.data.pdfs || []).length);
  const summariesCount = useStore((s) => (s.data.summaries || []).length);
  const trashCount = useStore((s) => (s.data.trash || []).length);
  const { setMaterialsTab } = useStore.getState();

  return (
    <div className="mat-tabs" role="tablist" aria-label="Abas de Materiais">
      <button
        type="button"
        role="tab"
        aria-selected={materialsTab === 'arquivos'}
        className={`mat-tab${materialsTab === 'arquivos' ? ' on' : ''}`}
        onClick={() => setMaterialsTab('arquivos')}
      >
        <FileText size={15} />
        <span>Arquivos</span>
        <span className="count num">{pdfsCount}</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={materialsTab === 'resumos'}
        className={`mat-tab${materialsTab === 'resumos' ? ' on' : ''}`}
        onClick={() => setMaterialsTab('resumos')}
      >
        <NotebookText size={15} />
        <span>Resumos</span>
        <span className="count num">{summariesCount}</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={materialsTab === 'lixeira'}
        className={`mat-tab${materialsTab === 'lixeira' ? ' on' : ''}`}
        onClick={() => setMaterialsTab('lixeira')}
      >
        <Trash2 size={15} />
        <span>Lixeira</span>
        {trashCount > 0 && <span className="count num">{trashCount}</span>}
      </button>
    </div>
  );
}

function fmtDeletedAt(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `Excluído hoje às ${hh}:${mm}`;
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `Excluído em ${dd}/${mo} às ${hh}:${mm}`;
}

export function TrashView({ tabsNode, embedded = false }: { tabsNode?: ReactNode; embedded?: boolean }) {
  const trashRaw = useStore((s) => s.data.trash) || [];
  const subjects = useStore((s) => s.data.subjects);
  const { restoreTrashItem, purgeTrashItem, emptyTrash, notify } = useStore.getState();

  const items = useMemo(
    () => [...trashRaw].sort((a, b) => b.deletedAt - a.deletedAt),
    [trashRaw],
  );

  const plainText = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  const labelFor = (it: TrashItem) => {
    if (it.kind === 'pdf') return { title: it.doc.name, kind: 'PDF', subjectId: it.doc.subjectId, icon: <FileText size={17} /> };
    if (it.kind === 'summary') return { title: it.summary.title, kind: 'Resumo', subjectId: it.summary.subjectId, icon: <NotebookText size={17} /> };
    if (it.kind === 'flashcard') {
      const text = plainText(it.card.front || '') || it.card.header?.trim() || 'Flashcard sem texto';
      const short = text.length > 120 ? `${text.slice(0, 120)}…` : text;
      return { title: short, kind: 'Flashcard', subjectId: it.card.subjectId, icon: <Layers size={17} /> };
    }
    if (it.kind === 'question') {
      const text = (it.question.stem || '').replace(/\s+/g, ' ').trim() || 'Questão sem enunciado';
      const short = text.length > 120 ? `${text.slice(0, 120)}…` : text;
      return { title: short, kind: 'Questão', subjectId: it.question.subjectId, icon: <CircleHelp size={17} /> };
    }
    return { title: it.essay.title || it.essay.theme, kind: 'Redação', subjectId: undefined, icon: <PenTool size={17} /> };
  };

  const handleRestore = (it: TrashItem) => {
    const ok = restoreTrashItem(it.id);
    if (!ok) return;
    if (it.kind === 'pdf') notify('PDF restaurado para Arquivos.');
    else if (it.kind === 'summary') notify('Resumo restaurado para Resumos.');
    else if (it.kind === 'flashcard') notify('Flashcard restaurado para Flashcards.');
    else if (it.kind === 'question') notify('Questão restaurada para Questões.');
    else notify('Redação restaurada para Redações.');
  };

  const handlePurge = async (it: TrashItem) => {
    const info = labelFor(it);
    const confirmed = await ask(`Excluir “${info.title}” permanentemente?`, {
      text: 'Não será possível recuperar este item depois de excluído da lixeira.',
      action: 'Excluir de vez',
      danger: true,
    });
    if (!confirmed) return;
    purgeTrashItem(it.id);
    notify('Item excluído permanentemente.');
  };

  const handleEmpty = async () => {
    if (!items.length) return;
    const confirmed = await ask('Esvaziar a lixeira?', {
      text: `Todos os ${items.length} ${items.length === 1 ? 'item será removido' : 'itens serão removidos'} permanentemente e não poderão ser recuperados.`,
      action: 'Esvaziar lixeira',
      danger: true,
    });
    if (!confirmed) return;
    emptyTrash();
    notify('Lixeira esvaziada.');
  };

  const inner = (
    <>
      {embedded ? (
        <div className="q-emb-bar">
          <div className="q-emb-meta">
            {items.length === 0
              ? 'Arquivos, resumos, redações, flashcards e questões excluídos ficam guardados aqui.'
              : `${items.length} ${items.length === 1 ? 'item na lixeira' : 'itens na lixeira'}`}
          </div>
          {items.length > 0 && (
            <div className="actions">
              <button className="btn sm danger" onClick={handleEmpty}>
                <Trash2 />Esvaziar lixeira
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="page-head">
            <div>
              <h1>Materiais</h1>
              <p>
                {items.length === 0
                  ? 'Arquivos, resumos, redações, flashcards e questões excluídos ficam guardados aqui para recuperação.'
                  : `${items.length} ${items.length === 1 ? 'item na lixeira' : 'itens na lixeira'}. Restaure o que apagou por engano ou exclua de vez.`}
              </p>
            </div>
            {items.length > 0 && (
              <div className="actions">
                <button className="btn danger" onClick={handleEmpty}>
                  <Trash2 />Esvaziar lixeira
                </button>
              </div>
            )}
          </div>
          {tabsNode}
        </>
      )}

      {items.length === 0 ? (
        <Empty
          icon={<Trash2 size={20} />}
          title="A lixeira está vazia"
          text="Quando você excluir um PDF, resumo, redação, flashcard ou questão, ele vem para cá antes de ser apagado de vez."
        />
      ) : (
        <div className="trash-list">
          {items.map((it) => {
            const info = labelFor(it);
            const subj = info.subjectId ? subjects.find((s) => s.id === info.subjectId) : undefined;
            return (
              <div key={it.id} className="trash-row">
                <span className="trash-ico">{info.icon}</span>
                <div className="trash-meta">
                  <span className="n">{info.title}</span>
                  <span className="d">
                    <span className="trash-kind">{info.kind}</span>
                    {subj && (
                      <span className="trash-subj">
                        <i className="dot" style={inkVar(subj.ink)} />
                        {subj.name}
                      </span>
                    )}
                    <span>{fmtDeletedAt(it.deletedAt)}</span>
                  </span>
                </div>
                <div className="trash-actions">
                  <button type="button" className="btn sm" onClick={() => handleRestore(it)}>
                    <RotateCcw size={13} />Restaurar
                  </button>
                  <button
                    type="button"
                    className="icon-btn sm"
                    onClick={() => handlePurge(it)}
                    title="Excluir permanentemente"
                    aria-label="Excluir permanentemente"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );

  if (embedded) return <div className="lib-embedded">{inner}</div>;
  return (
    <div className="pdf-shell">
      <main className="main">
        <div className="page">{inner}</div>
      </main>
    </div>
  );
}

export default function Pdfs() {
  const materialsTab = useStore((s) => s.materialsTab);
  const openId = useStore((s) => s.pdfOpen);
  const splitId = useStore((s) => s.pdfSplit);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const subjects = useStore((s) => s.data.subjects);
  const doc = pdfs.find((p) => p.id === openId);
  const splitDoc = splitId && splitId !== openId ? pdfs.find((p) => p.id === splitId) : undefined;
  const [activeSide, setActiveSide] = useState<'left' | 'right'>('left');

  useEffect(() => {
    if (materialsTab !== 'arquivos') return;
    const focusedDoc = splitDoc && activeSide === 'right' ? splitDoc : doc;
    if (!focusedDoc) return;
    const sid = resolvePdfStudyContext(focusedDoc, subjects).subjectId;
    if (sid) useStore.getState().reportStudySubject(sid);
  }, [materialsTab, doc, splitDoc, activeSide, subjects]);

  if (materialsTab === 'resumos') {
    return (
      <div className="pdf-shell">
        <main className="main">
          <Suspense fallback={<div className="page" />}>
            <Summaries tabsNode={<MaterialsTabs />} />
          </Suspense>
        </main>
      </div>
    );
  }

  if (materialsTab === 'lixeira') {
    return <TrashView tabsNode={<MaterialsTabs />} />;
  }

  if (!doc) return <PdfLibrary tabsNode={<MaterialsTabs />} />;

  return (
    <div className="reader-shell">
      <PdfTabBar />
      <div className={`reader-workspace${splitDoc ? ' is-split' : ''}`}>
        <PdfReader
          key={doc.id}
          doc={doc}
          side="left"
          isSplit={!!splitDoc}
          isFocused={!splitDoc || activeSide === 'left'}
          onFocus={() => setActiveSide('left')}
        />
        {splitDoc && (
          <PdfReader
            key={splitDoc.id}
            doc={splitDoc}
            side="right"
            isSplit
            isFocused={activeSide === 'right'}
            onFocus={() => setActiveSide('right')}
          />
        )}
      </div>
    </div>
  );
}

/* ================= biblioteca ================= */

export function PdfLibrary({ tabsNode, embedded = false }: { tabsNode?: ReactNode; embedded?: boolean }) {
  const pdfsRaw = useStore((s) => s.data.pdfs);
  const openPdfIds = useStore((s) => s.data.openPdfIds) || [];
  const subjects = useStore((s) => s.data.subjects);
  const { addPdfs, openPdf, openPdfSplit, openWebPdf, go, removePdf, notify } = useStore.getState();
  const [linking, setLinking] = useState<PdfDoc | null>(null);
  const menu = useMenu();
  const pdfs = useMemo(() => [...(pdfsRaw || [])].sort((a, b) => (b.openedAt || b.addedAt) - (a.openedAt || a.addedAt)), [pdfsRaw]);
  const hasTabs = openPdfIds.some((id) => (pdfsRaw || []).some((p) => p.id === id));

  const pick = async () => {
    const list = await bridge.pdfPick();
    if (!list.length) return;
    const ids = addPdfs(list);
    if (ids[0]) openPdf(ids[0]);
  };

  const openSideBySideWith = (p: PdfDoc) => {
    const firstOther = openPdfIds.find((id) => id !== p.id && pdfs.some((x) => x.id === id)) || pdfs.find((x) => x.id !== p.id)?.id;
    if (firstOther) {
      openPdf(firstOther);
      openPdfSplit(p.id);
    } else {
      openPdf(p.id);
    }
  };

  const more = (e: React.MouseEvent, p: PdfDoc) => menu.open(e, [
    { label: 'Abrir em aba', icon: <FileText />, onClick: () => openPdf(p.id) },
    { label: 'Abrir ao lado do navegador', icon: <Globe />, onClick: () => { openWebPdf(p.id); go('web'); } },
    ...(pdfs.length > 1 ? [{ label: 'Ver lado a lado com outro PDF', icon: <Columns2 />, onClick: () => openSideBySideWith(p) }] : []),
    { label: 'Vincular a matéria ou assunto…', icon: <Link2 />, onClick: () => setLinking(p) },
    ...(bridge.native ? [{ label: 'Mostrar na pasta', icon: <FolderOpen />, onClick: () => bridge.pdfReveal(p.path) }] : []),
    'sep',
    {
      label: 'Mover para a lixeira',
      icon: <Trash2 />,
      danger: true,
      onClick: () => {
        removePdf(p.id);
        notify('PDF enviado para a lixeira.');
      },
    },
  ]);

  const content = (
    <>
      {embedded ? (
        <div className="q-emb-bar">
          <div className="q-emb-meta num">
            <span><b>{pdfs.length}</b> {pdfs.length === 1 ? 'arquivo PDF' : 'arquivos PDF'}</span>
            {hasTabs && (
              <>
                <span className="sep">·</span>
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    const first = openPdfIds.find((id) => pdfs.some((p) => p.id === id));
                    if (first) openPdf(first);
                  }}
                >
                  Voltar às abas abertas ({openPdfIds.filter((id) => pdfs.some((p) => p.id === id)).length})
                </button>
              </>
            )}
          </div>
          <div className="actions">
            <button className="btn sm primary" onClick={pick}><Plus />Abrir PDF</button>
          </div>
        </div>
      ) : (
        <>
          <div className="page-head">
            <div><h1>Materiais</h1><p>Leia, marque e rabisque seus PDFs sem sair do Vértice. Arraste arquivos para a janela para abrir em abas.</p></div>
            <div className="actions">
              <button className="btn" onClick={() => useStore.getState().openLibrary('marcacoes')}><Highlighter />Marcações</button>
              <button className="btn primary" onClick={pick}><Plus />Abrir PDF</button>
            </div>
          </div>
          {tabsNode}
        </>
      )}
      {pdfs.length === 0 ? (
          <Empty icon={<FileText size={20} />} title="Nenhum PDF por aqui" text="Abra apostilas, leis secas e resumos. O Vértice lembra onde você parou em cada um.">
            <button className="btn" onClick={pick}><Plus />Abrir PDF</button>
          </Empty>
        ) : (
          <div className="pdf-list">
            {pdfs.map((p) => {
              const s = subjects.find((x) => x.id === p.subjectId);
              const tp = s?.topics.find((x) => x.id === p.topicId);
              const exCount = p.excerpts?.length || 0;
              const prog = p.pages ? p.lastPage / p.pages : 0;
              return (
                <div key={p.id} className="pdf-row" role="button" tabIndex={0} onClick={() => openPdf(p.id)} onKeyDown={(e) => e.key === 'Enter' && openPdf(p.id)} onContextMenu={(e) => more(e, p)}>
                  <span className="pdf-ico"><FileText size={18} /></span>
                  <span className="pdf-meta">
                    <span className="n">{p.name}</span>
                    <span className="d">{bridge.native ? p.path.replace(/[\\/][^\\/]+$/, '') : 'Aberto nesta prévia'}</span>
                  </span>
                  <button
                    className="pdf-link-chip"
                    onClick={(e) => { e.stopPropagation(); setLinking(p); }}
                    title={s ? `Vinculado a ${s.name}${tp ? ` · ${tp.title}` : ''}${exCount ? ` · ${exCount} ${exCount === 1 ? 'trecho' : 'trechos'}` : ''} (clique para alterar)` : 'Vincular a matéria ou assunto'}
                  >
                    {s ? (
                      <>
                        <i className="dot" style={inkVar(s.ink)} />
                        <span className="pdf-link-text">
                          {s.name}
                          {tp ? ` · ${tp.title}` : exCount ? ` · ${exCount} ${exCount === 1 ? 'trecho' : 'trechos'}` : ''}
                        </span>
                      </>
                    ) : exCount ? (
                      <>
                        <Bookmark size={13} />
                        <span>{exCount} {exCount === 1 ? 'trecho' : 'trechos'}</span>
                      </>
                    ) : (
                      <>
                        <Link2 size={13} />
                        <span>Vincular matéria</span>
                      </>
                    )}
                  </button>
                  <span className="pdf-prog">
                    <span className="num">{p.pages ? `Página ${p.lastPage} de ${p.pages}` : 'Não aberto'}</span>
                    <span className="bar"><i style={{ width: `${prog * 100}%` }} /></span>
                  </span>
                  <span className="faint num" style={{ fontSize: 12.5, minWidth: 90, textAlign: 'right' }}>{p.notes ? `${p.notes} ${p.notes === 1 ? 'marcação' : 'marcações'}` : ''}</span>
                  <button className="icon-btn sm" onClick={(e) => { e.stopPropagation(); more(e, p); }} aria-label="Opções"><MoreHorizontal /></button>
                </div>
              );
            })}
          </div>
        )}
        {linking && <LinkPdfModal doc={linking} onClose={() => setLinking(null)} />}
        {menu.node}
    </>
  );

  if (embedded) return <div className="lib-embedded">{content}</div>;
  return (
    <div className={hasTabs ? 'reader-shell' : 'pdf-shell'}>
      {hasTabs && <PdfTabBar />}
      <div className="main"><div className="page">{content}</div></div>
    </div>
  );
}

/* ================= leitor ================= */

interface Size { w: number; h: number }

interface PdfLink {
  id: string;
  rect: [number, number, number, number];
  dest?: unknown;
  action?: string;
  url?: string;
  targetPage?: number;
}

const cleanNotes = (list: Note[]): Note[] =>
  list
    .filter((n) => !(n.type === 'text' && !n.text.trim()))
    .map((n) => (n.type === 'hl' && Array.isArray(n.rects) && n.rects.length > 1 ? { ...n, rects: mergeRects(n.rects) } : n));

async function resolvePdfDest(pdf: PDFDocumentProxy, dest: unknown): Promise<{ page: number; y?: number } | null> {
  try {
    let arr: any[] | null = null;
    if (typeof dest === 'string') {
      arr = await pdf.getDestination(dest);
    } else if (Array.isArray(dest)) {
      arr = dest;
    }
    if (!arr || !arr.length) return null;
    const ref = arr[0];
    let pageIdx = -1;
    if (typeof ref === 'number') {
      pageIdx = ref;
    } else if (ref && typeof ref === 'object') {
      pageIdx = await pdf.getPageIndex(ref);
    }
    if (pageIdx < 0 || pageIdx >= pdf.numPages) return null;
    const kind = arr[1]?.name;
    let y: number | undefined;
    if (kind === 'XYZ' && typeof arr[3] === 'number') y = arr[3];
    else if ((kind === 'FitH' || kind === 'FitBH') && typeof arr[2] === 'number') y = arr[2];
    else if (kind === 'FitR' && typeof arr[5] === 'number') y = arr[5];
    return { page: pageIdx + 1, y };
  } catch {
    return null;
  }
}

export function PdfReader({
  doc,
  side = 'left',
  isSplit = false,
  isFocused = true,
  onFocus,
  onCloseSplit,
  inBrowser = false,
}: {
  doc: PdfDoc;
  side?: 'left' | 'right';
  isSplit?: boolean;
  isFocused?: boolean;
  onFocus?: () => void;
  onCloseSplit?: () => void;
  inBrowser?: boolean;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const keybindings = useStore((s) => s.data.settings.keybindings);
  const pdfJump = useStore((s) => s.pdfJump);
  const { openPdf, openWebPdf, closePdfSplit, updatePdf, relocatePdf, go, notify } = useStore.getState();
  const [linking, setLinking] = useState(false);
  const [excerptsOpen, setExcerptsOpen] = useState(false);
  const { mounted: excerptsMounted, closing: excerptsClosing } = usePresence(excerptsOpen, 175);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  const [sizes, setSizes] = useState<Size[]>([]);
  const [zoom, setZoom] = useState<number | 'fit'>(() => { try { const z = localStorage.getItem('vertice-pdf-zoom'); return z && z !== 'fit' ? Number(z) : 'fit'; } catch { return 'fit'; } });
  const [stageW, setStageW] = useState(900);
  const [notes, setNotes] = useState<Note[]>([]);
  const [tool, setTool] = useState<Tool>('select');
  const [hlColor, setHlColor] = useState(HL_COLORS[0]);
  const [penColor, setPenColor] = useState(PEN_COLORS[1]);
  const [penW, setPenW] = useState(1.6);
  const [page, setPage] = useState(Math.max(1, doc.lastPage || 1));
  const [jumpBack, setJumpBack] = useState<number[]>([]);
  const [night, setNight] = useState(() => { try { return localStorage.getItem('vertice-pdf-night') === '1'; } catch { return false; } });
  const [search, setSearch] = useState<{ open: boolean; q: string; hits: number[]; i: number }>({ open: false, q: '', hits: [], i: 0 });
  const { mounted: searchMounted, closing: searchClosing } = usePresence(search.open, 145);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const bytes = useRef<Uint8Array | null>(null);
  const hist = useRef<{ past: Note[][]; future: Note[][] }>({ past: [], future: [] });
  const stage = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastQ = useRef('');
  const lastJumpSeq = useRef(0);
  const viewports = useRef(new Map<number, PageViewport>());
  const texts = useRef(new Map<number, string>());
  const loaded = useRef(false);
  const loadGen = useRef(0);
  const menu = useMenu();
  const textCtxMenu = useMenu();
  const latest = useRef<{ notes: Note[]; dirty: boolean; page: number; pageDirty: boolean }>({ notes: [], dirty: false, page: Math.max(1, doc.lastPage || 1), pageDirty: false });
  const skipSaveRef = useRef(false);
  const targetPageRef = useRef<number>(Math.max(1, doc.lastPage || 1));
  const restored = useRef(false);
  const restoring = useRef(true);
  const pdfDetectCacheRef = useRef<{ docId: string; metaTitle?: string; metaSubject?: string; page1Text?: string; page1Headings?: string[] } | null>(null);

  // Detecta e reporta a matéria do PDF em foco (trecho da página atual, vínculo, nome/pasta ou metadados/texto do PDF)
  useEffect(() => {
    if (!isFocused || !subjects.length) return;
    const quick = resolvePdfStudyContext(doc, subjects, { page });
    if (quick.subjectId) {
      useStore.getState().reportStudySubject(quick.subjectId);
      return;
    }
    if (!pdf) return;

    let alive = true;
    const extractPageLines = async (pageNum: number): Promise<{ headings: string[]; text: string }> => {
      try {
        const pg = await pdf.getPage(pageNum);
        const tc = await pg.getTextContent();
        const items = (tc.items || []) as { str?: string; hasEOL?: boolean }[];
        const lines: string[] = [];
        let buf = '';
        for (let i = 0; i < items.length && lines.length < 40; i++) {
          const s = items[i]?.str || '';
          if (s) buf += (buf && !buf.endsWith(' ') && !s.startsWith(' ') ? ' ' : '') + s;
          if (items[i]?.hasEOL && buf.trim()) {
            lines.push(buf.trim());
            buf = '';
          }
        }
        if (buf.trim() && lines.length < 40) lines.push(buf.trim());
        const headings = lines.filter((l) => l.length >= 3 && l.length <= 120).slice(0, 6);
        return { headings, text: lines.join(' ').slice(0, 1500) };
      } catch {
        return { headings: [], text: '' };
      }
    };

    (async () => {
      let cached = pdfDetectCacheRef.current?.docId === doc.id ? pdfDetectCacheRef.current : null;
      if (!cached) {
        let metaTitle: string | undefined;
        let metaSubject: string | undefined;
        try {
          const meta = await pdf.getMetadata();
          const info = (meta?.info || {}) as Record<string, unknown>;
          if (typeof info.Title === 'string' && info.Title.trim()) metaTitle = info.Title.trim();
          if (typeof info.Subject === 'string' && info.Subject.trim()) metaSubject = info.Subject.trim();
        } catch {
          // ignora falha de metadados
        }
        const p1 = await extractPageLines(1);
        cached = {
          docId: doc.id,
          metaTitle,
          metaSubject,
          page1Text: p1.text,
          page1Headings: p1.headings,
        };
        pdfDetectCacheRef.current = cached;
      }
      if (!alive) return;

      const hints: PdfDetectionHints = {
        page,
        metaTitle: cached.metaTitle,
        metaSubject: cached.metaSubject,
        textHeadings: cached.page1Headings,
        pageText: cached.page1Text,
      };
      let res = resolvePdfStudyContext(doc, subjects, hints);
      if (!res.subjectId && page > 1 && page <= pdf.numPages) {
        const cur = await extractPageLines(page);
        if (!alive) return;
        res = resolvePdfStudyContext(doc, subjects, {
          ...hints,
          textHeadings: [...(cached.page1Headings || []), ...cur.headings],
          pageText: cur.text || cached.page1Text,
        });
      }
      if (alive && res.subjectId) {
        useStore.getState().reportStudySubject(res.subjectId);
      }
    })();

    return () => { alive = false; };
  }, [isFocused, doc, page, pdf, subjects]);

  /* carregar */
  const load = useCallback(async () => {
    const gen = ++loadGen.current;
    restored.current = false;
    restoring.current = true;
    const savedDoc = (useStore.getState().data.pdfs || []).find((x) => x.id === doc.id);
    targetPageRef.current = Math.max(1, savedDoc?.lastPage || latest.current.page || doc.lastPage || 1);
    setError(''); setPdf(null); loaded.current = false; lastQ.current = ''; setJumpBack([]);
    viewports.current.clear(); texts.current.clear();
    const r = await bridge.pdfRead(doc.path);
    if (gen !== loadGen.current) return;
    if (!r.ok) { setError(r.error); return; }
    bytes.current = r.data;
    try {
      const p = await loadPdf(r.data.slice());
      if (gen !== loadGen.current) { (p as any)?.loadingTask?.destroy?.(); return; }
      const first = (await p.getPage(1)).getViewport({ scale: 1 });
      if (gen !== loadGen.current) return;
      const clampedTarget = Math.max(1, Math.min(p.numPages, targetPageRef.current));
      targetPageRef.current = clampedTarget;
      latest.current.page = clampedTarget;
      latest.current.pageDirty = false;
      setPage(clampedTarget);
      setSizes(Array.from({ length: p.numPages }, () => ({ w: first.width, h: first.height })));
      setPdf(p);
      updatePdf(doc.id, { pages: p.numPages });
      // tamanhos reais de cada página, aos poucos
      (async () => {
        const all: Size[] = [];
        for (let i = 1; i <= p.numPages; i++) {
          if (gen !== loadGen.current) return;
          try {
            const vp = (await p.getPage(i)).getViewport({ scale: 1 });
            if (gen !== loadGen.current) return;
            all.push({ w: vp.width, h: vp.height });
            if (i % 40 === 0 || i === p.numPages) { const snap = [...all]; setSizes((prev) => prev.map((s, k) => snap[k] || s)); }
          } catch { return; }
        }
      })();
      const saved = await bridge.pdfNotesGet(doc.path);
      if (gen !== loadGen.current) return;
      const initialNotes = Array.isArray(saved) ? cleanNotes(saved) : [];
      latest.current.notes = initialNotes;
      latest.current.dirty = false;
      setNotes(initialNotes);
      hist.current = { past: [], future: [] };
      loaded.current = true;
    } catch (e: any) {
      if (gen !== loadGen.current) return;
      setError(e?.name === 'PasswordException' ? 'Este PDF tem senha. Abra-o num leitor que aceite senha e salve uma cópia sem proteção.' : 'Não foi possível abrir este arquivo como PDF.');
    }
  }, [doc.id, doc.path]);
  useEffect(() => { load(); return () => { loadGen.current++; }; }, [load]);
  useEffect(() => () => { (pdf as any)?.loadingTask?.destroy?.(); }, [pdf]);

  /* largura disponível */
  useLayoutEffect(() => {
    const el = stage.current; if (!el) return;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0) setStageW(el.clientWidth);
    });
    ro.observe(el);
    if (el.clientWidth > 0) setStageW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const maxW = useMemo(() => Math.max(...sizes.map((s) => s.w), 1), [sizes]);
  const scale = zoom === 'fit' ? Math.max(0.3, Math.min(3, (stageW - (isSplit ? 44 : 80)) / maxW)) : zoom;
  const tops = useMemo(() => { const t: number[] = []; let y = 24; for (const s of sizes) { t.push(y); y += s.h * scale + GAP; } t.push(y); return t; }, [sizes, scale]);

  const goTo = useCallback((n: number, smooth = false, pdfY?: number) => {
    if (!sizes.length) return;
    n = Math.max(1, Math.min(sizes.length, n));
    latest.current.page = n;
    latest.current.pageDirty = true;
    setPage(n);
    const pageH = sizes[n - 1]?.h ?? 0;
    const extra = pdfY !== undefined && pageH ? Math.max(0, Math.min(pageH * scale, (pageH - pdfY) * scale)) : 0;
    stage.current?.scrollTo({ top: Math.max(0, tops[n - 1] + extra - 12), behavior: smooth ? 'smooth' : 'auto' });
  }, [sizes, tops, scale]);

  // volta para a última página lida (ou pula para o trecho solicitado) sem deixar o scroll inicial em 0 sobrescrever
  useLayoutEffect(() => {
    if (!pdf || !sizes.length || restored.current) return;
    const el = stage.current;
    if (!el) return;
    const jump = useStore.getState().pdfJump;
    const matchesPane = inBrowser ? jump?.target === 'web' : jump?.target !== 'web';
    const useJump = !!(jump && matchesPane && jump.id === doc.id && jump.seq !== lastJumpSeq.current);
    if (useJump) {
      lastJumpSeq.current = jump.seq;
      latest.current.pageDirty = true;
    }
    const target = Math.max(1, Math.min(sizes.length, useJump ? jump.page : targetPageRef.current));
    const topPos = Math.max(0, (tops[target - 1] ?? 24) - 12);
    el.scrollTop = topPos;
    latest.current.page = target;
    setPage(target);
    restored.current = true;
    prevLayoutRef.current = { scale, page: target, top: tops[target - 1] ?? 24 };
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      if (stage.current) stage.current.scrollTop = Math.max(0, (tops[target - 1] ?? 24) - 12);
      raf2 = requestAnimationFrame(() => {
        restoring.current = false;
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [pdf, sizes.length, doc.id, inBrowser]);

  // pula para um trecho quando o PDF já está aberto
  useEffect(() => {
    if (!restored.current || !pdf || !sizes.length) return;
    const matchesPane = inBrowser ? pdfJump?.target === 'web' : pdfJump?.target !== 'web';
    if (pdfJump && matchesPane && pdfJump.id === doc.id && pdfJump.seq !== lastJumpSeq.current) {
      lastJumpSeq.current = pdfJump.seq;
      goTo(pdfJump.page, true);
    }
  }, [inBrowser, pdf, sizes.length, doc.id, pdfJump, goTo]);

  // mantém a página atual fixa quando o zoom/largura muda ou quando tamanhos reais das páginas terminam de carregar
  const prevLayoutRef = useRef<{ scale: number; page: number; top: number }>({ scale, page: 1, top: 24 });
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || !restored.current || !tops.length) {
      prevLayoutRef.current = { scale, page: latest.current.page, top: tops[Math.max(0, latest.current.page - 1)] ?? 24 };
      return;
    }
    const curPage = Math.max(1, Math.min(sizes.length, latest.current.page));
    const newTop = tops[curPage - 1] ?? 24;
    const prev = prevLayoutRef.current;
    if (Math.abs(prev.scale - scale) > 0.0005) {
      restoring.current = true;
      el.scrollTop = Math.max(0, newTop - 12);
      requestAnimationFrame(() => { restoring.current = false; });
    } else if (prev.page === curPage && Math.abs(newTop - prev.top) > 1) {
      restoring.current = true;
      el.scrollTop = Math.max(0, el.scrollTop + (newTop - prev.top));
      requestAnimationFrame(() => { restoring.current = false; });
    }
    prevLayoutRef.current = { scale, page: curPage, top: newTop };
  }, [scale, tops, sizes.length]);

  const onScroll = () => {
    if (restoring.current || !restored.current) return;
    const el = stage.current; if (!el || !tops.length) return;
    const y = el.scrollTop + el.clientHeight * 0.35;
    let lo = 0, hi = sizes.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tops[mid] <= y) lo = mid; else hi = mid - 1; }
    const nextPage = lo + 1;
    prevLayoutRef.current = { scale, page: nextPage, top: tops[lo] ?? 24 };
    if (nextPage !== latest.current.page) {
      latest.current.page = nextPage;
      latest.current.pageDirty = true;
      setPage(nextPage);
    }
  };
  useEffect(() => {
    if (!restored.current || restoring.current || !latest.current.pageDirty) return;
    const t = setTimeout(() => {
      updatePdf(doc.id, { lastPage: page });
      latest.current.pageDirty = false;
    }, 300);
    return () => clearTimeout(t);
  }, [page, doc.id]);

  /* navegação por links internos e externos do PDF */
  const handleNavigateLink = useCallback(async (link: PdfLink) => {
    if (link.url) {
      if (/^(https?:|mailto:)/i.test(link.url)) bridge.external(link.url);
      return;
    }
    if (link.action) {
      const cur = latest.current.page;
      if (link.action === 'FirstPage') { setJumpBack((h) => [...h.slice(-19), cur]); goTo(1, true); }
      else if (link.action === 'LastPage') { setJumpBack((h) => [...h.slice(-19), cur]); goTo(sizes.length, true); }
      else if (link.action === 'NextPage') goTo(cur + 1, true);
      else if (link.action === 'PrevPage') goTo(cur - 1, true);
      else if (link.action === 'GoBack') {
        setJumpBack((h) => {
          if (!h.length) return h;
          const prev = h[h.length - 1];
          goTo(prev, true);
          return h.slice(0, -1);
        });
      }
      return;
    }
    if (link.dest && pdf) {
      const res = await resolvePdfDest(pdf, link.dest);
      if (res) {
        const cur = latest.current.page;
        if (res.page !== cur) setJumpBack((h) => [...h.slice(-19), cur]);
        goTo(res.page, true, res.y);
      }
    }
  }, [pdf, sizes.length, goTo]);

  const goBackLink = useCallback(() => {
    setJumpBack((h) => {
      if (!h.length) return h;
      const prev = h[h.length - 1];
      goTo(prev, true);
      return h.slice(0, -1);
    });
  }, [goTo]);

  /* anotações: histórico e gravação */
  const applyMutation = useCallback((fn: (cur: Note[]) => Note[]) => {
    setNotes((cur) => {
      const next = fn(cur);
      if (next === cur) return cur;
      hist.current.past.push(cur);
      hist.current.future = [];
      if (hist.current.past.length > 200) hist.current.past.shift();
      latest.current.notes = next;
      return next;
    });
  }, []);

  const handleAddNote = useCallback((n: Note) => applyMutation((cur) => [...cur, n]), [applyMutation]);
  const handleRemoveNote = useCallback((id: string) => {
    setEditing((ed) => (ed === id ? null : ed));
    applyMutation((cur) => cur.filter((x) => x.id !== id));
  }, [applyMutation]);
  const handleUpdateNote = useCallback((id: string, p: Partial<Note>) => applyMutation((cur) => cur.map((x) => (x.id === id ? ({ ...x, ...p } as Note) : x))), [applyMutation]);

  // Atualiza texto em tempo real sem criar uma entrada de Ctrl+Z a cada letra
  const handleTextDraft = useCallback((id: string, text: string) => {
    setNotes((cur) => {
      const next = cur.map((x) => (x.id === id && x.type === 'text' ? { ...x, text } : x));
      latest.current.notes = next;
      return next;
    });
  }, []);

  const handleFinishText = useCallback((id: string, text: string) => {
    setNotes((cur) => {
      const next = !text.trim()
        ? cur.filter((x) => x.id !== id)
        : cur.map((x) => (x.id === id && x.type === 'text' ? { ...x, text } : x));
      latest.current.notes = next;
      return next;
    });
    setEditing((ed) => (ed === id ? null : ed));
  }, []);

  const undo = useCallback(() => {
    const h = hist.current;
    if (!h.past.length) return;
    setEditing(null);
    setNotes((cur) => {
      const prev = h.past.pop();
      if (!prev) return cur;
      h.future.push(cur);
      latest.current.notes = prev;
      return prev;
    });
  }, []);

  const redo = useCallback(() => {
    const h = hist.current;
    if (!h.future.length) return;
    setEditing(null);
    setNotes((cur) => {
      const next = h.future.pop();
      if (!next) return cur;
      h.past.push(cur);
      latest.current.notes = next;
      return next;
    });
  }, []);

  // Agrupa anotações por página para não re-renderizar todas as páginas a cada traço
  const notesByPage = useMemo(() => {
    const map = new Map<number, Note[]>();
    for (const n of notes) {
      const list = map.get(n.page);
      if (list) list.push(n);
      else map.set(n.page, [n]);
    }
    return map;
  }, [notes]);

  useEffect(() => {
    if (!loaded.current) return;
    if (skipSaveRef.current) {
      skipSaveRef.current = false;
      return;
    }
    latest.current.notes = notes; latest.current.dirty = true;
    const t = setTimeout(() => {
      const cleaned = cleanNotes(latest.current.notes);
      bridge.pdfNotesSet(doc.path, cleaned);
      updatePdf(doc.id, { notes: cleaned.length });
      latest.current.dirty = false;
    }, 350);
    return () => clearTimeout(t);
  }, [notes, doc.id, doc.path]);
  // Sincroniza anotações se outro painel (ex.: Marcações ou leitor principal) alterar este mesmo PDF
  useEffect(() => {
    if (!loaded.current || latest.current.dirty) return;
    let cancelled = false;
    bridge.pdfNotesGet(doc.path).then((saved) => {
      if (cancelled || latest.current.dirty || !Array.isArray(saved)) return;
      const next = cleanNotes(saved);
      if (JSON.stringify(next) !== JSON.stringify(cleanNotes(latest.current.notes))) {
        latest.current.notes = next;
        skipSaveRef.current = true;
        setNotes(next);
      }
    });
    return () => { cancelled = true; };
  }, [doc.notes, doc.path]);
  useEffect(() => { latest.current.page = page; }, [page]);
  // ao sair do leitor ou fechar o app, grava anotações e última página de forma síncrona
  useEffect(() => {
    const flush = () => {
      const l = latest.current;
      if (l.dirty) {
        const cleaned = cleanNotes(l.notes);
        bridge.pdfNotesSetSync(doc.path, cleaned);
        updatePdf(doc.id, { notes: cleaned.length });
        l.dirty = false;
      }
      if (restored.current && l.pageDirty && l.page >= 1) {
        updatePdf(doc.id, { lastPage: l.page });
        l.pageDirty = false;
      }
      bridge.saveSync(useStore.getState().data);
    };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [doc.id, doc.path]);
  useEffect(() => () => {
    const l = latest.current;
    if (l.dirty) {
      const cleaned = cleanNotes(l.notes);
      bridge.pdfNotesSet(doc.path, cleaned);
      updatePdf(doc.id, { notes: cleaned.length });
      l.dirty = false;
    }
    if (restored.current && l.pageDirty && l.page >= 1) {
      updatePdf(doc.id, { lastPage: l.page });
      l.pageDirty = false;
    }
  }, [doc.id, doc.path]);

  /* marca-texto a partir da seleção (salva também o texto destacado) */
  const highlightFromRange = (range: Range, fallbackText: string) => {
    const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
    const byPage = new Map<number, number[][]>();
    const pageElMap = new Map<number, HTMLElement>();
    const pagesEl = [...(stage.current?.querySelectorAll<HTMLElement>('.pdf-page') || [])];
    for (const r of rects) {
      const pe = pagesEl.find((p) => { const b = p.getBoundingClientRect(); return r.top + r.height / 2 >= b.top && r.top + r.height / 2 <= b.bottom && r.left + 1 >= b.left && r.right - 1 <= b.right; });
      if (!pe) continue;
      const n = Number(pe.dataset.page);
      const vp = viewports.current.get(n);
      if (!vp) continue;
      const b = pe.getBoundingClientRect();
      if (r.height > b.height * 0.2) continue; // ignora blocos que não são linha de texto
      const [x1, y1] = vp.convertToPdfPoint(r.left - b.left, r.top - b.top);
      const [x2, y2] = vp.convertToPdfPoint(r.right - b.left, r.bottom - b.top);
      const list = byPage.get(n) || [];
      list.push([x1, y1, x2, y2]);
      byPage.set(n, list);
      pageElMap.set(n, pe);
    }
    if (!byPage.size) return;
    const cleanFull = cleanPdfCopyText(fallbackText);
    const now = Date.now();
    const add: Note[] = [...byPage.entries()].map(([n, rs]) => {
      let piece = cleanFull;
      if (byPage.size > 1) {
        const pe = pageElMap.get(n);
        if (pe) {
          try {
            const sub = document.createRange();
            sub.selectNodeContents(pe);
            if (range.compareBoundaryPoints(Range.START_TO_START, sub) > 0) sub.setStart(range.startContainer, range.startOffset);
            if (range.compareBoundaryPoints(Range.END_TO_END, sub) < 0) sub.setEnd(range.endContainer, range.endOffset);
            const t = cleanPdfCopyText(sub.toString());
            if (t) piece = t;
          } catch {}
        }
      }
      return { id: uid(), type: 'hl', page: n, rects: mergeRects(rs), color: hlColor, text: piece || undefined, createdAt: now };
    });
    applyMutation((cur) => [...cur, ...add]);
  };

  // Ao trocar para caneta, marcador, texto ou borracha, limpa qualquer seleção de texto aberta
  useEffect(() => {
    if (tool !== 'select' && tool !== 'hl') {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && stage.current?.contains(sel.anchorNode)) {
        sel.removeAllRanges();
      }
    }
  }, [tool]);

  // Clicar com o botão esquerdo fora de um texto (margens, fundo da página ou entre linhas) desfaz a seleção
  const onStageMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('.textLayer span') || target.closest('input, textarea, select, button, a')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) {
      sel.removeAllRanges();
    }
  };

  const onMouseUp = (e: React.MouseEvent) => {
    if (e.button !== 0 || tool !== 'hl') return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    if (!stage.current?.contains(sel.anchorNode)) return;
    highlightFromRange(sel.getRangeAt(0), sel.toString());
    sel.removeAllRanges();
  };

  const onStageCopy = (e: React.ClipboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable)) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const anchorEl = sel.anchorNode?.nodeType === 1 ? (sel.anchorNode as Element) : sel.anchorNode?.parentElement;
    const focusEl = sel.focusNode?.nodeType === 1 ? (sel.focusNode as Element) : sel.focusNode?.parentElement;
    if (!stage.current?.contains(sel.anchorNode) || (!anchorEl?.closest('.textLayer') && !focusEl?.closest('.textLayer'))) return;
    const cleaned = cleanPdfCopyText(sel.toString());
    if (!cleaned) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', cleaned);
  };

  const pdfCardSource = () => ({ kind: 'pdf' as const, id: doc.id, page, title: doc.name });

  const createCardFromPdf = () => {
    const sel = window.getSelection();
    const raw = sel && sel.rangeCount && stage.current?.contains(sel.anchorNode) ? sel.toString() : '';
    const text = cleanPdfCopyText(raw);
    openFlashcardModal({
      front: text || undefined,
      aiSourceText: text || undefined,
      subjectId: doc.subjectId,
      topicId: doc.topicId,
      source: pdfCardSource(),
    });
  };

  const snipCardFromPdf = () => {
    startScreenSnip({
      hint: `Arraste no PDF (p. ${page}) para recortar o print do flashcard`,
      subjectId: doc.subjectId,
      topicId: doc.topicId,
      source: pdfCardSource(),
    });
  };

  const snipAiFromPdf = () => {
    startSnipToAi({
      hint: `Arraste no PDF (p. ${page}) para recortar o print para a IA`,
      title: doc.name,
      sourceLabel: `${doc.name} · p. ${page}`,
    });
  };

  const onStageContextMenu = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select')) return;
    const sel = window.getSelection();
    const raw = sel && sel.rangeCount && stage.current?.contains(sel.anchorNode) ? sel.toString() : '';
    const text = cleanPdfCopyText(raw);
    e.preventDefault();
    e.stopPropagation();

    if (!text) {
      textCtxMenu.open(e, [
        {
          label: 'Perguntar à IA',
          icon: <Sparkles />,
          tone: 'fire',
          onClick: () => {
            openAiWidget({
              text: '',
              title: doc.name,
              sourceLabel: `${doc.name} · p. ${page}`,
            });
          },
        },
        {
          label: 'Recortar print para IA',
          icon: <Crop />,
          tone: 'fire',
          onClick: snipAiFromPdf,
        },
        {
          label: 'Procurar em cards',
          icon: <ScanSearch />,
          tone: 'amber',
          onClick: () => useStore.getState().searchFlashcards(''),
        },
        {
          label: 'Criar flashcard',
          icon: <Layers />,
          tone: 'amber',
          onClick: createCardFromPdf,
        },
        {
          label: 'Recortar print para flashcard',
          icon: <Crop />,
          tone: 'water',
          onClick: snipCardFromPdf,
        },
      ]);
      return;
    }

    const short = text.length > 36 ? `${text.slice(0, 36)}…` : text;
    textCtxMenu.open(e, [
      {
        label: 'Copiar',
        icon: <Copy />,
        shortcut: 'Ctrl+C',
        onClick: () => {
          navigator.clipboard?.writeText(text).catch(() => {});
          notify('Texto copiado.');
        },
      },
      'sep',
      {
        label: 'Perguntar à IA',
        icon: <Sparkles />,
        tone: 'fire',
        onClick: () => {
          openAiWidget({
            text,
            title: doc.name,
            sourceLabel: `${doc.name} · p. ${page}`,
          });
        },
      },
      {
        label: 'Recortar print para IA',
        icon: <Crop />,
        tone: 'fire',
        onClick: snipAiFromPdf,
      },
      {
        label: 'Procurar em cards',
        icon: <ScanSearch />,
        tone: 'amber',
        onClick: () => useStore.getState().searchFlashcards(text),
      },
      {
        label: 'Criar flashcard',
        icon: <Layers />,
        tone: 'amber',
        onClick: () => {
          openFlashcardModal({
            front: text,
            aiSourceText: text,
            subjectId: doc.subjectId,
            topicId: doc.topicId,
            source: pdfCardSource(),
          });
        },
      },
      {
        label: 'Recortar print para flashcard',
        icon: <Crop />,
        tone: 'water',
        onClick: snipCardFromPdf,
      },
      'sep',
      {
        label: 'Pesquisar no Google',
        icon: <Search />,
        onClick: () => {
          useWeb.getState().open(googleSearchUrl(text), { title: `Google · ${short}` });
          if (!inBrowser) {
            openWebPdf(doc.id, page);
            go('web');
          }
        },
      },
    ]);
  };

  const setZoomSaved = useCallback((z: number | 'fit') => { setZoom(z); try { localStorage.setItem('vertice-pdf-zoom', String(z)); } catch {} }, []);
  const zoomBy = useCallback((f: number) => setZoomSaved(Math.round(Math.max(0.4, Math.min(4, scale * f)) * 100) / 100), [scale, setZoomSaved]);
  const onWheel = (e: React.WheelEvent) => { if (e.ctrlKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.08 : 1 / 1.08); } };

  /* atalhos de teclado */
  useEffect(() => {
    if (!isFocused) return;
    const k = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.kb-row.recording, .kb-capture-pad.recording')) return;
      if (hasOpenBlockingOverlay() || hasOpenBlockingPopup() || hasOpenFlashcardDrawer()) return;
      const target = e.target as HTMLElement | null;
      if (isInsideFloatingPanel(target)) return;
      const typing = isTextInputTarget(target);
      const hasMod = Boolean(e.ctrlKey || e.metaKey || e.altKey);
      const isFn = /^F([1-9]|1[0-2])$/i.test(e.key);
      const allowWhenTyping = hasMod || isFn;

      if (!typing && matchesKeybinding('pdf:undo', e, keybindings)) { e.preventDefault(); undo(); return; }
      if (!typing && matchesKeybinding('pdf:redo', e, keybindings)) { e.preventDefault(); redo(); return; }
      if ((!typing || allowWhenTyping) && matchesKeybinding('pdf:search', e, keybindings)) {
        e.preventDefault();
        setSearch((s) => ({ ...s, open: true }));
        setTimeout(() => searchInputRef.current?.select());
        return;
      }
      if ((!typing || allowWhenTyping) && matchesKeybinding('pdf:zoom-in', e, keybindings)) { e.preventDefault(); zoomBy(1.15); return; }
      if ((!typing || allowWhenTyping) && matchesKeybinding('pdf:zoom-out', e, keybindings)) { e.preventDefault(); zoomBy(1 / 1.15); return; }
      if ((!typing || allowWhenTyping) && matchesKeybinding('pdf:zoom-fit', e, keybindings)) { e.preventDefault(); setZoomSaved('fit'); return; }
      if ((!typing || allowWhenTyping) && matchesKeybinding('pdf:toggle-night', e, keybindings)) {
        e.preventDefault();
        setNight((v) => {
          const next = !v;
          try { localStorage.setItem('vertice-pdf-night', next ? '1' : '0'); } catch {}
          return next;
        });
        return;
      }
      if ((!typing || allowWhenTyping) && matchesKeybinding('pdf:toggle-excerpts', e, keybindings)) {
        e.preventDefault();
        setExcerptsOpen((v) => !v);
        return;
      }
      if (!typing && matchesKeybinding('pdf:prev-page', e, keybindings)) { e.preventDefault(); goTo(latest.current.page - 1, true); return; }
      if (!typing && matchesKeybinding('pdf:next-page', e, keybindings)) { e.preventDefault(); goTo(latest.current.page + 1, true); return; }

      if (!typing || allowWhenTyping) {
        if (matchesKeybinding('pdf:tool-select', e, keybindings)) { e.preventDefault(); setTool('select'); return; }
        if (matchesKeybinding('pdf:tool-hl', e, keybindings)) { e.preventDefault(); setTool('hl'); return; }
        if (matchesKeybinding('pdf:tool-marker', e, keybindings)) { e.preventDefault(); setTool('marker'); return; }
        if (matchesKeybinding('pdf:tool-pen', e, keybindings)) { e.preventDefault(); setTool('pen'); return; }
        if (matchesKeybinding('pdf:tool-text', e, keybindings)) { e.preventDefault(); setTool('text'); return; }
        if (matchesKeybinding('pdf:tool-eraser', e, keybindings)) { e.preventDefault(); setTool('eraser'); return; }
      }
      if (!typing && !hasMod && e.key === 'Escape') { setTool('select'); setEditing(null); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [isFocused, keybindings, undo, redo, zoomBy, setZoomSaved, goTo]);

  /* busca */
  const runSearch = async (q: string) => {
    if (!pdf || !q.trim()) { setSearch((s) => ({ ...s, q, hits: [], i: 0 })); return; }
    const nq = fold(q);
    const hits: number[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      let t = texts.current.get(i);
      if (t === undefined) {
        const tc = await (await pdf.getPage(i)).getTextContent();
        t = fold(tc.items.map((it: any) => it.str || '').join(' '));
        texts.current.set(i, t);
      }
      if (t.includes(nq)) hits.push(i);
    }
    const i = Math.max(0, hits.findIndex((h) => h >= page));
    setSearch((s) => ({ ...s, q, hits, i }));
    if (hits.length) goTo(hits[i]);
  };
  const stepSearch = (d: 1 | -1) => setSearch((s) => {
    if (!s.hits.length) return s;
    const i = (s.i + d + s.hits.length) % s.hits.length;
    goTo(s.hits[i]);
    return { ...s, i };
  });

  /* gravar no PDF */
  const save = async (mode: 'overwrite' | 'copy') => {
    if (!bytes.current) return;
    if (editing) setEditing(null);
    const toSave = cleanNotes(latest.current.notes);
    if (!toSave.length) { notify('Não há marcações para gravar.'); return; }
    if (mode === 'overwrite' && !(await ask('Gravar marcações no PDF original?', { text: 'Elas passam a fazer parte do arquivo e aparecem em qualquer leitor, mas não poderão mais ser apagadas no Vértice. Uma cópia do original fica guardada na pasta de dados do app.', action: 'Gravar no PDF' }))) return;
    setSaving(true);
    try {
      const out = await bakeNotes(bytes.current, toSave);
      const r = await bridge.pdfSave({ path: doc.path, data: out, mode });
      if (r.ok) {
        if (mode === 'overwrite') {
          targetPageRef.current = latest.current.page;
          await bridge.pdfNotesSet(doc.path, []);
          updatePdf(doc.id, { notes: 0, lastPage: latest.current.page });
          restored.current = false;
          await load();
          notify('Marcações gravadas no PDF.');
        } else notify('Cópia anotada salva.');
      } else if (!r.canceled) notify(r.error || 'Não foi possível salvar.');
    } catch (e) {
      notify('Não foi possível gravar neste PDF.');
    }
    setSaving(false);
  };

  const kbHint = (id: string) => getBindingLabel(id, keybindings);
  const tipWithKb = (base: string, id: string) => {
    const k = kbHint(id);
    return k ? `${base} (${k})` : base;
  };
  const toolBtn = (t: Tool, icon: React.ReactNode, label: string, kbId: string) => (
    <button className={`tool${tool === t ? ' on' : ''}`} onClick={() => setTool(t)} title={tipWithKb(label, kbId)} aria-pressed={tool === t} aria-label={label}>{icon}</button>
  );
  const colors = tool === 'hl' || tool === 'marker' ? HL_COLORS : PEN_COLORS;
  const color = tool === 'hl' || tool === 'marker' ? hlColor : penColor;
  const handlePickColor = (c: string) => {
    if (tool === 'hl' || tool === 'marker') setHlColor(c);
    else {
      setPenColor(c);
      if (editing) handleUpdateNote(editing, { color: c });
    }
  };

  const linkedSubj = subjects.find((s) => s.id === doc.subjectId);
  const linkedTopic = linkedSubj?.topics.find((t) => t.id === doc.topicId);
  const excerptsCount = doc.excerpts?.length || 0;

  return (
    <div className={`reader-pane${isFocused && isSplit ? ' focused' : ''}`} onMouseDown={onFocus}>
      <div className="reader-bar">
        {isSplit && (
          <span className="split-doc-title" title={doc.name}>
            {linkedSubj ? <i className="dot" style={inkVar(linkedSubj.ink)} /> : <FileText size={13} />}
            <span>{doc.name}</span>
          </span>
        )}
        <div className="tools" role="toolbar" aria-label="Ferramentas">
          {toolBtn('select', <MousePointer2 />, 'Selecionar texto e abrir links', 'pdf:tool-select')}
          {toolBtn('hl', <Highlighter />, 'Marca-texto no texto', 'pdf:tool-hl')}
          {toolBtn('marker', <Brush />, 'Marca-texto livre', 'pdf:tool-marker')}
          {toolBtn('pen', <PenLine />, 'Caneta', 'pdf:tool-pen')}
          {toolBtn('text', <Type />, 'Texto', 'pdf:tool-text')}
          {toolBtn('eraser', <Eraser />, 'Borracha', 'pdf:tool-eraser')}
        </div>
        {(tool === 'hl' || tool === 'marker' || tool === 'pen' || tool === 'text') && (
          <div className="tools colors">
            {colors.map((c) => (
              <button
                key={c}
                className={`cdot${color === c ? ' on' : ''}`}
                style={{ background: c }}
                onMouseDown={(e) => { if (editing) e.preventDefault(); }}
                onClick={() => handlePickColor(c)}
                aria-label={`Cor ${c}`}
              />
            ))}
            {tool === 'pen' && <span className="widths">{[1, 1.6, 3].map((w) => <button key={w} className={`wdot${penW === w ? ' on' : ''}`} onClick={() => setPenW(w)} aria-label={`Espessura ${w}`}><i style={{ width: w * 2.6 + 2, height: w * 2.6 + 2 }} /></button>)}</span>}
          </div>
        )}
        <div className="tools">
          <button className="tool" onClick={undo} disabled={!hist.current.past.length} title={tipWithKb('Desfazer', 'pdf:undo')} aria-label="Desfazer"><Undo2 /></button>
          <button className="tool" onClick={redo} disabled={!hist.current.future.length} title={tipWithKb('Refazer', 'pdf:redo')} aria-label="Refazer"><Redo2 /></button>
        </div>

        <button
          className="pdf-link-chip"
          onClick={() => setLinking(true)}
          title={linkedSubj ? `Vinculado a ${linkedSubj.name}${linkedTopic ? ` · ${linkedTopic.title}` : ''} (clique para alterar)` : 'Vincular este PDF a uma matéria ou assunto'}
        >
          {linkedSubj ? (
            <>
              <i className="dot" style={inkVar(linkedSubj.ink)} />
              <span className="pdf-link-text">{linkedSubj.name}{linkedTopic ? ` · ${linkedTopic.title}` : ''}</span>
            </>
          ) : (
            <>
              <Link2 size={13} />
              <span>{isSplit ? 'Matéria' : 'Vincular matéria'}</span>
            </>
          )}
        </button>

        <button
          className={`pdf-link-chip${excerptsOpen ? ' on' : ''}`}
          onClick={() => setExcerptsOpen((v) => !v)}
          title={tipWithKb('Vincular trechos (intervalos de páginas) deste PDF a assuntos da matéria', 'pdf:toggle-excerpts')}
          aria-pressed={excerptsOpen}
        >
          <Bookmark size={13} />
          <span>Trechos{excerptsCount ? ` (${excerptsCount})` : ''}</span>
        </button>

        <div className="reader-right">
          {jumpBack.length > 0 && (
            <button className="pdf-back-btn" onClick={goBackLink} title={`Voltar para a página ${jumpBack[jumpBack.length - 1]}`}>
              <ArrowLeft size={13} />
              <span className="num">p. {jumpBack[jumpBack.length - 1]}</span>
            </button>
          )}
          {searchMounted ? (
            <div className={`pdf-search${searchClosing ? ' closing' : ''}`}>
              <Search size={14} />
              <input ref={searchInputRef} autoFocus placeholder="Buscar no PDF" value={search.q} onChange={(e) => setSearch((s) => ({ ...s, q: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') { if (search.hits.length && fold(search.q) === lastQ.current) stepSearch(e.shiftKey ? -1 : 1); else { lastQ.current = fold(search.q); runSearch(search.q); } } if (e.key === 'Escape') setSearch({ open: false, q: '', hits: [], i: 0 }); }} />
              <span className="faint num">{search.hits.length ? `${search.i + 1}/${search.hits.length} pág.` : search.q && lastQ.current === fold(search.q) ? 'nada' : ''}</span>
              <button className="icon-btn sm" onClick={() => stepSearch(-1)} aria-label="Anterior"><ChevronUp /></button>
              <button className="icon-btn sm" onClick={() => stepSearch(1)} aria-label="Próximo"><ChevronDown /></button>
              <button className="icon-btn sm" onClick={() => setSearch({ open: false, q: '', hits: [], i: 0 })} aria-label="Fechar busca"><X /></button>
            </div>
          ) : <button className="tool" onClick={() => setSearch((s) => ({ ...s, open: true }))} title={tipWithKb('Buscar', 'pdf:search')} aria-label="Buscar"><Search /></button>}
          {!inBrowser && (
            <button
              className="tool"
              onClick={() => go('web')}
              title="Abrir navegador"
              aria-label="Abrir navegador"
            >
              <Globe />
            </button>
          )}
          <button className={`tool${night ? ' on' : ''}`} onClick={() => { setNight(!night); try { localStorage.setItem('vertice-pdf-night', night ? '0' : '1'); } catch {} }} title={tipWithKb('Páginas escuras', 'pdf:toggle-night')} aria-label="Páginas escuras" aria-pressed={night}><Moon /></button>
          <span className="zoom">
            <button className="tool" onClick={() => zoomBy(1 / 1.15)} title={tipWithKb('Diminuir zoom', 'pdf:zoom-out')} aria-label="Diminuir zoom"><Minus /></button>
            <button className="zv num" onClick={() => setZoomSaved('fit')} title={tipWithKb('Ajustar à largura', 'pdf:zoom-fit')}>{zoom === 'fit' ? 'Largura' : `${Math.round(scale * 100)}%`}</button>
            <button className="tool" onClick={() => zoomBy(1.15)} title={tipWithKb('Aumentar zoom', 'pdf:zoom-in')} aria-label="Aumentar zoom"><Plus /></button>
          </span>
          <PageInput page={page} total={sizes.length} onGo={(n) => goTo(n)} />
          {!isSplit && !inBrowser && <PdfToolbarTimer />}
          <button className="btn" disabled={saving || !pdf} onClick={(e) => menu.open(e, [
            { label: 'Gravar no PDF original', icon: <Save />, onClick: () => save('overwrite') },
            { label: 'Salvar cópia anotada', icon: <FileText />, onClick: () => save('copy') },
          ])}><Save />{saving ? 'Gravando…' : isSplit ? '' : 'Salvar'}</button>
          {(onCloseSplit || (isSplit && side === 'right')) && (
            <button className="tool" onClick={() => (onCloseSplit ? onCloseSplit() : closePdfSplit())} title={inBrowser ? 'Fechar PDF lateral' : 'Fechar 2º PDF'} aria-label={inBrowser ? 'Fechar PDF lateral' : 'Fechar 2º PDF'}>
              <X />
            </button>
          )}
        </div>
      </div>

      <div className={`reader-body${excerptsMounted ? ' with-excerpts' : ''}${isSplit ? ' split-body' : ''}`}>
        {excerptsMounted && (
          <ExcerptsPanel
            doc={doc}
            currentPage={page}
            totalPages={sizes.length || doc.pages || 1}
            closing={excerptsClosing}
            onGo={(p) => goTo(p, true)}
            onClose={() => setExcerptsOpen(false)}
          />
        )}
        <div ref={stage} className={`pdf-stage tool-${tool}${night ? ' night' : ''}`} onScroll={onScroll} onMouseDown={onStageMouseDown} onMouseUp={onMouseUp} onCopy={onStageCopy} onContextMenu={onStageContextMenu} onWheel={onWheel}>
          {error ? (
            <div className="pdf-error">
              <h3>Não deu para abrir</h3>
              <p>{error}</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                {bridge.native && (
                  <button
                    className="btn primary"
                    onClick={async () => {
                      const picked = await bridge.pdfPick();
                      if (!picked.length) return;
                      const ok = await relocatePdf(doc.id, picked[0].path);
                      if (ok) {
                        notify('Arquivo localizado. Anotações preservadas.');
                      } else {
                        notify('Não foi possível atualizar o caminho deste PDF.');
                      }
                    }}
                  >
                    <FolderOpen size={14} />Localizar arquivo
                  </button>
                )}
                <button className="btn" onClick={() => (onCloseSplit ? onCloseSplit() : side === 'right' ? closePdfSplit() : openPdf(null))}>
                  {inBrowser ? 'Fechar PDF' : 'Voltar para Materiais'}
                </button>
              </div>
            </div>
          ) : !pdf ? <div className="pdf-error"><span className="spin" /></div> : (
            <div className="pdf-pages" style={{ height: tops[tops.length - 1] + 24 }}>
              {sizes.map((s, i) => {
                const pNotes = notesByPage.get(i + 1) || EMPTY_NOTES;
                const pageEditing = editing && pNotes.some((n) => n.id === editing) ? editing : null;
                return (
                  <PdfPage key={i} n={i + 1} pdf={pdf} size={s} scale={scale} top={tops[i]}
                    pageNotes={pNotes} tool={tool} penColor={penColor} penW={penW} hlColor={hlColor} query={search.hits.includes(i + 1) ? search.q : ''}
                    editing={pageEditing} hasEditing={editing !== null} setEditing={setEditing}
                    viewports={viewports.current}
                    onAdd={handleAddNote}
                    onRemove={handleRemoveNote}
                    onUpdate={handleUpdateNote}
                    onTextDraft={handleTextDraft}
                    onFinishText={handleFinishText}
                    onNavigateLink={handleNavigateLink}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
      {linking && <LinkPdfModal doc={doc} onClose={() => setLinking(false)} />}
      {menu.node}
      {textCtxMenu.node}
    </div>
  );
}
const EMPTY_NOTES: Note[] = [];

function ExcerptsPanel({
  doc,
  currentPage,
  totalPages,
  closing,
  onGo,
  onClose,
}: {
  doc: PdfDoc;
  currentPage: number;
  totalPages: number;
  closing?: boolean;
  onGo: (page: number) => void;
  onClose: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const { addPdfExcerpt, updatePdfExcerpt, removePdfExcerpt, notify } = useStore.getState();
  const excerpts = doc.excerpts || [];

  const defaultSubj = doc.subjectId && subjects.some((s) => s.id === doc.subjectId)
    ? doc.subjectId
    : (subjects[0]?.id || '');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState(defaultSubj);
  const [topicId, setTopicId] = useState('');
  const [startStr, setStartStr] = useState(String(currentPage));
  const [endStr, setEndStr] = useState('');
  const [label, setLabel] = useState('');
  const [startTouched, setStartTouched] = useState(false);

  // Acompanha a página atual no campo "De" enquanto o usuário não digitou manualmente e não está editando
  useEffect(() => {
    if (!editingId && !startTouched) setStartStr(String(currentPage));
  }, [currentPage, editingId, startTouched]);

  useEffect(() => {
    if (!subjectId && defaultSubj) setSubjectId(defaultSubj);
  }, [defaultSubj, subjectId]);

  const subject = subjects.find((s) => s.id === subjectId);
  const topics = subject?.topics || [];

  const resetForm = () => {
    setEditingId(null);
    setSubjectId(defaultSubj);
    setTopicId('');
    setStartStr(String(currentPage));
    setEndStr('');
    setLabel('');
    setStartTouched(false);
  };

  const startEdit = (ex: PdfExcerpt) => {
    setEditingId(ex.id);
    setSubjectId(ex.subjectId);
    setTopicId(ex.topicId);
    setStartStr(String(ex.startPage));
    setEndStr(ex.endPage ? String(ex.endPage) : '');
    setLabel(ex.label || '');
    setStartTouched(true);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectId || !topicId) return;
    const startPage = Math.max(1, Math.min(totalPages, Number(startStr) || currentPage));
    const parsedEnd = endStr.trim() ? Math.max(startPage, Math.min(totalPages, Number(endStr) || startPage)) : undefined;
    if (editingId) {
      updatePdfExcerpt(doc.id, editingId, { subjectId, topicId, startPage, endPage: parsedEnd, label: label.trim() || undefined });
      notify('Trecho atualizado.');
    } else {
      addPdfExcerpt(doc.id, { subjectId, topicId, startPage, endPage: parsedEnd, label: label.trim() || undefined });
      notify(`Trecho (${fmtPageRange(startPage, parsedEnd)}) vinculado ao assunto.`);
    }
    resetForm();
  };

  return (
    <aside className={`excerpts-panel${closing ? ' closing' : ''}`} aria-label="Trechos vinculados">
      <div className="excerpts-head">
        <div>
          <h3>Trechos do PDF</h3>
          <p>Vincule páginas a assuntos sem recortar o arquivo.</p>
        </div>
        <button className="icon-btn sm" onClick={onClose} aria-label="Fechar painel de trechos"><X size={15} /></button>
      </div>

      {subjects.length === 0 ? (
        <div className="excerpts-empty">
          <p>Crie matérias e tópicos na aba Edital para vincular trechos deste PDF.</p>
        </div>
      ) : (
        <form className="excerpts-form" onSubmit={submit}>
          <div>
            <label className="label" htmlFor={`ex-subj-${doc.id}`}>Matéria</label>
            <Select
              id={`ex-subj-${doc.id}`}
              value={subjectId}
              onChange={(val) => { setSubjectId(val); setTopicId(''); }}
              ariaLabel="Matéria"
              options={subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) }))}
            />
          </div>

          <div>
            <label className="label" htmlFor={`ex-topic-${doc.id}`}>Assunto</label>
            <Select
              id={`ex-topic-${doc.id}`}
              value={topicId}
              onChange={setTopicId}
              ariaLabel="Assunto"
              placeholder="Escolha o assunto…"
              options={[
                { value: '', label: 'Escolha o assunto…' },
                ...topics.map((t) => ({ value: t.id, label: t.title, depth: t.level })),
              ]}
            />
            {topics.length === 0 && <p className="hint">Esta matéria ainda não tem assuntos cadastrados.</p>}
          </div>

          <div className="excerpts-pages-row">
            <div>
              <div className="excerpts-pg-lbl">
                <label className="label" htmlFor={`ex-start-${doc.id}`}>Pág. inicial</label>
                <button type="button" className="ex-now" onClick={() => { setStartStr(String(currentPage)); setStartTouched(true); }} title="Usar página atual">
                  atual ({currentPage})
                </button>
              </div>
              <input
                id={`ex-start-${doc.id}`}
                className="field num"
                inputMode="numeric"
                value={startStr}
                onChange={(e) => { setStartStr(e.target.value.replace(/\D/g, '')); setStartTouched(true); }}
                placeholder={String(currentPage)}
              />
            </div>
            <div>
              <div className="excerpts-pg-lbl">
                <label className="label" htmlFor={`ex-end-${doc.id}`}>Pág. final</label>
                <button type="button" className="ex-now" onClick={() => setEndStr(String(currentPage))} title="Usar página atual como fim">
                  atual ({currentPage})
                </button>
              </div>
              <input
                id={`ex-end-${doc.id}`}
                className="field num"
                inputMode="numeric"
                value={endStr}
                onChange={(e) => setEndStr(e.target.value.replace(/\D/g, ''))}
                placeholder="opcional"
              />
            </div>
          </div>

          <div>
            <label className="label" htmlFor={`ex-lbl-${doc.id}`}>Rótulo (opcional)</label>
            <input
              id={`ex-lbl-${doc.id}`}
              className="field"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Ex.: Teoria, Resumo, Questões"
            />
          </div>

          <div className="excerpts-actions">
            {editingId && (
              <button type="button" className="btn ghost" onClick={resetForm}>Cancelar</button>
            )}
            <button type="submit" className="btn primary" disabled={!subjectId || !topicId}>
              {editingId ? 'Salvar trecho' : 'Vincular trecho'}
            </button>
          </div>
        </form>
      )}

      <div className="excerpts-list">
        {excerpts.length === 0 ? (
          <p className="excerpts-none">Nenhum trecho vinculado ainda. Navegue até o início de um assunto e vincule acima.</p>
        ) : (
          excerpts.map((ex) => {
            const s = subjects.find((x) => x.id === ex.subjectId);
            const t = s?.topics.find((x) => x.id === ex.topicId);
            const active = currentPage >= ex.startPage && currentPage <= (ex.endPage ?? ex.startPage);
            return (
              <div key={ex.id} className={`excerpt-item${active ? ' active' : ''}${editingId === ex.id ? ' editing' : ''}`}>
                <button className="excerpt-go" onClick={() => onGo(ex.startPage)} title={`Ir para ${fmtPageRange(ex.startPage, ex.endPage)}`}>
                  <span className="excerpt-top">
                    {s && <i className="dot" style={inkVar(s.ink)} />}
                    <span className="excerpt-topic">{t?.title || 'Assunto'}</span>
                    <span className="excerpt-pg num">{fmtPageRange(ex.startPage, ex.endPage)}</span>
                  </span>
                  {(ex.label || (s && s.id !== doc.subjectId)) && (
                    <span className="excerpt-sub">
                      {s && s.id !== doc.subjectId ? s.name : ''}
                      {s && s.id !== doc.subjectId && ex.label ? ' · ' : ''}
                      {ex.label || ''}
                    </span>
                  )}
                </button>
                <div className="excerpt-row-btns">
                  <button className="icon-btn sm" onClick={() => startEdit(ex)} aria-label="Editar trecho" title="Editar trecho"><Pencil size={12} /></button>
                  <button className="icon-btn sm" onClick={() => { if (editingId === ex.id) resetForm(); removePdfExcerpt(doc.id, ex.id); }} aria-label="Remover trecho" title="Remover trecho"><Trash2 size={12} /></button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

function PageInput({ page, total, onGo }: { page: number; total: number; onGo: (n: number) => void }) {
  const [v, setV] = useState(String(page));
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (!focus) setV(String(page)); }, [page, focus]);
  return (
    <span className="page-input num">
      <input value={v} onFocus={(e) => { setFocus(true); e.target.select(); }} onBlur={() => setFocus(false)} onChange={(e) => setV(e.target.value.replace(/\D/g, ''))}
        onKeyDown={(e) => { if (e.key === 'Enter') { onGo(Number(v) || 1); (e.target as HTMLInputElement).blur(); } }} aria-label="Página" />
      <span className="faint">/ {total}</span>
    </span>
  );
}

/* ================= nota de texto no PDF ================= */

type TextNote = Extract<Note, { type: 'text' }>;

function PdfTextNote({
  note,
  lx,
  ly,
  pageW,
  pageH,
  scale,
  isEd,
  tool,
  onStartEdit,
  onDraft,
  onFinish,
  onUpdate,
  onRemove,
}: {
  note: TextNote;
  lx: number;
  ly: number;
  pageW: number;
  pageH: number;
  scale: number;
  isEd: boolean;
  tool: Tool;
  onStartEdit: () => void;
  onDraft: (text: string) => void;
  onFinish: (text: string) => void;
  onUpdate: (patch: Partial<TextNote>) => void;
  onRemove: () => void;
}) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [val, setVal] = useState(note.text);
  const valRef = useRef(note.text);
  const doneRef = useRef(false);

  useEffect(() => {
    if (isEd) {
      setVal(note.text);
      valRef.current = note.text;
      doneRef.current = false;
    }
  }, [isEd]);

  const resize = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    const lines = el.value.split('\n');
    el.rows = Math.max(1, lines.length);
    el.style.width = '0px';
    const maxW = Math.max(140, pageW - lx - 12);
    el.style.width = `${Math.min(maxW, Math.max(140, el.scrollWidth + 10))}px`;
  }, [pageW, lx]);

  useLayoutEffect(() => {
    if (isEd && taRef.current) {
      resize(taRef.current);
      taRef.current.focus();
      const len = taRef.current.value.length;
      taRef.current.setSelectionRange(len, len);
    }
  }, [isEd, scale, note.size, resize]);

  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onFinish(valRef.current);
  }, [onFinish]);

  // Garante que nunca perca o texto se o componente desmontar durante a edição
  useEffect(() => {
    if (!isEd) return;
    return () => {
      if (!doneRef.current) {
        doneRef.current = true;
        onFinish(valRef.current);
      }
    };
  }, [isEd, onFinish]);

  const fontSize = note.size * scale;

  if (!isEd) {
    if (!note.text.trim()) return null;
    return (
      <div
        className={`pdf-text${tool === 'eraser' ? ' erasable' : ''}`}
        style={{ left: lx, top: ly, fontSize, color: note.color }}
        onPointerDown={(e) => {
          if (tool === 'eraser') { e.stopPropagation(); onRemove(); }
          else if (tool === 'text' || tool === 'select') { e.stopPropagation(); onStartEdit(); }
        }}
        title={tool === 'eraser' ? 'Clique para apagar' : 'Clique para editar texto'}
      >
        {note.text}
      </div>
    );
  }

  const placeBarAbove = ly > 44 && ly + fontSize * 2.5 > pageH - 44;
  const shiftLeft = lx > pageW - 210 ? Math.max(0, lx - (pageW - 210)) : 0;

  return (
    <div
      ref={wrapRef}
      className="pdf-text-wrap"
      style={{ left: lx, top: ly }}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && wrapRef.current?.contains(next)) return;
        finish();
      }}
    >
      <textarea
        ref={taRef}
        className="pdf-text editing"
        style={{ fontSize, color: note.color }}
        value={val}
        placeholder="Digite o texto…"
        rows={Math.max(1, val.split('\n').length)}
        onChange={(e) => {
          const nextVal = e.target.value;
          setVal(nextVal);
          valRef.current = nextVal;
          onDraft(nextVal);
          resize(e.target);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
            e.preventDefault();
            finish();
          }
        }}
      />
      <div
        className={`pdf-text-bar${placeBarAbove ? ' above' : ''}`}
        style={shiftLeft ? { transform: `translateX(-${shiftLeft}px)` } : undefined}
        onMouseDown={(e) => e.preventDefault()}
      >
        <button
          type="button"
          className="pdf-tb-btn"
          onClick={() => onUpdate({ size: Math.max(8, note.size - 2) })}
          title="Diminuir fonte"
          aria-label="Diminuir fonte"
        >
          A−
        </button>
        <button
          type="button"
          className="pdf-tb-btn"
          onClick={() => onUpdate({ size: Math.min(32, note.size + 2) })}
          title="Aumentar fonte"
          aria-label="Aumentar fonte"
        >
          A+
        </button>
        <button
          type="button"
          className="pdf-tb-btn danger"
          onClick={() => { doneRef.current = true; onRemove(); }}
          title="Apagar texto"
          aria-label="Apagar texto"
        >
          <Trash2 size={12} />
        </button>
        <button
          type="button"
          className="pdf-tb-save"
          onClick={finish}
          title="Salvar texto (Ctrl+Enter)"
        >
          <Check size={12} />
          <span>Concluir</span>
        </button>
      </div>
    </div>
  );
}

/* ================= página ================= */

interface PageProps {
  n: number; pdf: PDFDocumentProxy; size: Size; scale: number; top: number;
  pageNotes: Note[]; tool: Tool; penColor: string; penW: number; hlColor: string; query: string;
  editing: string | null; hasEditing: boolean; setEditing: (id: string | null) => void;
  viewports: Map<number, PageViewport>;
  onAdd: (n: Note) => void; onRemove: (id: string) => void; onUpdate: (id: string, p: Partial<Note>) => void;
  onTextDraft: (id: string, text: string) => void;
  onFinishText: (id: string, text: string) => void;
  onNavigateLink: (link: PdfLink) => void;
}

const PdfPage = memo(function PdfPage(props: PageProps) {
  const { n, pdf, size, scale, top, tool, query, pageNotes: mine } = props;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textDiv = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [vp, setVp] = useState<PageViewport | null>(null);
  const [links, setLinks] = useState<PdfLink[]>([]);
  const pageRef = useRef<PDFPageProxy | null>(null);
  const [draft, setDraftState] = useState<number[] | null>(null);
  const draftRef = useRef<number[] | null>(null);
  const setDraft = (d: number[] | null) => { draftRef.current = d; setDraftState(d); };

  useEffect(() => {
    const el = box.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: el.closest('.pdf-stage'), rootMargin: '1200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // desenha a página quando está perto da tela; libera a memória quando sai
  useEffect(() => {
    if (!near) {
      const c = canvas.current;
      if (c) { c.width = 0; c.height = 0; }
      if (textDiv.current) textDiv.current.replaceChildren();
      setLinks([]);
      return;
    }
    let cancelled = false;
    let task: any = null;
    let tl: any = null;
    (async () => {
      const page = pageRef.current ?? (pageRef.current = await pdf.getPage(n));
      if (cancelled) return;
      const v = page.getViewport({ scale });
      props.viewports.set(n, v);
      setVp(v);
      const c = canvas.current!;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.floor(v.width * dpr); c.height = Math.floor(v.height * dpr);
      c.style.width = `${v.width}px`; c.style.height = `${v.height}px`;
      task = page.render({ canvas: c, viewport: v, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      try { await task.promise; } catch { return; }
      if (cancelled || !textDiv.current) return;
      textDiv.current.replaceChildren();
      tl = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: textDiv.current, viewport: v });
      try { await tl.render(); } catch {}
      if (cancelled) return;
      markHits(textDiv.current, query);

      // Carrega links (sumário, referências internas e URLs externas)
      try {
        const annots = await page.getAnnotations({ intent: 'display' });
        if (cancelled) return;
        const found: PdfLink[] = [];
        for (let idx = 0; idx < annots.length; idx++) {
          const a = annots[idx];
          if (a?.subtype !== 'Link' || !Array.isArray(a.rect) || a.rect.length < 4) continue;
          const rawUrl = typeof a.url === 'string' && a.url ? a.url : typeof a.unsafeUrl === 'string' && a.unsafeUrl ? a.unsafeUrl : undefined;
          const safeUrl = rawUrl && /^(https?:|mailto:)/i.test(rawUrl) ? rawUrl : undefined;
          if (!a.dest && !a.action && !safeUrl) continue;
          found.push({
            id: String(a.id || `${n}-${idx}`),
            rect: [a.rect[0], a.rect[1], a.rect[2], a.rect[3]],
            dest: a.dest,
            action: typeof a.action === 'string' ? a.action : undefined,
            url: safeUrl,
          });
        }
        setLinks(found);

        // Pré-resolve o número da página destino para exibir no tooltip ao passar o mouse
        if (found.some((l) => l.dest)) {
          const resolved = await Promise.all(found.map(async (l) => {
            if (!l.dest) return l;
            const res = await resolvePdfDest(pdf, l.dest);
            return res ? { ...l, targetPage: res.page } : l;
          }));
          if (!cancelled) setLinks(resolved);
        }
      } catch {}
    })();
    return () => { cancelled = true; task?.cancel?.(); tl?.cancel?.(); };
  }, [near, scale, pdf, n]);

  useEffect(() => { if (textDiv.current) markHits(textDiv.current, query); }, [query]);

  const toV = (x: number, y: number) => (vp ? vp.convertToViewportPoint(x, y) : [0, 0]);

  /* caneta, marcador e texto */
  const drawing = tool === 'pen' || tool === 'marker';
  const local = (e: React.PointerEvent) => { const b = box.current!.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const down = (e: React.PointerEvent) => {
    if (!vp || e.button !== 0) return;
    if (drawing) { try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch {} setDraft(local(e)); }
    if (tool === 'text') {
      if (props.hasEditing) {
        // Clicar fora enquanto edita apenas conclui e salva o texto atual
        (document.activeElement as HTMLElement | null)?.blur?.();
        return;
      }
      const [lx, ly] = local(e);
      const [x, y] = vp.convertToPdfPoint(lx, ly - 4);
      const id = uid();
      props.onAdd({ id, type: 'text', page: n, x, y, text: '', size: 11, color: props.penColor });
      props.setEditing(id);
      e.preventDefault();
    }
  };
  const move = (e: React.PointerEvent) => {
    const d = draftRef.current;
    if (!d) return;
    const [x, y] = local(e);
    const lx = d[d.length - 2], ly = d[d.length - 1];
    if (Math.hypot(x - lx, y - ly) > 1.5) setDraft([...d, x, y]);
  };
  const up = () => {
    const draft = draftRef.current;
    if (!draft || !vp) { setDraft(null); return; }
    const pts: number[] = [];
    for (let i = 0; i < draft.length; i += 2) { const [x, y] = vp.convertToPdfPoint(draft[i], draft[i + 1]); pts.push(+x.toFixed(2), +y.toFixed(2)); }
    const marker = tool === 'marker';
    props.onAdd({ id: uid(), type: 'ink', page: n, pts, color: marker ? props.hlColor : props.penColor, width: marker ? 11 : props.penW, alpha: marker ? 0.45 : 1 });
    setDraft(null);
  };
  const erase = (id: string) => (e: React.PointerEvent) => { if (tool === 'eraser' && (e.buttons === 1 || e.type === 'pointerdown')) props.onRemove(id); };

  return (
    <div ref={box} className="pdf-page" data-page={n}
      style={{ top, width: size.w * scale, height: size.h * scale, ['--total-scale-factor' as any]: scale, ['--scale-round-x' as any]: '1px', ['--scale-round-y' as any]: '1px' }}>
      <canvas ref={canvas} className="pdf-canvas" />
      <div ref={textDiv} className="textLayer" />
      {vp && links.length > 0 && (
        <div className="pdf-links" aria-label="Links da página">
          {links.map((link) => {
            const [vx1, vy1] = toV(link.rect[0], link.rect[1]);
            const [vx2, vy2] = toV(link.rect[2], link.rect[3]);
            const left = Math.min(vx1, vx2);
            const t = Math.min(vy1, vy2);
            const width = Math.abs(vx2 - vx1);
            const height = Math.abs(vy2 - vy1);
            if (width < 2 || height < 2) return null;
            const title = link.url
              ? link.url
              : link.targetPage
                ? `Ir para página ${link.targetPage}`
                : link.action === 'FirstPage'
                  ? 'Ir para primeira página'
                  : link.action === 'LastPage'
                    ? 'Ir para última página'
                    : 'Abrir link do documento';
            return (
              <a
                key={link.id}
                className="pdf-link"
                href={link.url || '#'}
                style={{ left, top: t, width, height }}
                title={title}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  props.onNavigateLink(link);
                }}
              />
            );
          })}
        </div>
      )}
      {vp && (
        <svg className={`pdf-ink${drawing || tool === 'text' ? ' capture' : ''}`} width={vp.width} height={vp.height}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDraft(null)}>
          {mine.map((x) => {
            if (x.type === 'hl') return (
              <g key={x.id} className="hl" onPointerDown={erase(x.id)} onPointerEnter={erase(x.id)}>
                {x.rects.map((r, i) => {
                  const [ax, ay] = toV(r[0], r[1]); const [bx, by] = toV(r[2], r[3]);
                  return <rect key={i} x={Math.min(ax, bx)} y={Math.min(ay, by)} width={Math.abs(bx - ax)} height={Math.abs(by - ay)} fill={x.color} />;
                })}
              </g>
            );
            if (x.type === 'ink') {
              const pts: number[] = [];
              for (let i = 0; i < x.pts.length; i += 2) { const [a, b] = toV(x.pts[i], x.pts[i + 1]); pts.push(a, b); }
              return <path key={x.id} className={x.alpha < 1 ? 'marker' : ''} d={smoothPath(pts)} stroke={x.color} strokeWidth={x.width * scale} strokeOpacity={x.alpha} fill="none" strokeLinecap="round" strokeLinejoin="round" onPointerDown={erase(x.id)} onPointerEnter={erase(x.id)} />;
            }
            return null;
          })}
          {draft && <path d={smoothPath(draft)} stroke={tool === 'marker' ? props.hlColor : props.penColor} strokeWidth={(tool === 'marker' ? 11 : props.penW) * scale} strokeOpacity={tool === 'marker' ? 0.45 : 1} className={tool === 'marker' ? 'marker' : ''} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        </svg>
      )}
      {vp && mine.filter((x): x is TextNote => x.type === 'text').map((x) => {
        const [lx, ly] = toV(x.x, x.y);
        return (
          <PdfTextNote
            key={x.id}
            note={x}
            lx={lx}
            ly={ly}
            pageW={vp.width}
            pageH={vp.height}
            scale={scale}
            isEd={props.editing === x.id}
            tool={tool}
            onStartEdit={() => props.setEditing(x.id)}
            onDraft={(t) => props.onTextDraft(x.id, t)}
            onFinish={(t) => props.onFinishText(x.id, t)}
            onUpdate={(p) => props.onUpdate(x.id, p)}
            onRemove={() => props.onRemove(x.id)}
          />
        );
      })}
    </div>
  );
});

/* ================= utilidades ================= */

// Remove quebras de linha artificiais do layout do PDF para copiar como texto corrido,
// juntando palavras hifenizadas no fim da linha e preservando parágrafos e itens de lista.
function cleanPdfCopyText(raw: string): string {
  const normalized = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\u00AD\n/g, '')
    .replace(/\u00AD/g, '')
    .replace(/([A-Za-zÀ-ÿ])-\s*\n\s*([a-zà-ÿ])/g, '$1$2');

  const paragraphs = normalized.split(/\n[ \t]*\n+/);
  const cleaned = paragraphs
    .map((para) => {
      const lines = para.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
      if (!lines.length) return '';
      let out = lines[0];
      for (let i = 1; i < lines.length; i++) {
        const cur = lines[i];
        const startsBullet = /^[•●○▪▫▸▹►➤➢]/.test(cur);
        const prevEndsBlock = /[.;:!?]$/.test(out);
        const startsListItem = /^(?:[-–—]\s+|(?:[a-zA-Z]|\d{1,3})[.)]\s+|[IVXLCDM]{1,6}\s*[-–.)]\s+|Art\.\s+\d|§\s*\d|Parágrafo único\b)/.test(cur);
        if (startsBullet || (prevEndsBlock && startsListItem)) {
          out += '\n' + cur;
        } else {
          out += ' ' + cur;
        }
      }
      return out;
    })
    .filter(Boolean);

  return cleaned.join('\n\n').trim();
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');

function markHits(div: HTMLElement, q: string) {
  div.querySelectorAll('.hit').forEach((s) => s.classList.remove('hit'));
  const nq = fold(q).trim();
  if (!nq) return;
  const words = nq.split(' ').filter((w) => w.length > 1);
  div.querySelectorAll('span').forEach((s) => {
    const t = fold(s.textContent || '');
    if (t.includes(nq) || (words.length > 1 && words.some((w) => w.length > 3 && t.includes(w)))) s.classList.add('hit');
  });
}

// Agrupa retângulos por linha visual e une palavras da mesma linha (inclusive em texto justificado
// ou com pequenos deslocamentos verticais como "1°"), mantendo a altura uniforme na linha.
function mergeRects(rs: number[][]) {
  const norm = rs
    .map(([a, b, c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)])
    .filter(([x1, y1, x2, y2]) => x2 - x1 > 0.5 && y2 - y1 > 0.5);
  if (!norm.length) return [];

  // Ordena de cima para baixo (maior Y no PDF) para agrupar em linhas
  norm.sort((p, q) => (q[1] + q[3]) / 2 - (p[1] + p[3]) / 2 || p[0] - q[0]);

  const lines: { rects: number[][]; y1: number; y2: number }[] = [];
  for (const r of norm) {
    const rh = r[3] - r[1];
    const rMid = (r[1] + r[3]) / 2;
    let targetLine: { rects: number[][]; y1: number; y2: number } | null = null;
    for (const line of lines) {
      const lh = line.y2 - line.y1;
      const lMid = (line.y1 + line.y2) / 2;
      const overlapY = Math.min(line.y2, r[3]) - Math.max(line.y1, r[1]);
      const minH = Math.min(lh, rh);
      if (overlapY > minH * 0.25 || Math.abs(rMid - lMid) <= Math.max(lh, rh) * 0.55) {
        targetLine = line;
        break;
      }
    }
    if (targetLine) {
      targetLine.rects.push(r);
      targetLine.y1 = Math.min(targetLine.y1, r[1]);
      targetLine.y2 = Math.max(targetLine.y2, r[3]);
    } else {
      lines.push({ rects: [r], y1: r[1], y2: r[3] });
    }
  }

  const out: number[][] = [];
  for (const line of lines) {
    // Dentro da mesma linha, ordena da esquerda para a direita
    line.rects.sort((p, q) => p[0] - q[0] || p[2] - q[2]);
    const lineH = line.y2 - line.y1;
    // Em parágrafos justificados o espaço entre palavras pode chegar a ~2x a altura da fonte;
    // colunas distintas em PDFs têm distância maior.
    const maxGap = Math.max(18, lineH * 2.2);
    const mergedLine: number[][] = [];
    for (const r of line.rects) {
      const last = mergedLine[mergedLine.length - 1];
      if (last && r[0] <= last[2] + maxGap) {
        last[0] = Math.min(last[0], r[0]);
        last[1] = Math.min(last[1], r[1]);
        last[2] = Math.max(last[2], r[2]);
        last[3] = Math.max(last[3], r[3]);
      } else {
        mergedLine.push([...r]);
      }
    }
    out.push(...mergedLine);
  }

  return out.map((r) => r.map((v) => +v.toFixed(2)));
}
