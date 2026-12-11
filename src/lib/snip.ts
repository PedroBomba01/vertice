import { create } from 'zustand';
import type { FlashcardSource } from './types';

export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenSnipRequest {
  /** Rótulo curto de ajuda exibido na barra superior do recorte */
  hint?: string;
  /** Contexto padrão quando o recorte abrir diretamente um novo flashcard */
  subjectId?: string;
  topicId?: string;
  source?: FlashcardSource;
  /** Callback customizado (ex.: inserir print direto num campo aberto do modal de flashcard) */
  onCaptured?: (dataUrl: string) => void;
  onCancel?: () => void;
}

interface SnipStore {
  request: ScreenSnipRequest | null;
  start: (req: ScreenSnipRequest) => void;
  close: () => void;
}

export const useScreenSnip = create<SnipStore>((set) => ({
  request: null,
  start: (request) => set({ request }),
  close: () => set({ request: null }),
}));

export function startScreenSnip(req: ScreenSnipRequest = {}) {
  useScreenSnip.getState().start(req);
}

export function cancelScreenSnip() {
  const req = useScreenSnip.getState().request;
  useScreenSnip.getState().close();
  req?.onCancel?.();
}

/**
 * Converte um Blob/File de imagem (colado ou escolhido) em Data URL seguro
 * e dimensionado (máx. 1600px) para manter o armazenamento leve e rápido.
 */
export function compressImageBlobToDataUrl(blob: Blob, maxWidth = 1600): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      if (!raw) {
        resolve(null);
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(raw) ? raw : null);
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!w || !h) {
            resolve(null);
            return;
          }
          const scale = w > maxWidth ? maxWidth / w : 1;
          const outW = Math.max(1, Math.round(w * scale));
          const outH = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0, outW, outH);
          if (outW * outH <= 320000 && blob.type === 'image/png') {
            resolve(canvas.toDataURL('image/png'));
          } else {
            resolve(canvas.toDataURL('image/jpeg', 0.9));
          }
        } catch {
          resolve(/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(raw) ? raw : null);
        }
      };
      img.src = raw;
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Converte um elemento <img> já carregado na página (ex.: imagem de um Resumo) em Data URL seguro.
 */
export function imageElementToDataUrl(img: HTMLImageElement, maxWidth = 1600): string | null {
  try {
    const src = img.currentSrc || img.src || '';
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(src) && src.length < 400_000) {
      return src;
    }
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const scale = w > maxWidth ? maxWidth / w : 1;
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, outW, outH);
    return outW * outH <= 320000 ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return null;
  }
}

function rectsIntersect(a: CaptureRect, b: DOMRect): boolean {
  return !(b.right <= a.x || b.left >= a.x + a.width || b.bottom <= a.y || b.top >= a.y + a.height);
}

/**
 * Captura de fallback para a prévia no navegador (sem Electron):
 * 1) Compõe diretamente elementos <canvas> (como páginas de PDF) e <img> sobrepostos ao recorte;
 * 2) Se a área selecionada for texto/HTML (como Resumos), desenha uma captura nítida via Canvas
 *    ou usa getDisplayMedia quando disponível.
 */
export async function captureRectInBrowser(rect: CaptureRect): Promise<string | null> {
  const x = Math.max(0, Math.round(rect.x));
  const y = Math.max(0, Math.round(rect.y));
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  // 1) Verifica se existem canvases (PDFs) ou imagens visíveis dentro do recorte
  const canvases = Array.from(document.querySelectorAll('canvas')).filter((c) => {
    const r = c.getBoundingClientRect();
    return r.width > 4 && r.height > 4 && rectsIntersect({ x, y, width: w, height: h }, r);
  });
  const images = Array.from(document.querySelectorAll('img')).filter((img) => {
    if (!img.complete || img.naturalWidth === 0) return false;
    const r = img.getBoundingClientRect();
    return r.width > 4 && r.height > 4 && rectsIntersect({ x, y, width: w, height: h }, r);
  });

  if (canvases.length > 0 || images.length > 0) {
    const out = document.createElement('canvas');
    out.width = Math.round(w * dpr);
    out.height = Math.round(h * dpr);
    const ctx = out.getContext('2d');
    if (ctx) {
      ctx.scale(dpr, dpr);
      const isLight = document.documentElement.getAttribute('data-theme') === 'light';
      ctx.fillStyle = isLight ? '#ffffff' : '#111111';
      ctx.fillRect(0, 0, w, h);

      let drewSomething = false;
      for (const c of canvases) {
        try {
          const r = c.getBoundingClientRect();
          const ix = Math.max(x, r.left);
          const iy = Math.max(y, r.top);
          const ir = Math.min(x + w, r.right);
          const ib = Math.min(y + h, r.bottom);
          const iw = ir - ix;
          const ih = ib - iy;
          if (iw <= 1 || ih <= 1) continue;
          const sx = ((ix - r.left) / r.width) * c.width;
          const sy = ((iy - r.top) / r.height) * c.height;
          const sw = (iw / r.width) * c.width;
          const sh = (ih / r.height) * c.height;
          ctx.drawImage(c, sx, sy, sw, sh, ix - x, iy - y, iw, ih);
          drewSomething = true;
        } catch {
          // ignora canvas tainted
        }
      }
      for (const img of images) {
        try {
          const r = img.getBoundingClientRect();
          const ix = Math.max(x, r.left);
          const iy = Math.max(y, r.top);
          const ir = Math.min(x + w, r.right);
          const ib = Math.min(y + h, r.bottom);
          const iw = ir - ix;
          const ih = ib - iy;
          if (iw <= 1 || ih <= 1) continue;
          const sx = ((ix - r.left) / r.width) * img.naturalWidth;
          const sy = ((iy - r.top) / r.height) * img.naturalHeight;
          const sw = (iw / r.width) * img.naturalWidth;
          const sh = (ih / r.height) * img.naturalHeight;
          ctx.drawImage(img, sx, sy, sw, sh, ix - x, iy - y, iw, ih);
          drewSomething = true;
        } catch {
          // ignora imagem cross-origin
        }
      }
      if (drewSomething) {
        try {
          return out.width * out.height <= 320000 ? out.toDataURL('image/png') : out.toDataURL('image/jpeg', 0.9);
        } catch {
          // fallback abaixo
        }
      }
    }
  }

  // 2) Tenta captura da aba via getDisplayMedia (quando o navegador permitir)
  if (typeof navigator !== 'undefined' && navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'browser' } as MediaTrackConstraints,
        audio: false,
        // @ts-expect-error preferCurrentTab é suportado no Chromium
        preferCurrentTab: true,
      });
      try {
        const video = document.createElement('video');
        video.srcObject = stream;
        video.muted = true;
        await video.play();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (vw > 0 && vh > 0 && window.innerWidth > 0 && window.innerHeight > 0) {
          const scaleX = vw / window.innerWidth;
          const scaleY = vh / window.innerHeight;
          const sx = Math.max(0, Math.round(x * scaleX));
          const sy = Math.max(0, Math.round(y * scaleY));
          const sw = Math.max(1, Math.min(vw - sx, Math.round(w * scaleX)));
          const sh = Math.max(1, Math.min(vh - sy, Math.round(h * scaleY)));
          const outW = Math.min(1600, sw);
          const outH = Math.max(1, Math.round((sh * outW) / sw));
          const out = document.createElement('canvas');
          out.width = outW;
          out.height = outH;
          const ctx = out.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
            return outW * outH <= 320000 ? out.toDataURL('image/png') : out.toDataURL('image/jpeg', 0.9);
          }
        }
      } finally {
        stream.getTracks().forEach((t) => t.stop());
      }
    } catch {
      // usuário cancelou ou ambiente bloqueou getDisplayMedia
    }
  }

  // 3) Fallback para área de texto/DOM na prévia (renderiza o texto contido na região num snapshot limpo)
  const centerEl = document.elementFromPoint(x + w / 2, y + h / 2) as HTMLElement | null;
  const block = centerEl?.closest('article, .sum-md, .web-frame, .page, main') as HTMLElement | null;
  if (block) {
    const textNodes: string[] = [];
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const val = (node.nodeValue || '').trim();
      if (!val) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && rectsIntersect({ x, y, width: w, height: h }, r)) {
        textNodes.push(val);
      }
    }
    if (textNodes.length > 0) {
      const out = document.createElement('canvas');
      const pad = 20;
      const cw = Math.max(320, Math.min(1200, w));
      const fontSize = 15;
      const lineHeight = 23;
      const tmp = document.createElement('canvas').getContext('2d');
      if (tmp) {
        tmp.font = `400 ${fontSize}px Inter, system-ui, sans-serif`;
        const words = textNodes.join(' ').split(/\s+/);
        const lines: string[] = [];
        let line = '';
        for (const word of words) {
          const test = line ? `${line} ${word}` : word;
          if (tmp.measureText(test).width > cw - pad * 2 && line) {
            lines.push(line);
            line = word;
          } else {
            line = test;
          }
        }
        if (line) lines.push(line);
        const ch = Math.max(90, Math.min(900, pad * 2 + lines.length * lineHeight));
        out.width = Math.round(cw * dpr);
        out.height = Math.round(ch * dpr);
        const ctx = out.getContext('2d');
        if (ctx) {
          ctx.scale(dpr, dpr);
          ctx.fillStyle = '#fbf8f1';
          ctx.fillRect(0, 0, cw, ch);
          ctx.fillStyle = '#17243a';
          ctx.font = `400 ${fontSize}px Inter, system-ui, sans-serif`;
          ctx.textBaseline = 'top';
          lines.forEach((ln, idx) => {
            ctx.fillText(ln, pad, pad + idx * lineHeight);
          });
          return out.toDataURL('image/png');
        }
      }
    }
  }

  return null;
}
