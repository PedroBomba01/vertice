import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowLeftRight, ArrowRight, Clock, Columns2, Copy, Crop, ExternalLink, FileText, Globe, Layers, ListChecks, Maximize2, NotebookText, Pencil, Pin, PinOff, Plus, RotateCcw, RotateCw, ScanSearch, Search, Sparkles, Trash2, X } from 'lucide-react';
import { useStore } from '../lib/store';
import { useWeb, normalizeUrl, type WebSite, type WebTab } from '../lib/web';
import { bridge } from '../lib/bridge';
import { openAiWidget, startSnipToAi } from '../lib/aiWidget';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { flashcardImageHtml } from '../lib/fsrs';
import { startScreenSnip } from '../lib/snip';
import { hostOf, inkHex, pct } from '../lib/util';
import { questionAccuracyColor } from '../lib/questionReview';
import { useDelayedUnmount } from '../lib/motion';
import {
  EXTRACT_WEB_SIGNALS_JS,
  detectStudyContextFromWebSignals,
  getWebStudyContext,
  resolvePdfStudyContext,
  resolveSummaryStudyContext,
  setWebStudyContext,
  type WebPageSignals,
  type WebStudyContext,
} from '../lib/studyDetect';
import { getBindingLabel, matchesKeybinding, type KeyEventLike } from '../lib/keybindings';
import { hasOpenBlockingOverlay, hasOpenBlockingPopup, isTextInputTarget } from '../lib/uiGuards';
import { Modal, Select, useMenu } from '../components/ui';

const PdfReader = lazy(() => import('./Pdfs').then((m) => ({ default: m.PdfReader })));
const SummaryReader = lazy(() => import('./Summaries').then((m) => ({ default: m.SummaryReader })));

const NEW = 'vertice:new';
const frames = new Map<string, any>();

export function openNewTab() {
  useWeb.getState().open(NEW, { title: 'Nova aba' });
  useStore.getState().go('web');
  setTimeout(() => (document.querySelector('.web-address') as HTMLInputElement | null)?.focus(), 60);
}

export default function Browser({ visible }: { visible: boolean }) {
  const { tabs, active, closedHistory, activate, close, closeOthers, reopenClosed, duplicate, togglePin, patch, move } = useWeb();
  const webPdfId = useStore((s) => s.webPdfId);
  const webSummaryId = useStore((s) => s.webSummaryId);
  const pdfsRaw = useStore((s) => s.data.pdfs);
  const summariesRaw = useStore((s) => s.data.summaries);
  const subjects = useStore((s) => s.data.subjects);
  const keybindings = useStore((s) => s.data.settings.keybindings);
  const { openWebPdf, openWebSummary, openSummary, openSummaries, addPdfs } = useStore.getState();

  const pdfs = useMemo(() => [...(pdfsRaw || [])].sort((a, b) => (b.openedAt || b.addedAt) - (a.openedAt || a.addedAt)), [pdfsRaw]);
  const summaries = useMemo(
    () => [...(summariesRaw || [])].sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base', numeric: true })),
    [summariesRaw],
  );
  const webPdfDoc = pdfs.find((p) => p.id === webPdfId) || null;
  const webSummary = !webPdfDoc ? (summaries.find((s) => s.id === webSummaryId) || null) : null;
  const webSummarySubject = webSummary?.subjectId ? subjects.find((s) => s.id === webSummary.subjectId) : undefined;
  const sidePayload = useMemo(
    () => (webPdfDoc ? { kind: 'pdf' as const, doc: webPdfDoc } : webSummary ? { kind: 'summary' as const, summary: webSummary, subject: webSummarySubject } : null),
    [webPdfDoc, webSummary, webSummarySubject],
  );
  const { rendered: activeSide, closing: sideClosing } = useDelayedUnmount(sidePayload, 165);
  const hasSide = Boolean(activeSide);

  const tab = tabs.find((t) => t.id === active && !t.closing) ?? null;
  const [address, setAddress] = useState('');
  const [paneFocus, setPaneFocus] = useState<'web' | 'pdf'>('web');
  const [pdfSide, setPdfSide] = useState<'right' | 'left'>(() => {
    try { return localStorage.getItem('vertice-web-side-v2') === 'right' ? 'right' : 'left'; } catch { return 'left'; }
  });
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('vertice-web-pdf-ratio'));
      return Number.isFinite(v) && v >= 0.25 && v <= 0.75 ? v : 0.52;
    } catch { return 0.52; }
  });
  const [dragging, setDragging] = useState(false);
  const [dragTab, setDragTab] = useState<{ id: string; over: string | null; after: boolean } | null>(null);
  const [suppressTabAnim, setSuppressTabAnim] = useState(false);
  const [logQModal, setLogQModal] = useState<{
    subjectId?: string;
    topicId?: string;
    detected: boolean;
    sourceUrl?: string;
    sourceTitle?: string;
  } | null>(null);

  const bodyRef = useRef<HTMLDivElement>(null);
  const addrRef = useRef<HTMLInputElement>(null);
  const editing = useRef(false);
  const tabAnimTimerRef = useRef<number | null>(null);
  const frameOrderRef = useRef<string[]>([]);
  const detectSeqRef = useRef(0);
  const lastDetectedRef = useRef<string | undefined>(undefined);
  const lastDetectedCtxRef = useRef<WebStudyContext>({});
  const probeActiveRef = useRef<(tabId: string, force: boolean) => void>(() => {});
  const pdfMenu = useMenu();
  const sumMenu = useMenu();
  const tabCtxMenu = useMenu();
  const stageCtxMenu = useMenu();

  // Mantém a ordem de montagem dos <webview> estável para que arrastar abas nunca recarregue a página
  const liveTabs = useMemo(() => tabs.filter((t) => !t.closing), [tabs]);
  const [loadedTabIds, setLoadedTabIds] = useState<Set<string>>(() => (
    visible && active ? new Set([active]) : new Set()
  ));

  useEffect(() => {
    if (!visible || !active) return;
    setLoadedTabIds((prev) => {
      if (prev.has(active)) return prev;
      const next = new Set(prev);
      next.add(active);
      return next;
    });
  }, [visible, active]);

  useEffect(() => {
    const alive = new Set(liveTabs.map((t) => t.id));
    setLoadedTabIds((prev) => {
      let changed = false;
      for (const id of prev) {
        if (!alive.has(id)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Set<string>();
      for (const id of prev) {
        if (alive.has(id)) next.add(id);
      }
      return next;
    });
  }, [liveTabs]);

  const orderedStageTabs = useMemo(() => {
    const byId = new Map(liveTabs.map((t) => [t.id, t]));
    const nextOrder = frameOrderRef.current.filter((id) => byId.has(id));
    for (const t of liveTabs) {
      if (!nextOrder.includes(t.id)) nextOrder.push(t.id);
    }
    frameOrderRef.current = nextOrder;
    return nextOrder.map((id) => byId.get(id)!).filter(Boolean);
  }, [liveTabs]);

  const triggerReorder = useCallback((fromId: string, toId: string, after: boolean) => {
    if (fromId === toId) return;
    setSuppressTabAnim(true);
    move(fromId, toId, after);
    if (tabAnimTimerRef.current) window.clearTimeout(tabAnimTimerRef.current);
    tabAnimTimerRef.current = window.setTimeout(() => setSuppressTabAnim(false), 260);
  }, [move]);

  useEffect(() => () => {
    if (tabAnimTimerRef.current) window.clearTimeout(tabAnimTimerRef.current);
  }, []);

  useEffect(() => { if (!editing.current) setAddress(tab && tab.current !== NEW ? tab.current : ''); }, [tab?.id, tab?.current]);

  const detectBrowserStudySubject = useCallback(async (forceReport: boolean) => {
    if (!visible) return;
    const seq = ++detectSeqRef.current;
    const st = useStore.getState();
    const subjList = st.data.subjects;
    if (!subjList.length) return;

    let sideCtx: WebStudyContext = {};
    if (sidePayload?.kind === 'summary') {
      sideCtx = resolveSummaryStudyContext(sidePayload.summary, subjList);
    } else if (sidePayload?.kind === 'pdf') {
      sideCtx = resolvePdfStudyContext(sidePayload.doc, subjList);
    }

    const wState = useWeb.getState();
    const curTab = wState.tabs.find((t) => t.id === wState.active && !t.closing) ?? null;
    let webCtx: WebStudyContext = {};

    if (curTab && curTab.current !== NEW) {
      let signals: WebPageSignals = { title: curTab.title, url: curTab.current };
      const webEl = frames.get(curTab.id);
      if (bridge.native && webEl && typeof webEl.executeJavaScript === 'function') {
        try {
          const extracted = await webEl.executeJavaScript(EXTRACT_WEB_SIGNALS_JS);
          if (seq !== detectSeqRef.current) return;
          if (extracted && typeof extracted === 'object') {
            signals = {
              title: typeof extracted.title === 'string' && extracted.title.trim() ? extracted.title : curTab.title,
              url: typeof extracted.url === 'string' && extracted.url.trim() ? extracted.url : curTab.current,
              explicitSubject: Array.isArray(extracted.explicitSubject) ? extracted.explicitSubject : undefined,
              explicitTopic: Array.isArray(extracted.explicitTopic) ? extracted.explicitTopic : undefined,
              breadcrumbs: Array.isArray(extracted.breadcrumbs) ? extracted.breadcrumbs : undefined,
              headings: Array.isArray(extracted.headings) ? extracted.headings : undefined,
              bodyHead: typeof extracted.bodyHead === 'string' ? extracted.bodyHead : undefined,
            };
          }
        } catch {
          // ignora falha se a página ainda está carregando e usa título/URL da aba
        }
      }
      if (seq !== detectSeqRef.current) return;
      webCtx = detectStudyContextFromWebSignals(signals, subjList);
    }

    const detectedCtx: WebStudyContext = hasSide && paneFocus === 'pdf'
      ? (sideCtx.subjectId ? sideCtx : webCtx)
      : (webCtx.subjectId ? webCtx : sideCtx);

    lastDetectedCtxRef.current = detectedCtx;
    setWebStudyContext(detectedCtx);

    const detected = detectedCtx.subjectId;
    if (detected && (forceReport || detected !== lastDetectedRef.current)) {
      lastDetectedRef.current = detected;
      useStore.getState().reportStudySubject(detected);
    } else if (!detected && forceReport) {
      lastDetectedRef.current = undefined;
    }
  }, [visible, hasSide, paneFocus, sidePayload]);

  const spaTimersRef = useRef<number[]>([]);
  const clearSpaTimers = useCallback(() => {
    for (const id of spaTimersRef.current) window.clearTimeout(id);
    spaTimersRef.current = [];
  }, []);

  useEffect(() => () => clearSpaTimers(), [clearSpaTimers]);

  probeActiveRef.current = (tabId: string, force: boolean) => {
    if (tabId !== useWeb.getState().active) return;
    void detectBrowserStudySubject(force);
    // SPAs (TecConcursos, QConcursos, YouTube, cursinhos) costumam hidratar o DOM logo após o evento de navegação
    clearSpaTimers();
    spaTimersRef.current = [
      window.setTimeout(() => {
        if (tabId === useWeb.getState().active) void detectBrowserStudySubject(false);
      }, 700),
      window.setTimeout(() => {
        if (tabId === useWeb.getState().active) void detectBrowserStudySubject(false);
      }, 1800),
    ];
  };

  useEffect(() => {
    if (!visible) {
      clearSpaTimers();
      lastDetectedRef.current = undefined;
      return;
    }
    void detectBrowserStudySubject(true);
  }, [visible, tab?.id, tab?.current, paneFocus, sidePayload, subjects, detectBrowserStudySubject, clearSpaTimers]);

  useEffect(() => {
    if (!visible || !tab || tab.current === NEW) return;
    void detectBrowserStudySubject(false);
  }, [visible, tab?.id, tab?.title, detectBrowserStudySubject]);

  useEffect(() => {
    if (!visible || !tab || tab.current === NEW) return;
    const id = window.setInterval(() => {
      void detectBrowserStudySubject(false);
    }, 3500);
    return () => window.clearInterval(id);
  }, [visible, tab?.id, tab?.current, detectBrowserStudySubject]);

  // popups dos sites, atalhos de teclado e "Perguntar à IA" vindos de dentro do webview
  useEffect(() => {
    const dispatchWebShortcut = (
      ev: KeyEventLike,
      target: HTMLElement | null,
      isDomEvent: boolean,
      prevent?: () => void,
    ) => {
      if (document.querySelector('.kb-row.recording, .kb-capture-pad.recording')) return;
      if (hasOpenBlockingOverlay() || hasOpenBlockingPopup()) return;

      const s = useStore.getState();
      if (s.view !== 'web') return;

      const hasMod = Boolean(ev.ctrlKey ?? ev.ctrl ?? ev.metaKey ?? ev.meta ?? ev.altKey ?? ev.alt);
      const isFn = /^F([1-9]|1[0-2])$/i.test(ev.key || '');
      if (isDomEvent && !hasMod && !isFn && isTextInputTarget(target)) return;

      const kb = s.data.settings.keybindings;
      const w = useWeb.getState();

      if (matchesKeybinding('web:reopen-tab', ev, kb)) {
        prevent?.();
        const id = w.reopenClosed();
        if (id) s.go('web');
        return;
      }
      if (matchesKeybinding('web:next-tab', ev, kb)) {
        prevent?.();
        w.cycleTab(1);
        return;
      }
      if (matchesKeybinding('web:prev-tab', ev, kb)) {
        prevent?.();
        w.cycleTab(-1);
        return;
      }
      if (matchesKeybinding('web:new-tab', ev, kb)) {
        prevent?.();
        openNewTab();
        return;
      }
      if (matchesKeybinding('web:close-tab', ev, kb)) {
        if (w.active) {
          prevent?.();
          w.close(w.active);
        }
        return;
      }
      if (matchesKeybinding('web:focus-address', ev, kb)) {
        prevent?.();
        addrRef.current?.focus();
        addrRef.current?.select();
        return;
      }
      if (matchesKeybinding('web:reload', ev, kb)) {
        if (w.active) {
          prevent?.();
          frames.get(w.active)?.reload?.();
        }
        return;
      }
      if (matchesKeybinding('web:back', ev, kb)) {
        if (w.active) {
          prevent?.();
          frames.get(w.active)?.goBack?.();
        }
        return;
      }
      if (matchesKeybinding('web:forward', ev, kb)) {
        if (w.active) {
          prevent?.();
          frames.get(w.active)?.goForward?.();
        }
        return;
      }
      if (matchesKeybinding('web:toggle-pin', ev, kb)) {
        if (w.active) {
          prevent?.();
          w.togglePin(w.active);
        }
        return;
      }
      if (matchesKeybinding('web:close-split', ev, kb)) {
        if (s.webPdfId || s.webSummaryId) {
          prevent?.();
          s.openWebPdf(null);
          s.openWebSummary(null);
        }
      }
    };

    const offOpen = bridge.onWebOpen(({ url, background }) => { useWeb.getState().open(url, { background }); useStore.getState().go('web'); });
    const offKey = bridge.onWebKey((payload) => dispatchWebShortcut(payload, null, false));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      dispatchWebShortcut(e, e.target as HTMLElement | null, true, () => e.preventDefault());
    };
    window.addEventListener('keydown', onKey);
    const offAskAi = bridge.onWebAskAi((payload) => {
      if (payload?.fromWebview !== false) {
        useStore.getState().go('web');
      }
      openAiWidget({
        text: payload?.text?.trim() || '',
        url: payload?.url,
        title: payload?.title,
      });
    });
    const offSearchCards = bridge.onWebSearchCards((payload) => {
      useStore.getState().searchFlashcards(payload?.text?.trim() || '');
    });
    const offFlashcard = bridge.onWebFlashcard((payload) => {
      const text = payload?.text?.trim() || '';
      const imgHtml = payload?.imageDataUrl ? flashcardImageHtml(payload.imageDataUrl, 'Imagem') : '';
      const src = payload?.url ? { kind: 'web' as const, url: payload.url, title: payload.title || hostOf(payload.url) } : undefined;
      if (!imgHtml && !text && !src) {
        openFlashcardModal();
        return;
      }
      openFlashcardModal({
        front: imgHtml || text || undefined,
        ...(text ? { aiSourceText: text } : {}),
        ...(src ? {
          subjectId: lastDetectedCtxRef.current.subjectId,
          topicId: lastDetectedCtxRef.current.topicId,
          source: src,
        } : {}),
      });
    });
    const offSnip = bridge.onWebSnip((payload) => {
      if (payload?.target === 'ai') {
        startSnipToAi({
          hint: payload?.url
            ? 'Arraste na página para recortar o print para a IA'
            : 'Arraste na tela para recortar o print para a IA',
          url: payload?.url,
          title: payload?.title || (payload?.url ? hostOf(payload.url) : undefined),
        });
        return;
      }
      const src = payload?.url ? { kind: 'web' as const, url: payload.url, title: payload.title || hostOf(payload.url) } : undefined;
      startScreenSnip({
        hint: 'Arraste na página para recortar o print do flashcard',
        source: src,
      });
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      offOpen?.();
      offKey?.();
      offAskAi?.();
      offSearchCards?.();
      offFlashcard?.();
      offSnip?.();
    };
  }, []);

  const go = (raw: string) => {
    if (!tab) { useWeb.getState().open(raw); return; }
    const url = normalizeUrl(raw);
    const el = frames.get(tab.id);
    if (tab.current === NEW || !el) patch(tab.id, { url, current: url, loading: url !== NEW && url !== 'about:blank' });
    else el.loadURL(url);
    editing.current = false;
    addrRef.current?.blur();
  };

  const togglePdfSide = () => {
    const next = pdfSide === 'right' ? 'left' : 'right';
    setPdfSide(next);
    try { localStorage.setItem('vertice-web-side-v2', next); } catch {}
  };

  const openPdfMenu = (e: React.MouseEvent) => {
    const pickPdf = async () => {
      const list = await bridge.pdfPick();
      if (!list.length) return;
      const ids = addPdfs(list);
      if (ids[0]) openWebPdf(ids[0]);
    };
    pdfMenu.open(e, [
      ...(webPdfDoc ? [
        { label: `Mover navegador para a ${pdfSide === 'left' ? 'esquerda' : 'direita'}`, icon: <ArrowLeftRight />, onClick: togglePdfSide },
        { label: 'Fechar PDF lateral', icon: <X />, danger: true, onClick: () => openWebPdf(null) },
        'sep' as const,
      ] : []),
      { label: 'Escolher PDF do computador…', icon: <Plus />, onClick: pickPdf },
      ...(pdfs.length ? [
        'sep' as const,
        ...pdfs.slice(0, 12).map((p) => ({
          label: webPdfDoc?.id === p.id ? `✓ ${p.name}` : p.name,
          icon: <FileText />,
          onClick: () => openWebPdf(p.id),
        })),
      ] : []),
    ]);
  };

  const openSummaryMenu = (e: React.MouseEvent) => {
    sumMenu.open(e, [
      ...(webSummary ? [
        { label: `Mover navegador para a ${pdfSide === 'left' ? 'esquerda' : 'direita'}`, icon: <ArrowLeftRight />, onClick: togglePdfSide },
        { label: 'Abrir em tela cheia', icon: <Maximize2 />, onClick: () => openSummary(webSummary.id) },
        { label: 'Fechar resumo lateral', icon: <X />, danger: true, onClick: () => openWebSummary(null) },
        'sep' as const,
      ] : []),
      ...(summaries.length
        ? summaries.slice(0, 18).map((s, idx) => ({
            label: webSummary?.id === s.id ? `✓ ${idx + 1}. ${s.title}` : `${idx + 1}. ${s.title}`,
            icon: <NotebookText />,
            onClick: () => openWebSummary(s.id),
          }))
        : [
            { label: 'Ir para Resumos', icon: <NotebookText />, onClick: () => openSummaries() },
          ]),
    ]);
  };

  const openTabMenu = (e: React.MouseEvent, t: WebTab) => {
    e.preventDefault();
    e.stopPropagation();
    const otherClosable = liveTabs.some((x) => x.id !== t.id && !x.pinned);
    tabCtxMenu.open(e, [
      {
        label: t.pinned ? 'Desafixar aba' : 'Fixar aba',
        icon: t.pinned ? <PinOff /> : <Pin />,
        onClick: () => togglePin(t.id),
      },
      {
        label: 'Duplicar aba',
        icon: <Copy />,
        onClick: () => duplicate(t.id),
      },
      ...(t.current !== NEW ? [{
        label: 'Recarregar',
        icon: <RotateCw />,
        onClick: () => frames.get(t.id)?.reload?.(),
      }] : []),
      ...(closedHistory.length > 0 ? [
        'sep' as const,
        {
          label: 'Reabrir aba fechada',
          shortcut: getBindingLabel('web:reopen-tab', keybindings) || undefined,
          icon: <RotateCcw />,
          onClick: () => reopenClosed(),
        },
      ] : []),
      'sep' as const,
      ...(otherClosable ? [{
        label: 'Fechar outras abas',
        icon: <X />,
        onClick: () => closeOthers(t.id),
      }] : []),
      {
        label: 'Fechar aba',
        icon: <X />,
        danger: true,
        onClick: () => close(t.id, true),
      },
    ]);
  };

  const activeWebSource = () =>
    tab && tab.current !== NEW
      ? { kind: 'web' as const, url: tab.current, title: tab.title || hostOf(tab.current) }
      : undefined;

  const createCardFromBrowser = async () => {
    let selected = window.getSelection()?.toString().trim() || '';
    if (!selected && bridge.native && el && typeof el.executeJavaScript === 'function') {
      try {
        const res = await el.executeJavaScript('window.getSelection ? window.getSelection().toString() : ""');
        if (typeof res === 'string') selected = res.trim();
      } catch {
        // ignora se a página ainda está carregando
      }
    }
    openFlashcardModal({
      front: selected || undefined,
      subjectId: lastDetectedCtxRef.current.subjectId,
      topicId: lastDetectedCtxRef.current.topicId,
      source: activeWebSource(),
    });
  };

  const snipCardFromBrowser = () => {
    startScreenSnip({
      hint: 'Arraste na página para recortar o print do flashcard',
      source: activeWebSource(),
    });
  };

  // Na prévia no navegador (sem webview do Electron), botão direito abre ações de IA, flashcard e recorte de print
  const handleStageContextMenu = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('.web-ai-widget, .fc-drawer') || target.closest('input, textarea, select')) return;
    const selected = window.getSelection()?.toString().trim() || '';
    e.preventDefault();
    stageCtxMenu.open(e, [
      ...(selected ? [
        {
          label: 'Copiar',
          icon: <Copy />,
          shortcut: 'Ctrl+C',
          onClick: () => { navigator.clipboard?.writeText(selected).catch(() => {}); },
        },
        'sep' as const,
      ] : []),
      {
        label: 'Perguntar à IA',
        icon: <Sparkles />,
        tone: 'fire' as const,
        onClick: () => openAiWidget({
          text: selected,
          url: tab && tab.current !== NEW ? tab.current : undefined,
          title: tab && tab.current !== NEW ? (tab.title || hostOf(tab.current)) : undefined,
        }),
      },
      {
        label: 'Recortar print para IA',
        icon: <Crop />,
        tone: 'fire' as const,
        onClick: () => startSnipToAi({
          hint: 'Arraste na página para recortar o print para a IA',
          url: tab && tab.current !== NEW ? tab.current : undefined,
          title: tab && tab.current !== NEW ? (tab.title || hostOf(tab.current)) : undefined,
        }),
      },
      {
        label: 'Procurar em cards',
        icon: <ScanSearch />,
        tone: 'amber' as const,
        onClick: () => useStore.getState().searchFlashcards(selected),
      },
      {
        label: 'Criar flashcard',
        icon: <Layers />,
        tone: 'amber' as const,
        onClick: () => {
          if (selected) {
            openFlashcardModal({
              front: selected,
              subjectId: lastDetectedCtxRef.current.subjectId,
              topicId: lastDetectedCtxRef.current.topicId,
              source: activeWebSource(),
            });
          } else {
            void createCardFromBrowser();
          }
        },
      },
      {
        label: 'Recortar print para flashcard',
        icon: <Crop />,
        tone: 'water' as const,
        onClick: snipCardFromBrowser,
      },
    ]);
  };

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const body = bodyRef.current;
    if (!body) return;
    setDragging(true);
    let latest = splitRatio;
    const onMove = (ev: MouseEvent) => {
      const rect = body.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0.25, Math.min(0.75, (ev.clientX - rect.left) / rect.width));
      latest = ratio;
      setSplitRatio(ratio);
    };
    const onUp = () => {
      setDragging(false);
      try { localStorage.setItem('vertice-web-pdf-ratio', String(latest)); } catch {}
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  const el = tab ? frames.get(tab.id) : null;

  return (
    <div className={`browser${visible ? '' : ' hidden'}`} aria-hidden={!visible}>
      <div
        className={`web-tabs${suppressTabAnim ? ' no-enter-anim' : ''}`}
        role="tablist"
        aria-label="Abas do navegador"
        onDragOver={(e) => {
          if (!dragTab) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }}
        onDrop={(e) => {
          if (!dragTab) return;
          e.preventDefault();
          const last = liveTabs[liveTabs.length - 1];
          if (last && last.id !== dragTab.id) triggerReorder(dragTab.id, last.id, true);
          setDragTab(null);
        }}
      >
        {tabs.map((t) => {
          const isDragging = dragTab?.id === t.id;
          const isDropTarget = dragTab && dragTab.over === t.id && dragTab.id !== t.id;
          return (
            <div
              key={t.id}
              role="tab"
              aria-selected={t.id === active}
              draggable={!t.closing}
              onDragStart={(e) => {
                if (t.closing) { e.preventDefault(); return; }
                e.stopPropagation();
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('application/x-vertice-web-tab', t.id);
                setDragTab({ id: t.id, over: null, after: false });
              }}
              onDragOver={(e) => {
                if (!dragTab || t.closing) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                const rect = e.currentTarget.getBoundingClientRect();
                const after = e.clientX > rect.left + rect.width / 2;
                if (dragTab.over !== t.id || dragTab.after !== after) {
                  setDragTab({ id: dragTab.id, over: t.id, after });
                }
              }}
              onDrop={(e) => {
                if (!dragTab || t.closing) return;
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                const after = e.clientX > rect.left + rect.width / 2;
                triggerReorder(dragTab.id, t.id, after);
                setDragTab(null);
              }}
              onDragEnd={() => setDragTab(null)}
              className={`web-tab${t.pinned ? ' pinned' : ''}${t.id === active ? ' on' : ''}${t.closing ? ' closing' : ''}${isDragging ? ' tab-dragging' : ''}${isDropTarget ? (dragTab.after ? ' tab-drop-right' : ' tab-drop-left') : ''}`}
              onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); close(t.id); } }}
              onContextMenu={(e) => openTabMenu(e, t)}
              onClick={() => !t.closing && activate(t.id)}
              title={`${t.title || t.current}${t.pinned ? ' (aba fixada)' : ''} — clique direito para fixar ou gerenciar`}
            >
              {t.loading ? <span className="spin" /> : t.favicon ? <img src={t.favicon} alt="" draggable={false} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} /> : <Globe size={14} />}
              {t.pinned ? (
                <Pin size={10} className="pin-mark" aria-label="Fixada" />
              ) : (
                <>
                  <span className="tl">{t.current === NEW ? 'Nova aba' : t.title || hostOf(t.current)}</span>
                  <button className="x" onClick={(e) => { e.stopPropagation(); close(t.id); }} aria-label="Fechar aba"><X size={12} /></button>
                </>
              )}
            </div>
          );
        })}
        <button
          className="web-new"
          onClick={openNewTab}
          aria-label="Nova aba"
          title={(() => {
            const k = getBindingLabel('web:new-tab', keybindings);
            return k ? `Nova aba (${k})` : 'Nova aba';
          })()}
        >
          <Plus size={15} />
        </button>
        {closedHistory.length > 0 && (
          <button
            className="web-new web-reopen"
            onClick={() => reopenClosed()}
            aria-label="Reabrir última aba fechada"
            title={(() => {
              const k = getBindingLabel('web:reopen-tab', keybindings);
              return k ? `Reabrir última aba fechada (${k})` : 'Reabrir última aba fechada';
            })()}
          >
            <RotateCcw size={13} />
          </button>
        )}
      </div>

      <div className="web-bar">
        <button className="icon-btn" disabled={!tab?.canBack} onClick={() => el?.goBack()} aria-label="Voltar"><ArrowLeft /></button>
        <button className="icon-btn" disabled={!tab?.canForward} onClick={() => el?.goForward()} aria-label="Avançar"><ArrowRight /></button>
        <button className="icon-btn" disabled={!tab || tab.current === NEW} onClick={() => (tab?.loading ? el?.stop() : el?.reload())} aria-label="Recarregar">{tab?.loading ? <X /> : <RotateCw />}</button>
        <form className="web-addr" onSubmit={(e) => { e.preventDefault(); if (address.trim()) go(address); }}>
          <input ref={addrRef} className="web-address" value={address} placeholder="Digite um endereço ou pesquise"
            onFocus={(e) => { editing.current = true; e.target.select(); }}
            onBlur={() => { editing.current = false; setAddress(tab && tab.current !== NEW ? tab.current : ''); }}
            onChange={(e) => setAddress(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && addrRef.current?.blur()}
            spellCheck={false} aria-label="Endereço" />
        </form>
        <button
          className="web-pdf-btn"
          onClick={() => {
            if (tab?.id) probeActiveRef.current(tab.id, true);
            const fallbackCtx = tab && tab.current !== NEW
              ? detectStudyContextFromWebSignals({ title: tab.title, url: tab.current }, subjects)
              : {};
            const liveCtx = getWebStudyContext();
            const ctx: WebStudyContext = {
              subjectId: lastDetectedCtxRef.current.subjectId || liveCtx.subjectId || fallbackCtx.subjectId,
              topicId: lastDetectedCtxRef.current.topicId || liveCtx.topicId || fallbackCtx.topicId,
            };
            setLogQModal({
              subjectId: ctx.subjectId,
              topicId: ctx.topicId,
              detected: Boolean(ctx.subjectId),
              sourceUrl: tab && tab.current !== NEW ? tab.current : undefined,
              sourceTitle: tab && tab.current !== NEW ? (tab.title || hostOf(tab.current)) : undefined,
            });
          }}
          title="Registrar total e acertos de questões feitas neste site"
          aria-label="Registrar questões"
        >
          <ListChecks size={14} />
          <span>Registrar questões</span>
        </button>
        <button
          className={`web-pdf-btn${webSummary ? ' on' : ''}`}
          onClick={openSummaryMenu}
          title={webSummary ? `Resumo ao lado: ${webSummary.title}` : 'Abrir um resumo ao lado do navegador'}
          aria-label="Resumo ao lado"
        >
          <NotebookText size={14} />
          <span>{webSummary ? webSummary.title : 'Resumo ao lado'}</span>
        </button>
        <button
          className={`web-pdf-btn${webPdfDoc ? ' on' : ''}`}
          onClick={openPdfMenu}
          title={webPdfDoc ? `PDF ao lado: ${webPdfDoc.name}` : 'Abrir um PDF ao lado do navegador'}
          aria-label="PDF ao lado"
        >
          <Columns2 size={14} />
          <span>{webPdfDoc ? webPdfDoc.name : 'PDF ao lado'}</span>
        </button>
        <button className="icon-btn" disabled={!tab || tab.current === NEW} onClick={() => tab && bridge.external(tab.current)} aria-label="Abrir no navegador padrão" title="Abrir no navegador padrão"><ExternalLink /></button>
      </div>

      <div
        ref={bodyRef}
        className={`web-body${hasSide ? ' with-pdf' : ''}${dragging ? ' dragging' : ''}${pdfSide === 'left' ? ' pdf-left' : ''}`}
        style={hasSide ? { gridTemplateColumns: `calc(${(splitRatio * 100).toFixed(2)}% - 3px) 6px minmax(0, 1fr)` } : undefined}
      >
        <div
          className="web-stage"
          onMouseDown={() => setPaneFocus('web')}
          onContextMenu={handleStageContextMenu}
        >
          {orderedStageTabs.map((t) => {
            if (t.current === NEW && t.url === NEW) {
              return t.id === active ? <NewTab key={t.id} onPick={(url, title, favicon) => patch(t.id, { url: normalizeUrl(url), current: normalizeUrl(url), title, favicon, loading: true })} /> : null;
            }
            if (!loadedTabIds.has(t.id) && !(visible && t.id === active)) return null;
            return (
              <Frame
                key={t.id + t.url}
                tab={t}
                active={t.id === active}
                onProbe={(id, force) => probeActiveRef.current(id, force)}
                onFocusWeb={() => setPaneFocus('web')}
              />
            );
          })}
          {!tab && <NewTab onPick={(url, title, favicon) => useWeb.getState().open(url, { title, favicon })} />}
        </div>
        {activeSide && (
          <>
            <div
              className="split-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Ajustar largura entre navegador e documento lateral"
              onMouseDown={startResize}
            />
            <div className={`web-pdf-pane${sideClosing ? ' closing' : ''}`} onMouseDown={() => setPaneFocus('pdf')}>
              <Suspense fallback={null}>
              {activeSide.kind === 'pdf' ? (
                <PdfReader
                  key={activeSide.doc.id}
                  doc={activeSide.doc}
                  side={pdfSide}
                  isSplit
                  inBrowser
                  isFocused={visible && paneFocus === 'pdf'}
                  onFocus={() => setPaneFocus('pdf')}
                  onCloseSplit={() => openWebPdf(null)}
                />
              ) : (
                <SummaryReader
                  key={activeSide.summary.id}
                  summary={activeSide.summary}
                  subject={activeSide.subject}
                  subjects={subjects}
                  inBrowser
                  isFocused={visible && paneFocus === 'pdf'}
                  onCloseSplit={() => openWebSummary(null)}
                />
              )}
              </Suspense>
            </div>
          </>
        )}
      </div>
      {pdfMenu.node}
      {sumMenu.node}
      {tabCtxMenu.node}
      {stageCtxMenu.node}
      {logQModal && (
        <LogBrowserQuestionsModal
          initial={logQModal}
          onClose={() => setLogQModal(null)}
        />
      )}
    </div>
  );
}

function LogBrowserQuestionsModal({
  initial,
  onClose,
}: {
  initial: { subjectId?: string; topicId?: string; detected: boolean; sourceUrl?: string; sourceTitle?: string };
  onClose: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const { addQuestionLog, notify } = useStore.getState();

  const [subjectId, setSubjectId] = useState<string>(initial.subjectId || '');
  const [topicId, setTopicId] = useState<string>(initial.topicId || '');
  const [totalStr, setTotalStr] = useState<string>('');
  const [correctStr, setCorrectStr] = useState<string>('');

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === subjectId) || null,
    [subjects, subjectId],
  );

  const total = Math.floor(Number(totalStr));
  const correct = Math.floor(Number(correctStr));
  const totalValid = totalStr.trim() !== '' && Number.isFinite(total) && total >= 1 && total <= 5000;
  const correctValid = correctStr.trim() !== '' && Number.isFinite(correct) && correct >= 0 && (!totalValid || correct <= total);
  const canSave = totalValid && correctValid;
  const rate = canSave ? pct(correct, total) : null;
  const exceedsTotal = totalValid && correctStr.trim() !== '' && Number.isFinite(correct) && correct > total;

  const submit = (close: () => void) => {
    if (!canSave) return;
    addQuestionLog({
      subjectId: subjectId || undefined,
      topicId: subjectId && topicId ? topicId : undefined,
      total,
      correct,
      sourceUrl: initial.sourceUrl,
      sourceTitle: initial.sourceTitle,
    });
    notify(`${correct}/${total} ${total === 1 ? 'questão registrada' : 'questões registradas'} (${pct(correct, total)}%).`);
    close();
  };

  return (
    <Modal
      title="Registrar questões"
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!canSave} onClick={() => submit(close)}>
            Salvar registro
          </button>
        </>
      )}
    >
      {(close) => (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label className="label" htmlFor="web-q-total">Total de questões</label>
              <input
                id="web-q-total"
                type="number"
                min={1}
                max={5000}
                className="field num"
                autoFocus
                placeholder="Ex.: 20"
                value={totalStr}
                onChange={(e) => setTotalStr(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && canSave) submit(close); }}
              />
            </div>
            <div>
              <label className="label" htmlFor="web-q-correct">Acertos</label>
              <input
                id="web-q-correct"
                type="number"
                min={0}
                max={totalValid ? total : 5000}
                className="field num"
                placeholder="Ex.: 16"
                value={correctStr}
                onChange={(e) => setCorrectStr(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && canSave) submit(close); }}
              />
            </div>
          </div>

          {exceedsTotal ? (
            <p className="hint" style={{ color: 'var(--red)', margin: 0 }}>
              Os acertos não podem ser maiores que o total de questões.
            </p>
          ) : rate !== null ? (
            <p className="hint num" style={{ margin: 0 }}>
              Aproveitamento: <b style={{ color: questionAccuracyColor(rate) }}>{rate}%</b> ({correct} {correct === 1 ? 'acerto' : 'acertos'} · {total - correct} {total - correct === 1 ? 'erro' : 'erros'})
            </p>
          ) : null}

          <div>
            <label className="label">Matéria</label>
            <Select
              value={subjectId}
              onChange={(val) => {
                setSubjectId(val);
                setTopicId('');
              }}
              ariaLabel="Matéria das questões"
              options={[
                { value: '', label: 'Sem matéria' },
                ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
              ]}
            />
          </div>

          {selectedSubject && selectedSubject.topics.length > 0 && (
            <div>
              <label className="label">Assunto</label>
              <Select
                value={topicId}
                onChange={(val) => setTopicId(val)}
                ariaLabel="Assunto das questões"
                options={[
                  { value: '', label: 'Sem assunto específico' },
                  ...selectedSubject.topics.map((t) => ({ value: t.id, label: t.title })),
                ]}
              />
            </div>
          )}

          <p className="hint" style={{ margin: 0 }}>
            {initial.detected
              ? 'Matéria e assunto preenchidos automaticamente pela página atual. Entra nas estatísticas do Início, de Matérias e de Questões.'
              : 'Entra nas mesmas estatísticas do Início, de Matérias e de Questões.'}
          </p>
        </>
      )}
    </Modal>
  );
}

function Frame({
  tab,
  active,
  onProbe,
  onFocusWeb,
}: {
  tab: WebTab;
  active: boolean;
  onProbe?: (tabId: string, force: boolean) => void;
  onFocusWeb?: () => void;
}) {
  const ref = useRef<any>(null);
  const patch = useWeb((s) => s.patch);
  const probeRef = useRef(onProbe);
  probeRef.current = onProbe;
  const focusWebRef = useRef(onFocusWeb);
  focusWebRef.current = onFocusWeb;

  useEffect(() => {
    if (!bridge.native) { patch(tab.id, { loading: false }); return; }
    const el = ref.current;
    if (!el) return;
    frames.set(tab.id, el);
    const upd = () => {
      try {
        const curUrl = el.getURL();
        patch(tab.id, { canBack: el.canGoBack(), canForward: el.canGoForward(), current: curUrl });
        if (curUrl) useWeb.getState().recordVisit(curUrl, el.getTitle?.() || tab.title);
      } catch {}
    };
    const onFocus = () => { focusWebRef.current?.(); probeRef.current?.(tab.id, false); };
    const on: Record<string, (e: any) => void> = {
      'did-start-loading': () => patch(tab.id, { loading: true }),
      'dom-ready': () => { upd(); probeRef.current?.(tab.id, true); },
      'did-stop-loading': () => { patch(tab.id, { loading: false }); upd(); probeRef.current?.(tab.id, true); },
      'did-fail-load': () => { patch(tab.id, { loading: false }); upd(); },
      'did-navigate': () => { upd(); probeRef.current?.(tab.id, true); },
      'did-navigate-in-page': () => { upd(); probeRef.current?.(tab.id, false); },
      'page-title-updated': (e) => {
        patch(tab.id, { title: e.title });
        try { const u = el.getURL(); if (u && e.title) useWeb.getState().recordVisit(u, e.title); } catch {}
        probeRef.current?.(tab.id, false);
      },
      'page-favicon-updated': (e) => e.favicons?.[0] && patch(tab.id, { favicon: e.favicons[0] }),
      focus: onFocus,
    };
    Object.entries(on).forEach(([k, f]) => el.addEventListener(k, f));
    return () => { Object.entries(on).forEach(([k, f]) => el.removeEventListener(k, f)); frames.delete(tab.id); };
  }, [tab.id]);

  if (!bridge.native) {
    return (
      <div className={`web-frame web-placeholder${active ? ' on' : ''}`}>
        <Globe size={22} />
        <h3>{tab.title || hostOf(tab.current)}</h3>
        <p>Na prévia do navegador os sites não abrem aqui dentro. No app instalado, {hostOf(tab.current)} carrega nesta aba e o seu login fica salvo.</p>
        <p className="web-placeholder-tip">Clique com o botão direito (com ou sem texto selecionado) para usar <b>Perguntar à IA</b>, criar flashcards ou recortar um print.</p>
        <a className="btn" href={tab.current} target="_blank" rel="noreferrer">Abrir {hostOf(tab.current)}</a>
      </div>
    );
  }
  return <webview ref={ref} className={`web-frame${active ? ' on' : ''}`} src={tab.url} partition="persist:vertice-web" allowpopups="true" />;
}

function formatRelativeVisit(ts: number): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'agora';
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `há ${diffH} h`;
  const diffD = Math.floor(diffH / 24);
  if (diffD === 1) return 'ontem';
  if (diffD < 7) return `há ${diffD} d`;
  return new Date(ts).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '');
}

function NewTab({ onPick }: { onPick: (url: string, title?: string, favicon?: string) => void }) {
  const keybindings = useStore((s) => s.data.settings.keybindings);
  const { sites, recents, addSite, updateSite, removeSite, reorderSites, recordVisit, clearRecents } = useWeb();
  const siteCtx = useMenu();
  const [q, setQ] = useState('');
  const [siteModal, setSiteModal] = useState<{ mode: 'add' } | { mode: 'edit'; site: WebSite } | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [dragSite, setDragSite] = useState<{ id: string; over: string | null; after: boolean } | null>(null);

  const hints = [
    { id: 'web:new-tab', label: 'Nova aba' },
    { id: 'web:close-tab', label: 'Fechar aba' },
    { id: 'web:reopen-tab', label: 'Reabrir aba fechada' },
    { id: 'web:next-tab', label: 'Próxima aba' },
    { id: 'web:prev-tab', label: 'Aba anterior' },
    { id: 'web:focus-address', label: 'Focar endereço' },
    { id: 'web:reload', label: 'Recarregar página' },
    { id: 'web:toggle-pin', label: 'Fixar ou desafixar aba' },
  ]
    .map((h) => ({ label: h.label, keys: getBindingLabel(h.id, keybindings) }))
    .filter((h) => Boolean(h.keys));

  const openUrl = (url: string, title?: string) => {
    const normalized = normalizeUrl(url);
    recordVisit(normalized, title);
    onPick(normalized, title);
  };

  const openSiteMenu = (e: React.MouseEvent, site: WebSite) => {
    siteCtx.open(e, [
      { label: 'Editar site', icon: <Pencil />, onClick: () => setSiteModal({ mode: 'edit', site }) },
      { label: 'Remover site', icon: <Trash2 />, danger: true, onClick: () => removeSite(site.id) },
    ]);
  };

  return (
    <div className="new-tab new-tab-b4">
      <div className="new-tab-inner">
        <form
          className="new-tab-search"
          onSubmit={(e) => {
            e.preventDefault();
            if (q.trim()) openUrl(q);
          }}
        >
          <Search size={16} />
          <input
            className="field"
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Endereço do site ou pesquisa no Google"
            aria-label="Endereço do site ou pesquisa no Google"
          />
        </form>

        <section className="nt-section" aria-label="Seus sites">
          <div className="nt-sec-head">
            <h2>Seus sites</h2>
          </div>
          <div className="nt-sites-grid">
            {sites.map((site) => {
              const host = hostOf(site.url);
              const initial = (site.title.trim()[0] || host[0] || '?').toUpperCase();
              const isDragging = dragSite?.id === site.id;
              const isOver = dragSite && dragSite.over === site.id && dragSite.id !== site.id;
              return (
                <div
                  key={site.id}
                  className={`nt-site-card${isDragging ? ' dragging' : ''}${isOver ? (dragSite.after ? ' drop-after' : ' drop-before') : ''}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('application/x-vertice-site', site.id);
                    setDragSite({ id: site.id, over: null, after: false });
                  }}
                  onDragOver={(e) => {
                    if (!dragSite) return;
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const after = e.clientX > rect.left + rect.width / 2;
                    if (dragSite.over !== site.id || dragSite.after !== after) {
                      setDragSite({ id: dragSite.id, over: site.id, after });
                    }
                  }}
                  onDrop={(e) => {
                    if (!dragSite) return;
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const after = e.clientX > rect.left + rect.width / 2;
                    reorderSites(dragSite.id, site.id, after);
                    setDragSite(null);
                  }}
                  onDragEnd={() => setDragSite(null)}
                  onContextMenu={(e) => openSiteMenu(e, site)}
                  role="button"
                  tabIndex={0}
                  onClick={() => openUrl(site.url, site.title)}
                  onKeyDown={(e) => { if (e.key === 'Enter') openUrl(site.url, site.title); }}
                  title={`${site.title} (${host}) — arraste para reordenar`}
                >
                  <span className="nt-site-glyph" aria-hidden="true">{initial}</span>
                  <div className="nt-site-meta">
                    <span className="nt-site-name">{site.title}</span>
                    <span className="nt-site-host">{host}</span>
                  </div>
                  <div className="nt-site-acts" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="icon-btn sm"
                      onClick={() => setSiteModal({ mode: 'edit', site })}
                      aria-label={`Editar ${site.title}`}
                      title="Editar site"
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn sm"
                      onClick={() => removeSite(site.id)}
                      aria-label={`Remover ${site.title}`}
                      title="Remover site"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
            <button
              type="button"
              className="nt-site-add"
              onClick={() => setSiteModal({ mode: 'add' })}
            >
              <Plus size={15} />
              <span>Adicionar site</span>
            </button>
          </div>
        </section>

        <section className="nt-section" aria-label="Últimos acessados">
          <div className="nt-sec-head">
            <h2>Últimos acessados</h2>
            {recents.length > 0 && (
              <button type="button" className="nt-clear-btn" onClick={clearRecents}>
                Limpar
              </button>
            )}
          </div>
          {recents.length === 0 ? (
            <p className="nt-recents-empty">
              Os sites abertos aqui aparecem nesta lista (até 10, salvos só neste computador). Páginas de login e links com token nunca são salvos.
            </p>
          ) : (
            <div className="nt-recents-list">
              {recents.map((item) => (
                <button
                  key={item.url}
                  type="button"
                  className="nt-recent-row"
                  onClick={() => openUrl(item.url, item.title)}
                  title={item.url}
                >
                  <Clock size={14} />
                  <span className="nt-recent-title">{item.title}</span>
                  <span className="nt-recent-host">{hostOf(item.url)}</span>
                  <span className="nt-recent-time num">{formatRelativeVisit(item.visitedAt)}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <div className="nt-footer">
          <button type="button" className="nt-shortcuts-link" onClick={() => setShowShortcuts(true)}>
            Atalhos do navegador
          </button>
        </div>
      </div>

      {siteCtx.node}

      {siteModal && (
        <WebSiteModal
          initial={siteModal.mode === 'edit' ? siteModal.site : undefined}
          onSave={(title, url) => {
            if (siteModal.mode === 'edit') updateSite(siteModal.site.id, { title, url });
            else addSite({ title, url });
            setSiteModal(null);
          }}
          onClose={() => setSiteModal(null)}
        />
      )}

      {showShortcuts && (
        <Modal
          title="Atalhos do navegador"
          onClose={() => setShowShortcuts(false)}
          footer={(close) => <button className="btn" onClick={close}>Fechar</button>}
        >
          <div className="nt-kb-list">
            {hints.map((h) => (
              <div key={h.label} className="nt-kb-row">
                <span>{h.label}</span>
                <kbd>{h.keys}</kbd>
              </div>
            ))}
            <div className="nt-kb-row">
              <span>Fixar ou gerenciar aba</span>
              <span className="faint">Botão direito na aba</span>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function WebSiteModal({
  initial,
  onSave,
  onClose,
}: {
  initial?: WebSite;
  onSave: (title: string, url: string) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initial?.title || '');
  const [url, setUrl] = useState(initial?.url || '');
  const ok = Boolean(title.trim() && url.trim());

  const submit = (close: () => void) => {
    if (!ok) return;
    onSave(title.trim(), url.trim());
    close();
  };

  return (
    <Modal
      title={initial ? 'Editar site' : 'Adicionar site'}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!ok} onClick={() => submit(close)}>
            {initial ? 'Salvar site' : 'Adicionar site'}
          </button>
        </>
      )}
    >
      {(close) => (
        <>
          <div>
            <label className="label" htmlFor="nt-site-title">Nome</label>
            <input
              id="nt-site-title"
              className="field"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: TEC Concursos"
            />
          </div>
          <div>
            <label className="label" htmlFor="nt-site-url">Endereço</label>
            <input
              id="nt-site-url"
              className="field"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && ok && submit(close)}
              placeholder="https://www.tecconcursos.com.br"
            />
          </div>
        </>
      )}
    </Modal>
  );
}
