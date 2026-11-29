import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, rgb, LineCapStyle, BlendMode } from 'pdf-lib';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export { pdfjs };

// Arquivos de apoio do pdf.js (fontes padrão, cmaps), copiados para /pdfjs no build
const base = new URL('./pdfjs/', document.baseURI).href;
export const loadPdf = (data: Uint8Array) =>
  pdfjs.getDocument({
    data,
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
  }).promise;

/* ---------- anotações ---------- */
// Coordenadas sempre no espaço do PDF (pontos, origem embaixo à esquerda),
// independentes de zoom e rotação.
export type Note =
  | { id: string; type: 'hl'; page: number; rects: number[][]; color: string; text?: string; createdAt?: number } // [x1, y1, x2, y2]
  | { id: string; type: 'ink'; page: number; pts: number[]; color: string; width: number; alpha: number }
  | { id: string; type: 'text'; page: number; x: number; y: number; text: string; size: number; color: string };

export const HL_COLORS = ['#FFE14D', '#FFB15C', '#FF8A80', '#9BEA8E', '#8ED0FF'];
export const PEN_COLORS = ['#1B1B1F', '#2457D6', '#D62F2F', '#1E8E4E', '#8A3FD1'];

/** Extrai o texto sob retângulos de marca-texto diretamente do conteúdo da página do PDF. */
export async function extractHighlightText(
  pdf: pdfjs.PDFDocumentProxy,
  pageNum: number,
  rects: number[][],
): Promise<string> {
  if (!rects.length || pageNum < 1 || pageNum > pdf.numPages) return '';
  try {
    const page = await pdf.getPage(pageNum);
    const tc = await page.getTextContent();
    const normRects = rects.map(([x1, y1, x2, y2]) => ({
      x1: Math.min(x1, x2),
      y1: Math.min(y1, y2),
      x2: Math.max(x1, x2),
      y2: Math.max(y1, y2),
    }));

    const hits: { x: number; y: number; h: number; str: string }[] = [];
    for (const raw of tc.items as any[]) {
      if (!raw || typeof raw.str !== 'string' || !raw.str) continue;
      const tr = raw.transform;
      if (!Array.isArray(tr) || tr.length < 6) continue;
      const tx = Number(tr[4]) || 0;
      const ty = Number(tr[5]) || 0;
      const h = Math.abs(Number(raw.height)) || Math.hypot(Number(tr[2]) || 0, Number(tr[3]) || 0) || Math.hypot(Number(tr[0]) || 0, Number(tr[1]) || 0) || 10;
      const w = Math.abs(Number(raw.width)) || raw.str.length * h * 0.48;
      const ix1 = tx;
      const ix2 = tx + w;
      const iy1 = ty - h * 0.2;
      const iy2 = ty + h * 0.95;

      let bestStart = 1;
      let bestEnd = 0;
      let matched = false;
      for (const r of normRects) {
        const yOverlap = Math.min(iy2, r.y2 + 2) - Math.max(iy1, r.y1 - 2);
        const xOverlap = Math.min(ix2, r.x2 + 1.5) - Math.max(ix1, r.x1 - 1.5);
        if (yOverlap > Math.min(h, r.y2 - r.y1) * 0.28 && xOverlap > 1) {
          matched = true;
          const sFrac = w > 0 ? Math.max(0, Math.min(1, (r.x1 - 1.5 - ix1) / w)) : 0;
          const eFrac = w > 0 ? Math.max(0, Math.min(1, (r.x2 + 1.5 - ix1) / w)) : 1;
          bestStart = Math.min(bestStart, sFrac);
          bestEnd = Math.max(bestEnd, eFrac);
        }
      }
      if (!matched) continue;
      let piece = raw.str;
      if (bestStart > 0.04 || bestEnd < 0.96) {
        const sIdx = Math.max(0, Math.floor(bestStart * piece.length));
        const eIdx = Math.min(piece.length, Math.ceil(bestEnd * piece.length));
        piece = piece.slice(sIdx, eIdx);
      }
      if (piece.trim()) hits.push({ x: tx + bestStart * w, y: ty, h, str: piece });
    }

    if (!hits.length) return '';
    hits.sort((a, b) => {
      const tol = Math.max(a.h, b.h) * 0.55;
      if (Math.abs(a.y - b.y) > tol) return b.y - a.y;
      return a.x - b.x;
    });
    return hits.map((h) => h.str).join(' ').replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

const hex = (h: string) => {
  const n = parseInt(h.replace('#', ''), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/** Caminho SVG suavizado a partir de pontos [x0,y0,x1,y1,...] */
export function smoothPath(p: number[], flipY = false) {
  const Y = (v: number) => (flipY ? -v : v);
  if (p.length < 4) return p.length === 2 ? `M${p[0]} ${Y(p[1])}l0.01 0` : '';
  let d = `M${p[0].toFixed(2)} ${Y(p[1]).toFixed(2)}`;
  for (let i = 2; i < p.length - 2; i += 2) {
    const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2;
    d += ` Q${p[i].toFixed(2)} ${Y(p[i + 1]).toFixed(2)} ${mx.toFixed(2)} ${Y(my).toFixed(2)}`;
  }
  const n = p.length;
  d += ` L${p[n - 2].toFixed(2)} ${Y(p[n - 1]).toFixed(2)}`;
  return d;
}

/** Grava as anotações dentro do PDF (viram parte da página). */
export async function bakeNotes(bytes: Uint8Array, notes: Note[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const touched = new Set<number>();
  for (const n of notes) {
    const page = pages[n.page - 1];
    if (!page) continue;
    if (!touched.has(n.page)) { page.node.normalize(); touched.add(n.page); }
    if (n.type === 'hl') {
      for (const [x1, y1, x2, y2] of n.rects) {
        page.drawRectangle({
          x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1),
          color: hex(n.color), opacity: 0.45, blendMode: BlendMode.Multiply,
        });
      }
    } else if (n.type === 'ink') {
      page.drawSvgPath(smoothPath(n.pts, true), {
        x: 0, y: 0, borderColor: hex(n.color), borderWidth: n.width, borderOpacity: n.alpha,
        borderLineCap: LineCapStyle.Round, blendMode: n.alpha < 1 ? BlendMode.Multiply : undefined,
      });
    } else if (n.type === 'text' && n.text.trim()) {
      const lines = n.text.split('\n');
      lines.forEach((line, i) => {
        const safe = [...line].filter((ch) => { try { font.encodeText(ch); return true; } catch { return false; } }).join('');
        page.drawText(safe, { x: n.x, y: n.y - n.size * (i + 0.85) * 1.25, size: n.size, font, color: hex(n.color), lineHeight: n.size * 1.25 });
      });
    }
  }
  return doc.save();
}
