import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import { Check, Copy, Crop, ExternalLink, GripHorizontal, ImagePlus, Layers, Maximize2, Minimize2, RotateCw, Send, Sparkles, X } from 'lucide-react';
import { bridge, type AiExplainTurn } from '../lib/bridge';
import { startSnipToAi, useAiWidget } from '../lib/aiWidget';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { markdownToFlashcardHtml } from '../lib/fsrs';
import { useDelayedUnmount } from '../lib/motion';
import { compressImageBlobToDataUrl, useScreenSnip } from '../lib/snip';
import { useStore } from '../lib/store';
import { useWeb } from '../lib/web';
import { hostOf } from '../lib/util';

interface AiTurn {
  id: number;
  role: 'user' | 'model';
  text: string;
  images?: string[];
  isInitial?: boolean;
}

const MAX_AI_IMAGES = 4;

function extractImageBlobs(dt: DataTransfer | null): Blob[] {
  if (!dt) return [];
  const blobs: Blob[] = [];
  if (dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) blobs.push(f);
      }
    }
  }
  if (blobs.length === 0 && dt.files && dt.files.length > 0) {
    for (const f of Array.from(dt.files)) {
      if (f.type.startsWith('image/')) blobs.push(f);
    }
  }
  return blobs;
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface WidgetRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const STORAGE_KEY = 'vertice-web-ai-size-v1';
const MIN_W = 300;
const MIN_H = 260;
const DEFAULT_W = 420;
const DEFAULT_H = 520;
const PAD = 12;
const MIN_TOP = 42;

const CURSOR_BY_DIR: Record<ResizeDir, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};

function loadSavedSize(): { w: number; h: number } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.w === 'number' && typeof parsed?.h === 'number' && Number.isFinite(parsed.w) && Number.isFinite(parsed.h)) {
        return { w: Math.max(MIN_W, parsed.w), h: Math.max(MIN_H, parsed.h) };
      }
    }
  } catch {}
  return { w: DEFAULT_W, h: DEFAULT_H };
}

function saveSize(w: number, h: number) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ w: Math.round(w), h: Math.round(h) }));
  } catch {}
}

function clampRect(r: WidgetRect): WidgetRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxW = Math.max(MIN_W, vw - PAD * 2);
  const maxH = Math.max(MIN_H, vh - MIN_TOP - PAD);
  const w = Math.max(Math.min(MIN_W, maxW), Math.min(r.w, maxW));
  const h = Math.max(Math.min(MIN_H, maxH), Math.min(r.h, maxH));
  const maxX = Math.max(PAD, vw - w - PAD);
  const maxY = Math.max(MIN_TOP, vh - h - PAD);
  const x = Math.max(PAD, Math.min(r.x, maxX));
  const y = Math.max(MIN_TOP, Math.min(r.y, maxY));
  return { x, y, w, h };
}

const mdParser = new Marked({ gfm: true, breaks: true });

function renderSafeMarkdown(raw: string): string {
  const html = mdParser.parse(raw, { async: false }) as string;
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'p', 'br', 'strong', 'b', 'em', 'i', 'code', 'pre', 'blockquote',
      'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a',
    ],
    ALLOWED_ATTR: ['href', 'title', 'target', 'rel'],
  });
}

const GOOGLE_AI_MODE_BASE = 'https://www.google.com/search?udm=50';

interface WebFallbackInject {
  text?: string;
  images?: string[];
  autoSubmit?: boolean;
}

interface WebFallbackSession {
  id: number;
  url: string;
  inject?: WebFallbackInject | null;
}

function buildAiWebPrompt(excerpt: string, question?: string, hasImages?: boolean): string {
  const ex = excerpt.trim();
  const q = (question || '').trim();
  if (ex && q) return `${q}\n\nTrecho:\n"""\n${ex}\n"""`;
  if (ex) return `Explique de forma clara e objetiva para concurso:\n\n${ex}`;
  if (q) return q;
  if (hasImages) return 'Analise a imagem enviada e explique de forma clara e objetiva para concurso.';
  return '';
}

function googleAiModeUrl(excerpt: string, question?: string): string {
  const full = buildAiWebPrompt(excerpt, question, false);
  if (!full) return GOOGLE_AI_MODE_BASE;
  // Limite seguro para URL ao abrir em nova aba (mantém sem cortar frases curtas/médias)
  let trimmed = full;
  while (encodeURIComponent(trimmed).length > 1750 && trimmed.length > 200) {
    trimmed = trimmed.slice(0, Math.floor(trimmed.length * 0.85)).trimEnd();
  }
  return `${GOOGLE_AI_MODE_BASE}&q=${encodeURIComponent(trimmed)}`;
}

const QUICK_PROMPTS = [
  { label: 'Simplificar', prompt: 'Explique esse trecho de forma ainda mais simples e direta, em poucas linhas.' },
  { label: 'Exemplo prático', prompt: 'Dê um exemplo prático ou caso concreto que ilustre esse trecho.' },
  { label: 'Como cai em prova', prompt: 'Como esse ponto costuma ser cobrado em provas de concurso e quais pegadinhas devo observar?' },
] as const;

export default function BrowserAiWidget() {
  const request = useAiWidget((s) => s.request);
  const pendingImagePush = useAiWidget((s) => s.pendingImagePush);
  const clearPendingImagePush = useAiWidget((s) => s.clearPendingImagePush);
  const onClose = useAiWidget((s) => s.close);
  const snipActive = useScreenSnip((s) => Boolean(s.request));
  const { rendered: activeRequest, closing } = useDelayedUnmount(request, 185);

  const [turns, setTurns] = useState<AiTurn[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [webFallback, setWebFallback] = useState<WebFallbackSession | null>(null);
  const [webInjectState, setWebInjectState] = useState<'idle' | 'sending' | 'manual'>('idle');
  const [followUp, setFollowUp] = useState('');
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [boundsAnim, setBoundsAnim] = useState(false);
  const [rect, setRect] = useState<WidgetRect | null>(null);
  const [interaction, setInteraction] = useState<{ kind: 'drag' | 'resize'; cursor: string } | null>(null);

  const widgetRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const webviewRef = useRef<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const boundsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqSeqRef = useRef(0);
  const turnSeqRef = useRef(1);
  const webSessionSeqRef = useRef(1);
  const injectedSessionRef = useRef<number>(0);
  const lastInjectPayloadRef = useRef<WebFallbackInject | null>(null);
  const rectRef = useRef<WidgetRect | null>(null);
  const prevRectRef = useRef<WidgetRect | null>(null);
  const pendingImagesRef = useRef<string[]>(pendingImages);
  rectRef.current = rect;
  pendingImagesRef.current = pendingImages;

  const currentReq = request ?? activeRequest;
  const excerpt = currentReq?.text?.trim() || '';
  const pageTitle = currentReq?.title?.trim() || '';
  const pageUrl = currentReq?.url?.trim() || '';
  const sourceBadge = useMemo(() => {
    if (currentReq?.sourceLabel?.trim()) return currentReq.sourceLabel.trim();
    if (pageUrl && /^https?:/i.test(pageUrl)) return hostOf(pageUrl);
    if (pageTitle) return pageTitle;
    return '';
  }, [currentReq?.sourceLabel, pageUrl, pageTitle]);

  // Inicializa posição e tamanho dentro da janela ao abrir o widget
  useEffect(() => {
    if (!request) return;
    setRect((cur) => {
      if (cur) return clampRect(cur);
      const saved = loadSavedSize();
      const vw = window.innerWidth;
      const drawerOffset = parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--fc-drawer-offset') || '0',
      ) || 0;
      const preferredX = drawerOffset > 0 ? vw - drawerOffset - saved.w - 16 : vw - saved.w - 20;
      return clampRect({ x: preferredX, y: 56, w: saved.w, h: saved.h });
    });
  }, [request]);

  // Mantém o widget dentro dos limites quando a janela do app mudar de tamanho
  useEffect(() => {
    if (!activeRequest) return;
    const onResize = () => setRect((cur) => (cur ? clampRect(cur) : cur));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [activeRequest]);

  // Limpa timer de animação de redimensionamento ao desmontar
  useEffect(() => () => {
    if (boundsTimerRef.current) clearTimeout(boundsTimerRef.current);
  }, []);

  // Evita conflito com regiões arrastáveis da janela do Electron durante drag/resize
  useEffect(() => {
    const active = Boolean(interaction);
    document.documentElement.classList.toggle('tasks-dragging', active);
    return () => {
      document.documentElement.classList.remove('tasks-dragging');
    };
  }, [interaction]);

  const attachImageBlobs = useCallback(async (blobs: Blob[]) => {
    if (!blobs.length) return;
    const encoded: string[] = [];
    for (const blob of blobs.slice(0, MAX_AI_IMAGES)) {
      const dataUrl = await compressImageBlobToDataUrl(blob, 1400);
      if (dataUrl) encoded.push(dataUrl);
    }
    if (!encoded.length) {
      useStore.getState().notify('Não foi possível ler a imagem da área de transferência.');
      return;
    }
    const room = Math.max(0, MAX_AI_IMAGES - pendingImagesRef.current.length);
    const truncated = room === 0 || encoded.length > room;
    if (room > 0) {
      setPendingImages((prev) => {
        const curRoom = Math.max(0, MAX_AI_IMAGES - prev.length);
        if (curRoom === 0) return prev;
        const next = [...prev, ...encoded.slice(0, curRoom)];
        pendingImagesRef.current = next;
        return next;
      });
    }
    if (truncated) {
      useStore.getState().notify(`Máximo de ${MAX_AI_IMAGES} imagens por mensagem.`);
    }
    setTimeout(() => inputRef.current?.focus(), 20);
  }, []);

  // Permite colar imagens com Ctrl+V mesmo sem o cursor dentro do campo de texto do widget
  useEffect(() => {
    if (!activeRequest || closing || webFallback) return;
    const onWindowPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      // Eventos disparados dentro do próprio widget são tratados no onPaste do React
      if (target && widgetRef.current?.contains(target)) return;
      // Não interfere ao colar em outros campos ou editores abertos (ex.: editor de flashcards ou resumos)
      if (target?.closest('input, textarea, [contenteditable="true"], [contenteditable=""], .fc-modal, .modal, .sum-editor, webview')) return;
      const blobs = extractImageBlobs(e.clipboardData);
      if (!blobs.length) return;
      e.preventDefault();
      void attachImageBlobs(blobs);
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [activeRequest, closing, webFallback, attachImageBlobs]);

  const runWebviewInject = useCallback(async (payload: WebFallbackInject) => {
    const wv = webviewRef.current;
    if (!wv || !bridge.injectAiWebview) {
      setWebInjectState('manual');
      return;
    }
    let wcId = 0;
    try {
      wcId = typeof wv.getWebContentsId === 'function' ? Number(wv.getWebContentsId()) : 0;
    } catch {
      wcId = 0;
    }
    if (!wcId) {
      setWebInjectState('manual');
      return;
    }
    lastInjectPayloadRef.current = payload;
    setWebInjectState('sending');
    try {
      wv.focus?.();
    } catch {}
    const res = await bridge.injectAiWebview({
      webContentsId: wcId,
      text: payload.text,
      images: payload.images,
      autoSubmit: payload.autoSubmit,
    });
    if (res?.ok) {
      setWebInjectState('idle');
    } else {
      setWebInjectState('manual');
    }
  }, []);

  // Injeta texto completo e/ou imagens no Modo IA assim que o <webview> terminar de carregar
  useEffect(() => {
    if (!webFallback?.inject || !bridge.native) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const sessionId = webFallback.id;
    const payload = webFallback.inject;

    const trigger = () => {
      if (injectedSessionRef.current === sessionId) return;
      injectedSessionRef.current = sessionId;
      void runWebviewInject(payload);
    };

    const onDomReady = () => trigger();
    wv.addEventListener('dom-ready', onDomReady);
    return () => {
      wv.removeEventListener('dom-ready', onDomReady);
    };
  }, [webFallback, runWebviewInject]);

  const runQuery = useCallback(
    async (opts: {
      excerptText: string;
      question?: string;
      images?: string[];
      history: AiExplainTurn[];
      isInitial?: boolean;
      pageTitleOverride?: string;
      pageUrlOverride?: string;
    }) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++reqSeqRef.current;

      setLoading(true);
      setError(null);
      setWebFallback(null);
      setWebInjectState('idle');

      const resolvedTitle = (opts.pageTitleOverride ?? pageTitle).trim();
      const resolvedUrl = (opts.pageUrlOverride ?? pageUrl).trim();

      const res = await bridge.askAi(
        {
          excerpt: opts.excerptText,
          question: opts.question,
          images: opts.images?.length ? opts.images : undefined,
          pageTitle: resolvedTitle || undefined,
          pageUrl: resolvedUrl || undefined,
          history: opts.history.length ? opts.history : undefined,
        },
        ctrl.signal,
      );

      if (seq !== reqSeqRef.current) return;
      setLoading(false);

      if (res.ok) {
        setTurns((prev) => [
          ...prev,
          { id: turnSeqRef.current++, role: 'model', text: res.text, isInitial: opts.isInitial },
        ]);
      } else if (res.noKey && bridge.native && (opts.excerptText || opts.question || opts.images?.length)) {
        // No Electron sem chave de API, abre o Modo IA do Google no widget e envia texto completo e/ou imagens
        const hasImgs = Boolean(opts.images && opts.images.length > 0);
        const prompt = buildAiWebPrompt(opts.excerptText, opts.question, hasImgs);
        const canUseDirectUrl = !hasImgs && !prompt.includes('\n') && encodeURIComponent(prompt).length <= 900;
        const nextId = ++webSessionSeqRef.current;
        if (canUseDirectUrl) {
          setWebFallback({
            id: nextId,
            url: `${GOOGLE_AI_MODE_BASE}&q=${encodeURIComponent(prompt)}`,
            inject: null,
          });
          setWebInjectState('idle');
        } else {
          const injectPayload: WebFallbackInject = {
            text: prompt || undefined,
            images: hasImgs ? opts.images : undefined,
            autoSubmit: true,
          };
          lastInjectPayloadRef.current = injectPayload;
          setWebFallback({
            id: nextId,
            url: GOOGLE_AI_MODE_BASE,
            inject: injectPayload,
          });
          setWebInjectState('sending');
        }
      } else if (res.noKey && opts.images?.length) {
        setError('Para enviar imagens para a IA nesta prévia, configure a chave da API Gemini (GEMINI_API_KEY).');
      } else {
        setError(res.error || 'Não foi possível obter a explicação do Gemini.');
      }
    },
    [pageTitle, pageUrl],
  );

  // Dispara nova explicação sempre que um novo trecho chegar
  useEffect(() => {
    if (!request) {
      abortRef.current?.abort();
      setInteraction(null);
      return;
    }
    abortRef.current?.abort();
    setTurns([]);
    setError(null);
    setWebFallback(null);
    setWebInjectState('idle');
    setFollowUp('');
    const initialImages = request.images?.length ? request.images.slice(0, MAX_AI_IMAGES) : [];
    pendingImagesRef.current = initialImages;
    setPendingImages(initialImages);
    setDragOver(false);
    if (request.text.trim()) {
      runQuery({
        excerptText: request.text.trim(),
        history: [],
        isInitial: true,
        pageTitleOverride: request.title?.trim() || '',
        pageUrlOverride: request.url?.trim() || '',
      });
    } else {
      setLoading(false);
      setTimeout(() => inputRef.current?.focus(), 60);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [request?.id]);

  // Recebe prints recortados enviados enquanto o widget já estava aberto
  useEffect(() => {
    if (!pendingImagePush) return;
    const { dataUrl } = pendingImagePush;
    clearPendingImagePush();
    // Se o Modo IA já estiver aberto no widget, cola o print direto na conversa em andamento
    if (webFallback && bridge.native && webviewRef.current) {
      setTimeout(() => {
        void runWebviewInject({ images: [dataUrl], autoSubmit: false });
      }, 60);
      return;
    }
    if (pendingImagesRef.current.length >= MAX_AI_IMAGES) {
      useStore.getState().notify(`Máximo de ${MAX_AI_IMAGES} imagens por mensagem.`);
    } else {
      setPendingImages((prev) => {
        if (prev.length >= MAX_AI_IMAGES) return prev;
        const next = [...prev, dataUrl];
        pendingImagesRef.current = next;
        return next;
      });
    }
    setTimeout(() => inputRef.current?.focus(), 40);
  }, [pendingImagePush, clearPendingImagePush, webFallback, runWebviewInject]);

  // Rola para o final ao receber nova resposta
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [turns.length, loading]);

  if (!activeRequest) return null;

  const sendQuestion = (rawQ: string, imgsOverride?: string[]) => {
    const q = rawQ.trim();
    const imgs = imgsOverride ?? pendingImages;
    if ((!q && imgs.length === 0) || loading || closing) return;
    setFollowUp('');
    if (!imgsOverride) setPendingImages([]);
    const history: AiExplainTurn[] = turns.map((t) => ({
      role: t.role,
      text: t.text,
      images: t.images?.length ? t.images : undefined,
    }));
    setTurns((prev) => [
      ...prev,
      { id: turnSeqRef.current++, role: 'user', text: q, images: imgs.length ? imgs : undefined },
    ]);
    runQuery({ excerptText: excerpt, question: q || undefined, images: imgs.length ? imgs : undefined, history });
  };

  const handleWidgetPaste = (e: React.ClipboardEvent) => {
    if (e.defaultPrevented || webFallback) return;
    const blobs = extractImageBlobs(e.clipboardData);
    if (!blobs.length) return;
    e.preventDefault();
    e.stopPropagation();
    void attachImageBlobs(blobs);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    if (!dragOver) setDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!widgetRef.current?.contains(e.relatedTarget as Node | null)) {
      setDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    setDragOver(false);
    const blobs = extractImageBlobs(e.dataTransfer);
    if (!blobs.length) return;
    e.preventDefault();
    void attachImageBlobs(blobs);
  };

  const retryLast = () => {
    if (loading) return;
    if (turns.length === 0) {
      if (excerpt) runQuery({ excerptText: excerpt, history: [], isInitial: true });
      return;
    }
    const last = turns[turns.length - 1];
    if (last.role === 'user') {
      const history: AiExplainTurn[] = turns.slice(0, -1).map((t) => ({
        role: t.role,
        text: t.text,
        images: t.images?.length ? t.images : undefined,
      }));
      runQuery({
        excerptText: excerpt,
        question: last.text || undefined,
        images: last.images?.length ? last.images : undefined,
        history,
      });
    } else if (excerpt) {
      setTurns([]);
      runQuery({ excerptText: excerpt, history: [], isInitial: true });
    }
  };

  const copyTurn = async (turn: AiTurn) => {
    try {
      await navigator.clipboard.writeText(turn.text);
      setCopiedId(turn.id);
      setTimeout(() => setCopiedId((cur) => (cur === turn.id ? null : cur)), 1600);
    } catch {}
  };

  const currentRect = (): WidgetRect => {
    if (rectRef.current) return rectRef.current;
    const box = widgetRef.current;
    if (box) {
      const br = box.getBoundingClientRect();
      return { x: br.left, y: br.top, w: br.width, h: br.height };
    }
    return clampRect({ x: window.innerWidth - DEFAULT_W - 20, y: 56, w: DEFAULT_W, h: DEFAULT_H });
  };

  const startDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const init = currentRect();
    setInteraction({ kind: 'drag', cursor: 'grabbing' });

    const onMove = (ev: MouseEvent) => {
      setRect(clampRect({
        ...init,
        x: init.x + (ev.clientX - startX),
        y: init.y + (ev.clientY - startY),
      }));
    };
    const onUp = () => {
      setInteraction(null);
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
    const init = currentRect();
    let latest = init;
    setExpanded(false);
    setInteraction({ kind: 'resize', cursor: CURSOR_BY_DIR[dir] });

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let { x, y, w, h } = init;

      if (dir.includes('e')) {
        w = Math.max(MIN_W, Math.min(vw - x - PAD, init.w + dx));
      }
      if (dir.includes('s')) {
        h = Math.max(MIN_H, Math.min(vh - y - PAD, init.h + dy));
      }
      if (dir.includes('w')) {
        const maxLeft = init.x + init.w - MIN_W;
        const newX = Math.max(PAD, Math.min(maxLeft, init.x + dx));
        w = init.w + (init.x - newX);
        x = newX;
      }
      if (dir.includes('n')) {
        const maxTop = init.y + init.h - MIN_H;
        const newY = Math.max(MIN_TOP, Math.min(maxTop, init.y + dy));
        h = init.h + (init.y - newY);
        y = newY;
      }

      latest = clampRect({ x, y, w, h });
      setRect(latest);
    };

    const onUp = () => {
      setInteraction(null);
      saveSize(latest.w, latest.h);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  const toggleExpand = () => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cur = currentRect();

    if (boundsTimerRef.current) clearTimeout(boundsTimerRef.current);
    setBoundsAnim(true);
    boundsTimerRef.current = setTimeout(() => {
      boundsTimerRef.current = null;
      setBoundsAnim(false);
    }, 260);

    if (!expanded) {
      prevRectRef.current = cur;
      const targetW = Math.min(Math.max(580, Math.round(vw * 0.52)), vw - PAD * 2);
      const targetH = Math.min(Math.max(620, Math.round(vh * 0.82)), vh - MIN_TOP - PAD);
      const next = clampRect({ x: cur.x + cur.w - targetW, y: cur.y, w: targetW, h: targetH });
      setRect(next);
      setExpanded(true);
    } else {
      const restore = prevRectRef.current || { x: vw - DEFAULT_W - 20, y: 56, w: DEFAULT_W, h: DEFAULT_H };
      const next = clampRect(restore);
      setRect(next);
      saveSize(next.w, next.h);
      setExpanded(false);
    }
  };

  const openInTab = () => {
    const query = excerpt || turns[0]?.text || '';
    if (!query) {
      useWeb.getState().open('https://gemini.google.com/app', { title: 'Gemini' });
    } else {
      const short = query.slice(0, 26) + (query.length > 26 ? '…' : '');
      useWeb.getState().open(googleAiModeUrl(query), { title: `Gemini · ${short}` });
    }
    useStore.getState().go('web');
  };

  const hasAnswer = turns.some((t) => t.role === 'model');
  const interacting = Boolean(interaction);

  return (
    <>
      {interacting && !snipActive && (
        <div
          className="web-ai-shield"
          style={{ cursor: interaction?.cursor }}
          aria-hidden="true"
        />
      )}
      <aside
        ref={widgetRef}
        tabIndex={-1}
        className={`web-ai-widget${interacting ? ' dragging' : ''}${boundsAnim && !interacting ? ' bounds-anim' : ''}${dragOver ? ' drag-over' : ''}${closing ? ' closing' : ''}`}
        style={{
          ...(rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h, right: 'auto' } : {}),
          ...(snipActive ? { display: 'none' } : {}),
        }}
        role="dialog"
        aria-label="Explicação da IA (Gemini)"
        onMouseDown={(e) => e.stopPropagation()}
        onPaste={handleWidgetPaste}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}
      >
        <div className="ai-resizer n" onMouseDown={(e) => startResize('n', e)} />
        <div className="ai-resizer s" onMouseDown={(e) => startResize('s', e)} />
        <div className="ai-resizer e" onMouseDown={(e) => startResize('e', e)} />
        <div className="ai-resizer w" onMouseDown={(e) => startResize('w', e)} />
        <div className="ai-resizer ne" onMouseDown={(e) => startResize('ne', e)} />
        <div className="ai-resizer nw" onMouseDown={(e) => startResize('nw', e)} />
        <div className="ai-resizer sw" onMouseDown={(e) => startResize('sw', e)} />
        <div className="ai-resizer se" onMouseDown={(e) => startResize('se', e)} title="Arraste para ajustar o tamanho" />

        <div
          className="web-ai-head"
          onMouseDown={startDrag}
          onDragStart={(e) => e.preventDefault()}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            toggleExpand();
          }}
          title="Arraste para mover o widget"
        >
          <div className="web-ai-title">
            <Sparkles size={14} className="web-ai-ico" />
            <b>Gemini</b>
            {sourceBadge && <span className="web-ai-host" title={sourceBadge}>{sourceBadge}</span>}
          </div>
          <div className="web-ai-head-acts">
            <GripHorizontal size={14} className="web-ai-grip" aria-hidden="true" />
            {webFallback && (
              <button
                className="icon-btn sm"
                onClick={() => startSnipToAi({
                  url: pageUrl || undefined,
                  title: pageTitle || undefined,
                  sourceLabel: activeRequest?.sourceLabel,
                })}
                aria-label="Recortar print e colar neste chat"
                title="Recortar print e colar neste chat"
              >
                <Crop size={13} />
              </button>
            )}
            <button
              className="icon-btn sm"
              onClick={toggleExpand}
              aria-label={expanded ? 'Restaurar tamanho do widget' : 'Expandir widget'}
              title={expanded ? 'Restaurar tamanho' : 'Expandir'}
            >
              {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
            <button
              className="icon-btn sm"
              onClick={openInTab}
              aria-label="Abrir em nova aba"
              title="Abrir em nova aba no Modo IA"
            >
              <ExternalLink size={13} />
            </button>
            <button
              className="icon-btn sm"
              onClick={onClose}
              aria-label="Fechar explicação da IA"
              title="Fechar (Esc)"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {webFallback && bridge.native ? (
          <div className="web-ai-webview-wrap">
            {webInjectState !== 'idle' && (
              <div className="web-ai-webview-banner" role="status">
                {webInjectState === 'sending' ? (
                  <>
                    <span className="spin" />
                    <span>Enviando conteúdo para o Modo IA…</span>
                  </>
                ) : (
                  <>
                    <span>Copiado na área de transferência — clique no campo abaixo e aperte <b>Ctrl+V</b>.</span>
                    <div className="web-ai-webview-banner-acts">
                      {lastInjectPayloadRef.current && (
                        <button
                          type="button"
                          className="web-ai-mini-btn"
                          onClick={() => lastInjectPayloadRef.current && void runWebviewInject(lastInjectPayloadRef.current)}
                        >
                          <RotateCw size={11} />Tentar colar
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn sm"
                        onClick={() => setWebInjectState('idle')}
                        aria-label="Dispensar aviso"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
            <div className="web-ai-webview-stage">
              <webview
                ref={webviewRef}
                key={webFallback.id}
                src={webFallback.url}
                className="web-ai-webview"
                partition="persist:vertice-web"
              />
            </div>
          </div>
        ) : (
          <>
            <div className="web-ai-body" ref={scrollRef}>
              {!excerpt && turns.length === 0 && !loading && !error && (
                <div className="web-ai-empty">
                  <p>
                    {pendingImages.length > 0 ? (
                      <>
                        {pendingImages.length === 1 ? 'Print anexado.' : `${pendingImages.length} prints anexados.`} Aperte <b>Enter</b> para enviar agora ou escreva sua pergunta abaixo.
                      </>
                    ) : (
                      <>
                        Selecione qualquer trecho no app, clique com o botão direito e escolha <b>Perguntar à IA</b> ou <b>Recortar print para IA</b> — ou escreva sua dúvida e cole imagens com <b>Ctrl+V</b> abaixo.
                      </>
                    )}
                  </p>
                </div>
              )}

              {turns.map((turn) => (
                <div key={turn.id} className={`web-ai-turn ${turn.role}`}>
                  {turn.role === 'user' ? (
                    <div className="web-ai-user-msg">
                      {turn.images && turn.images.length > 0 && (
                        <div className="web-ai-user-imgs">
                          {turn.images.map((src, idx) => (
                            <img key={idx} src={src} alt={`Imagem anexada ${idx + 1}`} className="web-ai-user-img" />
                          ))}
                        </div>
                      )}
                      {turn.text && <div>{turn.text}</div>}
                    </div>
                  ) : (
                    <div className="web-ai-model-msg">
                      <div
                        className="web-ai-md"
                        onClick={(e) => {
                          const anchor = (e.target as HTMLElement).closest('a');
                          if (!anchor) return;
                          const href = anchor.getAttribute('href');
                          if (href && /^https?:/i.test(href)) {
                            e.preventDefault();
                            useWeb.getState().open(href);
                            useStore.getState().go('web');
                          }
                        }}
                        dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(turn.text) }}
                      />
                      <div className="web-ai-msg-acts">
                        <button className="web-ai-mini-btn" onClick={() => copyTurn(turn)}>
                          {copiedId === turn.id ? <><Check size={12} />Copiado</> : <><Copy size={12} />Copiar</>}
                        </button>
                        <button
                          className="web-ai-mini-btn"
                          onClick={() => {
                            openFlashcardModal({
                              front: excerpt ? markdownToFlashcardHtml(excerpt.slice(0, 400)) : '',
                              back: markdownToFlashcardHtml(turn.text),
                              aiSourceText: excerpt ? `${excerpt}\n\n${turn.text}` : turn.text,
                              source: activeRequest?.url
                                ? { kind: 'web', url: activeRequest.url, title: activeRequest.title || sourceBadge }
                                : activeRequest?.title
                                  ? { kind: 'manual', title: activeRequest.title }
                                  : undefined,
                            });
                          }}
                          title="Transformar esta explicação em flashcard"
                        >
                          <Layers size={12} />Flashcard
                        </button>
                        {turn.isInitial && (
                          <button className="web-ai-mini-btn" onClick={retryLast} disabled={loading}>
                            <RotateCw size={12} />Refazer
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {loading && (
                <div className="web-ai-loading" role="status">
                  <span className="spin" />
                  <span>Explicando com o Gemini…</span>
                </div>
              )}

              {error && !loading && (
                <div className="web-ai-error" role="alert">
                  <p>{error}</p>
                  <div className="web-ai-error-acts">
                    <button className="btn" onClick={retryLast}>
                      <RotateCw size={13} />Tentar de novo
                    </button>
                    <button className="btn ghost" onClick={openInTab}>
                      <ExternalLink size={13} />Abrir no Modo IA
                    </button>
                  </div>
                </div>
              )}

              {hasAnswer && !loading && (
                <div className="web-ai-chips" aria-label="Ações rápidas">
                  {QUICK_PROMPTS.map((item) => (
                    <button
                      key={item.label}
                      className="web-ai-chip"
                      onClick={() => sendQuestion(item.prompt, [])}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {pendingImages.length > 0 && (
              <div className="web-ai-attach-strip" aria-label="Imagens anexadas">
                {pendingImages.map((src, idx) => (
                  <div key={idx} className="web-ai-attach-thumb">
                    <img src={src} alt={`Prévia ${idx + 1}`} />
                    <button
                      type="button"
                      className="web-ai-attach-rm"
                      onClick={() => setPendingImages((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Remover imagem"
                      title="Remover imagem"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form
              className="web-ai-foot"
              onSubmit={(e) => {
                e.preventDefault();
                sendQuestion(followUp);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  const files = Array.from(e.target.files || []).filter((f) => f.type.startsWith('image/'));
                  e.target.value = '';
                  if (files.length) void attachImageBlobs(files);
                }}
              />
              <button
                type="button"
                className="web-ai-attach-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={pendingImages.length >= MAX_AI_IMAGES}
                aria-label="Anexar imagem"
                title="Anexar imagem (ou cole com Ctrl+V)"
              >
                <ImagePlus size={15} />
              </button>
              <button
                type="button"
                className="web-ai-attach-btn"
                onClick={() => startSnipToAi({
                  url: pageUrl || undefined,
                  title: pageTitle || undefined,
                  sourceLabel: activeRequest?.sourceLabel,
                })}
                disabled={pendingImages.length >= MAX_AI_IMAGES}
                aria-label="Recortar print para IA"
                title="Recortar print da tela para a IA"
              >
                <Crop size={15} />
              </button>
              <input
                ref={inputRef}
                className="web-ai-input"
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                placeholder={
                  pendingImages.length > 0
                    ? 'Opcional: escreva sua pergunta sobre a imagem…'
                    : excerpt
                      ? 'Perguntar mais ou colar imagem (Ctrl+V)…'
                      : 'Digite sua dúvida ou cole uma imagem (Ctrl+V)…'
                }
                aria-label="Perguntar ao Gemini"
              />
              <button
                type="submit"
                className="web-ai-send"
                disabled={loading || (!followUp.trim() && pendingImages.length === 0)}
                aria-label="Enviar pergunta"
                title="Enviar"
              >
                <Send size={14} />
              </button>
            </form>
          </>
        )}
      </aside>
    </>
  );
}
