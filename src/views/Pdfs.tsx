import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight, ChevronDown, ChevronUp, Columns2, Eraser, FileText, FolderOpen, Highlighter, Library as LibraryIcon, Link2, Minus, Moon, MousePointer2, MoreHorizontal,
  PenLine, Plus, Redo2, Save, Search, Trash2, Type, Undo2, X, Brush,
} from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { HL_COLORS, PEN_COLORS, bakeNotes, loadPdf, pdfjs, smoothPath, type Note } from '../lib/pdf';
import { uid } from '../lib/util';
import type { PdfDoc } from '../lib/types';
import { Empty, Modal, inkVar, useMenu } from '../components/ui';
import { ask } from '../lib/confirm';

type Tool = 'select' | 'hl' | 'pen' | 'marker' | 'text' | 'eraser';
const GAP = 18;

function PdfTabBar() {
  const openId = useStore((s) => s.pdfOpen);
  const splitId = useStore((s) => s.pdfSplit);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const openPdfIds = useStore((s) => s.data.openPdfIds) || [];
  const subjects = useStore((s) => s.data.subjects);
  const { openPdf, openPdfSplit, closePdfSplit, closePdfTab, addPdfs } = useStore.getState();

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
      <div
        role="tab"
        aria-selected={openId === null}
        className={`web-tab pdf-lib-tab${openId === null ? ' on' : ''}`}
        onClick={() => openPdf(null)}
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
        return (
          <div
            key={p.id}
            role="tab"
            aria-selected={active}
            className={`web-tab${activeLeft ? ' on' : ''}${activeRight ? ' on split-tab' : ''}`}
            onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); closePdfTab(p.id); } }}
            onClick={() => openPdf(p.id)}
            title={activeRight ? `${p.name} (aberto ao lado)` : p.name}
          >
            {s ? <i className="dot" style={inkVar(s.ink)} /> : <FileText size={14} />}
            <span className="tl">{p.name}</span>
            {openId && openId !== p.id && (
              <button
                className="x split-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  if (activeRight) closePdfSplit();
                  else openPdfSplit(p.id);
                }}
                aria-label={activeRight ? 'Fechar visualização lateral' : 'Abrir lado a lado'}
                title={activeRight ? 'Fechar visualização lateral' : 'Abrir ao lado do PDF atual'}
              >
                <Columns2 size={12} />
              </button>
            )}
            <button className="x" onClick={(e) => { e.stopPropagation(); closePdfTab(p.id); }} aria-label="Fechar aba">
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

function LinkPdfModal({ doc, onClose }: { doc: PdfDoc; onClose: () => void }) {
  const subjects = useStore((s) => s.data.subjects);
  const { updatePdf, notify } = useStore.getState();
  const [subjectId, setSubjectId] = useState(doc.subjectId || '');
  const [topicId, setTopicId] = useState(doc.topicId || '');
  const subject = subjects.find((s) => s.id === subjectId);

  const save = () => {
    updatePdf(doc.id, {
      subjectId: subjectId || undefined,
      topicId: subjectId && topicId ? topicId : undefined,
    });
    notify(subjectId ? 'PDF vinculado à matéria.' : 'Vínculo removido do PDF.');
    onClose();
  };

  return (
    <Modal
      title="Vincular PDF a matéria"
      onClose={onClose}
      footer={
        <>
          {doc.subjectId && (
            <button
              className="btn ghost left"
              onClick={() => {
                updatePdf(doc.id, { subjectId: undefined, topicId: undefined });
                notify('Vínculo removido.');
                onClose();
              }}
            >
              Desvincular
            </button>
          )}
          <button className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" onClick={save}>Salvar vínculo</button>
        </>
      }
    >
      <div>
        <span className="label">Arquivo</span>
        <div style={{ fontSize: 13.5, color: 'var(--text)' }}>{doc.name}</div>
      </div>
      <div>
        <label className="label" htmlFor="pdf-link-subj">Matéria</label>
        <select
          id="pdf-link-subj"
          className="field"
          value={subjectId}
          onChange={(e) => { setSubjectId(e.target.value); setTopicId(''); }}
        >
          <option value="">Sem matéria vinculada</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </div>
      {subject && (
        <div>
          <label className="label" htmlFor="pdf-link-top">Assunto / tópico (opcional)</label>
          <select
            id="pdf-link-top"
            className="field"
            value={topicId}
            onChange={(e) => setTopicId(e.target.value)}
          >
            <option value="">Matéria inteira (geral)</option>
            {subject.topics.map((t) => (
              <option key={t.id} value={t.id}>
                {'\u00A0\u00A0'.repeat(t.level * 2)}{t.title}
              </option>
            ))}
          </select>
          <p className="hint">Na aba Matérias, aparecerá um botão para abrir este PDF direto na matéria ou no tópico escolhido.</p>
        </div>
      )}
    </Modal>
  );
}

export default function Pdfs() {
  const openId = useStore((s) => s.pdfOpen);
  const splitId = useStore((s) => s.pdfSplit);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const doc = pdfs.find((p) => p.id === openId);
  const splitDoc = splitId && splitId !== openId ? pdfs.find((p) => p.id === splitId) : undefined;
  const [activeSide, setActiveSide] = useState<'left' | 'right'>('left');

  if (!doc) return <Library />;

  return (
    <div className="reader-shell">
      <PdfTabBar />
      <div className={`reader-workspace${splitDoc ? ' is-split' : ''}`}>
        <Reader
          key={doc.id}
          doc={doc}
          side="left"
          isSplit={!!splitDoc}
          isFocused={!splitDoc || activeSide === 'left'}
          onFocus={() => setActiveSide('left')}
        />
        {splitDoc && (
          <Reader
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

function Library() {
  const pdfsRaw = useStore((s) => s.data.pdfs);
  const openPdfIds = useStore((s) => s.data.openPdfIds) || [];
  const subjects = useStore((s) => s.data.subjects);
  const { addPdfs, openPdf, openPdfSplit, removePdf } = useStore.getState();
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
    ...(pdfs.length > 1 ? [{ label: 'Ver lado a lado com outro PDF', icon: <Columns2 />, onClick: () => openSideBySideWith(p) }] : []),
    { label: 'Vincular a matéria ou assunto…', icon: <Link2 />, onClick: () => setLinking(p) },
    ...(bridge.native ? [{ label: 'Mostrar na pasta', icon: <FolderOpen />, onClick: () => bridge.pdfReveal(p.path) }] : []),
    'sep',
    { label: 'Tirar da lista', icon: <Trash2 />, danger: true, onClick: () => removePdf(p.id) },
  ]);

  return (
    <div className={`pdf-shell${hasTabs ? ' with-tabs' : ''}`}>
      {hasTabs && <PdfTabBar />}
      <div className="main"><div className="page">
        <div className="page-head">
          <div><h1>PDFs</h1><p>Leia, marque e rabisque sem sair do Vértice. Arraste arquivos para a janela para abrir em abas.</p></div>
          <div className="actions"><button className="btn primary" onClick={pick}><Plus />Abrir PDF</button></div>
        </div>
        {pdfs.length === 0 ? (
          <Empty icon={<FileText size={20} />} title="Nenhum PDF por aqui" text="Abra apostilas, leis secas e resumos. O Vértice lembra onde você parou em cada um.">
            <button className="btn primary" onClick={pick}><Plus />Abrir PDF</button>
          </Empty>
        ) : (
          <div className="pdf-list">
            {pdfs.map((p) => {
              const s = subjects.find((x) => x.id === p.subjectId);
              const tp = s?.topics.find((x) => x.id === p.topicId);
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
                    title={s ? `Vinculado a ${s.name}${tp ? ` · ${tp.title}` : ''} (clique para alterar)` : 'Vincular a matéria ou assunto'}
                  >
                    {s ? (
                      <>
                        <i className="dot" style={inkVar(s.ink)} />
                        <span className="pdf-link-text">{s.name}{tp ? ` · ${tp.title}` : ''}</span>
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
      </div></div>
    </div>
  );
}

/* ================= leitor ================= */

interface Size { w: number; h: number }

function Reader({
  doc,
  side = 'left',
  isSplit = false,
  isFocused = true,
  onFocus,
}: {
  doc: PdfDoc;
  side?: 'left' | 'right';
  isSplit?: boolean;
  isFocused?: boolean;
  onFocus?: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const allPdfs = useStore((s) => s.data.pdfs) || [];
  const openId = useStore((s) => s.pdfOpen);
  const splitId = useStore((s) => s.pdfSplit);
  const { openPdf, openPdfSplit, closePdfSplit, addPdfs, updatePdf, notify } = useStore.getState();
  const [linking, setLinking] = useState(false);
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
  const [night, setNight] = useState(() => { try { return localStorage.getItem('vertice-pdf-night') === '1'; } catch { return false; } });
  const [search, setSearch] = useState<{ open: boolean; q: string; hits: number[]; i: number }>({ open: false, q: '', hits: [], i: 0 });
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const bytes = useRef<Uint8Array | null>(null);
  const hist = useRef<{ past: Note[][]; future: Note[][] }>({ past: [], future: [] });
  const stage = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastQ = useRef('');
  const viewports = useRef(new Map<number, PageViewport>());
  const texts = useRef(new Map<number, string>());
  const loaded = useRef(false);
  const loadGen = useRef(0);
  const menu = useMenu();
  const splitMenu = useMenu();
  const latest = useRef<{ notes: Note[]; dirty: boolean; page: number }>({ notes: [], dirty: false, page: doc.lastPage || 1 });

  /* carregar */
  const load = useCallback(async () => {
    const gen = ++loadGen.current;
    setError(''); setPdf(null); loaded.current = false; lastQ.current = '';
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
      setNotes(Array.isArray(saved) ? saved : []);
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
    const ro = new ResizeObserver(() => setStageW(el.clientWidth));
    ro.observe(el); setStageW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const maxW = useMemo(() => Math.max(...sizes.map((s) => s.w), 1), [sizes]);
  const scale = zoom === 'fit' ? Math.max(0.3, Math.min(3, (stageW - (isSplit ? 44 : 80)) / maxW)) : zoom;
  const tops = useMemo(() => { const t: number[] = []; let y = 24; for (const s of sizes) { t.push(y); y += s.h * scale + GAP; } t.push(y); return t; }, [sizes, scale]);

  const goTo = useCallback((n: number, smooth = false) => {
    n = Math.max(1, Math.min(sizes.length, n));
    stage.current?.scrollTo({ top: tops[n - 1] - 12, behavior: smooth ? 'smooth' : 'auto' });
  }, [sizes.length, tops]);

  // volta para a última página lida
  const restored = useRef(false);
  useEffect(() => {
    if (pdf && sizes.length && !restored.current) { restored.current = true; requestAnimationFrame(() => goTo(doc.lastPage || 1)); }
  }, [pdf, sizes.length, doc.lastPage, goTo]);

  // mantém a página atual ao mudar o zoom
  const prevScale = useRef(scale);
  useLayoutEffect(() => {
    if (prevScale.current !== scale && restored.current) goTo(page);
    prevScale.current = scale;
  }, [scale, page, goTo]);

  const onScroll = () => {
    const el = stage.current; if (!el || !tops.length) return;
    const y = el.scrollTop + el.clientHeight * 0.35;
    let lo = 0, hi = sizes.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tops[mid] <= y) lo = mid; else hi = mid - 1; }
    if (lo + 1 !== page) setPage(lo + 1);
  };
  useEffect(() => { if (restored.current) { const t = setTimeout(() => updatePdf(doc.id, { lastPage: page }), 600); return () => clearTimeout(t); } }, [page, doc.id]);

  /* anotações: histórico e gravação */
  const applyMutation = useCallback((fn: (cur: Note[]) => Note[]) => {
    setNotes((cur) => {
      const next = fn(cur);
      if (next === cur) return cur;
      hist.current.past.push(cur);
      hist.current.future = [];
      if (hist.current.past.length > 200) hist.current.past.shift();
      return next;
    });
  }, []);

  const handleAddNote = useCallback((n: Note) => applyMutation((cur) => [...cur, n]), [applyMutation]);
  const handleRemoveNote = useCallback((id: string) => applyMutation((cur) => cur.filter((x) => x.id !== id)), [applyMutation]);
  const handleUpdateNote = useCallback((id: string, p: Partial<Note>) => applyMutation((cur) => cur.map((x) => (x.id === id ? ({ ...x, ...p } as Note) : x))), [applyMutation]);

  const undo = useCallback(() => {
    const h = hist.current;
    if (!h.past.length) return;
    setNotes((cur) => {
      const prev = h.past.pop();
      if (!prev) return cur;
      h.future.push(cur);
      return prev;
    });
  }, []);

  const redo = useCallback(() => {
    const h = hist.current;
    if (!h.future.length) return;
    setNotes((cur) => {
      const next = h.future.pop();
      if (!next) return cur;
      h.past.push(cur);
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
    latest.current.notes = notes; latest.current.dirty = true;
    const t = setTimeout(() => { bridge.pdfNotesSet(doc.path, notes); updatePdf(doc.id, { notes: notes.length }); latest.current.dirty = false; }, 400);
    return () => clearTimeout(t);
  }, [notes, doc.id, doc.path]);
  useEffect(() => { latest.current.page = page; }, [page]);
  // ao sair do leitor, grava o que ainda estava pendente
  useEffect(() => {
    const flush = () => { const l = latest.current; if (l.dirty) { bridge.pdfNotesSetSync(doc.path, l.notes); l.dirty = false; } };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [doc.path]);
  useEffect(() => () => {
    const l = latest.current;
    if (l.dirty) { bridge.pdfNotesSet(doc.path, l.notes); updatePdf(doc.id, { notes: l.notes.length }); }
    if (restored.current) updatePdf(doc.id, { lastPage: l.page });
  }, [doc.id, doc.path]);

  /* marca-texto a partir da seleção */
  const onMouseUp = () => {
    if (tool !== 'hl') return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const rects = [...sel.getRangeAt(0).getClientRects()].filter((r) => r.width > 1 && r.height > 1);
    const byPage = new Map<number, number[][]>();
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
    }
    if (!byPage.size) return;
    const add: Note[] = [...byPage.entries()].map(([n, rs]) => ({ id: uid(), type: 'hl', page: n, rects: mergeRects(rs), color: hlColor }));
    applyMutation((cur) => [...cur, ...add]);
    sel.removeAllRanges();
  };

  const setZoomSaved = useCallback((z: number | 'fit') => { setZoom(z); try { localStorage.setItem('vertice-pdf-zoom', String(z)); } catch {} }, []);
  const zoomBy = useCallback((f: number) => setZoomSaved(Math.round(Math.max(0.4, Math.min(4, scale * f)) * 100) / 100), [scale, setZoomSaved]);
  const onWheel = (e: React.WheelEvent) => { if (e.ctrlKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.08 : 1 / 1.08); } };

  /* atalhos de teclado */
  useEffect(() => {
    if (!isFocused) return;
    const k = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName);
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); setSearch((s) => ({ ...s, open: true })); setTimeout(() => searchInputRef.current?.select()); return; }
      if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(1.15); return; }
      if (mod && e.key === '-') { e.preventDefault(); zoomBy(1 / 1.15); return; }
      if (mod && e.key === '0') { e.preventDefault(); setZoomSaved('fit'); return; }
      if (typing || mod || e.altKey) return;
      const map: Record<string, Tool> = { v: 'select', h: 'hl', p: 'pen', m: 'marker', t: 'text', e: 'eraser' };
      if (map[e.key.toLowerCase()]) setTool(map[e.key.toLowerCase()]);
      if (e.key === 'Escape') { setTool('select'); setEditing(null); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [isFocused, undo, redo, zoomBy, setZoomSaved]);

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
    if (!notes.length) { notify('Não há marcações para gravar.'); return; }
    if (mode === 'overwrite' && !(await ask('Gravar marcações no PDF original?', { text: 'Elas passam a fazer parte do arquivo e aparecem em qualquer leitor, mas não poderão mais ser apagadas no Vértice. Uma cópia do original fica guardada na pasta de dados do app.', action: 'Gravar no PDF' }))) return;
    setSaving(true);
    try {
      const out = await bakeNotes(bytes.current, notes);
      const r = await bridge.pdfSave({ path: doc.path, data: out, mode });
      if (r.ok) {
        if (mode === 'overwrite') { await bridge.pdfNotesSet(doc.path, []); updatePdf(doc.id, { notes: 0 }); restored.current = false; await load(); notify('Marcações gravadas no PDF.'); }
        else notify('Cópia anotada salva.');
      } else if (!r.canceled) notify(r.error || 'Não foi possível salvar.');
    } catch (e) {
      notify('Não foi possível gravar neste PDF.');
    }
    setSaving(false);
  };

  const openSplitMenu = (e: React.MouseEvent) => {
    const candidates = allPdfs.filter((p) => p.id !== openId);
    const pickForSplit = async () => {
      const list = await bridge.pdfPick();
      if (!list.length) return;
      const ids = addPdfs(list);
      if (ids[0]) openPdfSplit(ids[0]);
    };
    const swapSides = () => {
      if (openId && splitId) {
        const curLeft = openId;
        const curRight = splitId;
        useStore.setState({ pdfOpen: curRight, pdfSplit: curLeft });
      }
    };
    splitMenu.open(e, [
      ...(isSplit && openId && splitId ? [
        { label: 'Inverter lados (esquerda ↔ direita)', icon: <ArrowLeftRight />, onClick: swapSides },
        { label: 'Fechar visualização dupla', icon: <X />, danger: true, onClick: () => closePdfSplit() },
        'sep' as const,
      ] : []),
      { label: 'Escolher novo PDF do computador…', icon: <Plus />, onClick: pickForSplit },
      ...(candidates.length ? [
        'sep' as const,
        ...candidates.slice(0, 12).map((p) => ({
          label: splitId === p.id ? `✓ Ao lado: ${p.name}` : `Abrir ao lado: ${p.name}`,
          icon: <FileText />,
          onClick: () => openPdfSplit(p.id),
        })),
      ] : []),
    ]);
  };

  const toolBtn = (t: Tool, icon: React.ReactNode, label: string, key: string) => (
    <button className={`tool${tool === t ? ' on' : ''}`} onClick={() => setTool(t)} title={`${label} (${key})`} aria-pressed={tool === t} aria-label={label}>{icon}</button>
  );
  const colors = tool === 'hl' || tool === 'marker' ? HL_COLORS : PEN_COLORS;
  const color = tool === 'hl' || tool === 'marker' ? hlColor : penColor;
  const setColor = tool === 'hl' || tool === 'marker' ? setHlColor : setPenColor;

  const linkedSubj = subjects.find((s) => s.id === doc.subjectId);
  const linkedTopic = linkedSubj?.topics.find((t) => t.id === doc.topicId);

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
          {toolBtn('select', <MousePointer2 />, 'Selecionar texto', 'V')}
          {toolBtn('hl', <Highlighter />, 'Marca-texto no texto', 'H')}
          {toolBtn('marker', <Brush />, 'Marca-texto livre', 'M')}
          {toolBtn('pen', <PenLine />, 'Caneta', 'P')}
          {toolBtn('text', <Type />, 'Texto', 'T')}
          {toolBtn('eraser', <Eraser />, 'Borracha', 'E')}
        </div>
        {(tool === 'hl' || tool === 'marker' || tool === 'pen' || tool === 'text') && (
          <div className="tools colors">
            {colors.map((c) => <button key={c} className={`cdot${color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Cor ${c}`} />)}
            {tool === 'pen' && <span className="widths">{[1, 1.6, 3].map((w) => <button key={w} className={`wdot${penW === w ? ' on' : ''}`} onClick={() => setPenW(w)} aria-label={`Espessura ${w}`}><i style={{ width: w * 2.6 + 2, height: w * 2.6 + 2 }} /></button>)}</span>}
          </div>
        )}
        <div className="tools">
          <button className="tool" onClick={undo} disabled={!hist.current.past.length} title="Desfazer (Ctrl+Z)" aria-label="Desfazer"><Undo2 /></button>
          <button className="tool" onClick={redo} disabled={!hist.current.future.length} title="Refazer (Ctrl+Y)" aria-label="Refazer"><Redo2 /></button>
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

        <div className="reader-right">
          {search.open ? (
            <div className="pdf-search">
              <Search size={14} />
              <input ref={searchInputRef} autoFocus placeholder="Buscar no PDF" value={search.q} onChange={(e) => setSearch((s) => ({ ...s, q: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') { if (search.hits.length && fold(search.q) === lastQ.current) stepSearch(e.shiftKey ? -1 : 1); else { lastQ.current = fold(search.q); runSearch(search.q); } } if (e.key === 'Escape') setSearch({ open: false, q: '', hits: [], i: 0 }); }} />
              <span className="faint num">{search.hits.length ? `${search.i + 1}/${search.hits.length} pág.` : search.q && lastQ.current === fold(search.q) ? 'nada' : ''}</span>
              <button className="icon-btn sm" onClick={() => stepSearch(-1)} aria-label="Anterior"><ChevronUp /></button>
              <button className="icon-btn sm" onClick={() => stepSearch(1)} aria-label="Próximo"><ChevronDown /></button>
              <button className="icon-btn sm" onClick={() => setSearch({ open: false, q: '', hits: [], i: 0 })} aria-label="Fechar busca"><X /></button>
            </div>
          ) : <button className="tool" onClick={() => setSearch((s) => ({ ...s, open: true }))} title="Buscar (Ctrl+F)" aria-label="Buscar"><Search /></button>}
          <button
            className={`tool${isSplit ? ' on' : ''}`}
            onClick={openSplitMenu}
            title="Ver 2 PDFs lado a lado"
            aria-label="Ver 2 PDFs lado a lado"
          >
            <Columns2 />
          </button>
          <button className={`tool${night ? ' on' : ''}`} onClick={() => { setNight(!night); try { localStorage.setItem('vertice-pdf-night', night ? '0' : '1'); } catch {} }} title="Páginas escuras" aria-label="Páginas escuras" aria-pressed={night}><Moon /></button>
          <span className="zoom">
            <button className="tool" onClick={() => zoomBy(1 / 1.15)} aria-label="Diminuir zoom"><Minus /></button>
            <button className="zv num" onClick={() => setZoomSaved('fit')} title="Ajustar à largura (Ctrl+0)">{zoom === 'fit' ? 'Largura' : `${Math.round(scale * 100)}%`}</button>
            <button className="tool" onClick={() => zoomBy(1.15)} aria-label="Aumentar zoom"><Plus /></button>
          </span>
          <PageInput page={page} total={sizes.length} onGo={(n) => goTo(n)} />
          <button className="btn" disabled={saving || !pdf} onClick={(e) => menu.open(e, [
            { label: 'Gravar no PDF original', icon: <Save />, onClick: () => save('overwrite') },
            { label: 'Salvar cópia anotada', icon: <FileText />, onClick: () => save('copy') },
          ])}><Save />{saving ? 'Gravando…' : isSplit ? '' : 'Salvar'}</button>
          {isSplit && side === 'right' && (
            <button className="tool" onClick={() => closePdfSplit()} title="Fechar 2º PDF" aria-label="Fechar 2º PDF">
              <X />
            </button>
          )}
        </div>
      </div>

      <div ref={stage} className={`pdf-stage tool-${tool}${night ? ' night' : ''}`} onScroll={onScroll} onMouseUp={onMouseUp} onWheel={onWheel}>
        {error ? (
          <div className="pdf-error"><h3>Não deu para abrir</h3><p>{error}</p><button className="btn" onClick={() => (side === 'right' ? closePdfSplit() : openPdf(null))}>Voltar para PDFs</button></div>
        ) : !pdf ? <div className="pdf-error"><span className="spin" /></div> : (
          <div className="pdf-pages" style={{ height: tops[tops.length - 1] + 24 }}>
            {sizes.map((s, i) => {
              const pNotes = notesByPage.get(i + 1) || EMPTY_NOTES;
              const pageEditing = editing && pNotes.some((n) => n.id === editing) ? editing : null;
              return (
                <PdfPage key={i} n={i + 1} pdf={pdf} size={s} scale={scale} top={tops[i]}
                  pageNotes={pNotes} tool={tool} penColor={penColor} penW={penW} hlColor={hlColor} query={search.hits.includes(i + 1) ? search.q : ''}
                  editing={pageEditing} setEditing={setEditing}
                  viewports={viewports.current}
                  onAdd={handleAddNote}
                  onRemove={handleRemoveNote}
                  onUpdate={handleUpdateNote}
                />
              );
            })}
          </div>
        )}
      </div>
      {linking && <LinkPdfModal doc={doc} onClose={() => setLinking(false)} />}
      {menu.node}
      {splitMenu.node}
    </div>
  );
}
const EMPTY_NOTES: Note[] = [];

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

/* ================= página ================= */

interface PageProps {
  n: number; pdf: PDFDocumentProxy; size: Size; scale: number; top: number;
  pageNotes: Note[]; tool: Tool; penColor: string; penW: number; hlColor: string; query: string;
  editing: string | null; setEditing: (id: string | null) => void;
  viewports: Map<number, PageViewport>;
  onAdd: (n: Note) => void; onRemove: (id: string) => void; onUpdate: (id: string, p: Partial<Note>) => void;
}

const PdfPage = memo(function PdfPage(props: PageProps) {
  const { n, pdf, size, scale, top, tool, query, pageNotes: mine } = props;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textDiv = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [vp, setVp] = useState<PageViewport | null>(null);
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
    if (!near) { const c = canvas.current; if (c) { c.width = 0; c.height = 0; } if (textDiv.current) textDiv.current.replaceChildren(); return; }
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
      if (!cancelled) markHits(textDiv.current, query);
    })();
    return () => { cancelled = true; task?.cancel?.(); tl?.cancel?.(); };
  }, [near, scale, pdf, n]);

  useEffect(() => { if (textDiv.current) markHits(textDiv.current, query); }, [query]);

  const toV = (x: number, y: number) => (vp ? vp.convertToViewportPoint(x, y) : [0, 0]);

  /* caneta e marcador */
  const drawing = tool === 'pen' || tool === 'marker';
  const local = (e: React.PointerEvent) => { const b = box.current!.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const down = (e: React.PointerEvent) => {
    if (!vp || e.button !== 0) return;
    if (drawing) { try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch {} setDraft(local(e)); }
    if (tool === 'text') {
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
      {vp && mine.filter((x) => x.type === 'text').map((x) => {
        if (x.type !== 'text') return null;
        const [lx, ly] = toV(x.x, x.y);
        const isEd = props.editing === x.id;
        const style = { left: lx, top: ly, fontSize: x.size * scale, color: x.color };
        return isEd ? (
          <textarea key={x.id} className="pdf-text editing" style={style} autoFocus defaultValue={x.text} rows={Math.max(1, x.text.split('\n').length)}
            onInput={(e) => { const t = e.target as HTMLTextAreaElement; t.rows = Math.max(1, t.value.split('\n').length); t.style.width = '0px'; t.style.width = `${t.scrollWidth + 4}px`; }}
            onBlur={(e) => { const v = e.target.value; if (!v.trim()) props.onRemove(x.id); else if (v !== x.text) props.onUpdate(x.id, { text: v }); props.setEditing(null); }}
            onKeyDown={(e) => { if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur(); e.stopPropagation(); }} />
        ) : (
          <div key={x.id} className={`pdf-text${tool === 'eraser' ? ' erasable' : ''}`} style={style}
            onPointerDown={(e) => { if (tool === 'eraser') props.onRemove(x.id); else if (tool === 'text' || tool === 'select') { e.stopPropagation(); props.setEditing(x.id); } }}>{x.text}</div>
        );
      })}
    </div>
  );
});

/* ================= utilidades ================= */

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');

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

// Junta retângulos da mesma linha que se tocam
function mergeRects(rs: number[][]) {
  const norm = rs.map(([a, b, c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)]).sort((p, q) => q[1] - p[1] || p[0] - q[0]);
  const out: number[][] = [];
  for (const r of norm) {
    const last = out[out.length - 1];
    if (last) {
      const overlapY = Math.min(last[3], r[3]) - Math.max(last[1], r[1]);
      const minH = Math.min(last[3] - last[1], r[3] - r[1]);
      if (overlapY > minH * 0.5 && r[0] <= last[2] + 3) { last[0] = Math.min(last[0], r[0]); last[1] = Math.min(last[1], r[1]); last[2] = Math.max(last[2], r[2]); last[3] = Math.max(last[3], r[3]); continue; }
    }
    out.push([...r]);
  }
  return out.map((r) => r.map((v) => +v.toFixed(2)));
}
