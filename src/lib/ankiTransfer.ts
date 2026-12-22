import DOMPurify from 'dompurify';
import type { Flashcard, FlashcardKind, FlashcardOcclusion, FlashcardSettings, FlashcardState, Subject } from './types';
import {
  extractClozeIndices,
  extractOcclusionGroups,
  formatColorHex,
  hasFlashcardContent,
  isSafeFlashcardImageDataUrl,
  parseFlashcardImageWidth,
  protectMathAngleBrackets,
  sanitizeFlashcardHtml,
  sanitizeFlashcardOcclusion,
  stripHtmlToText,
} from './fsrs';

export interface ImportedCardScheduling {
  state: FlashcardState;
  dueAt: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  stability?: number;
  difficulty?: number;
}

export interface ImportedCardDraft {
  kind: FlashcardKind;
  header?: string;
  front: string;
  back: string;
  extra?: string;
  occlusion?: FlashcardOcclusion;
  tags: string[];
  deckPath?: string;
  deckSubject?: string;
  deckTopic?: string;
  noteType?: string;
  guid?: string;
  scheduling?: ImportedCardScheduling;
  schedulingByCloze?: Record<number, ImportedCardScheduling>;
}

export interface DetectedAnkiDeck {
  deckPath: string;
  suggestedSubject: string;
  count: number;
}

export interface ParsedAnkiImport {
  cards: ImportedCardDraft[];
  format: 'json' | 'anki-txt' | 'apkg' | 'delimited';
  detectedDecks: DetectedAnkiDeck[];
  hasDeckColumn: boolean;
  hasScheduling?: boolean;
  skippedCount: number;
  error?: string;
}

function escapeTsvField(raw: string): string {
  const singleLine = String(raw || '')
    .replace(/\r?\n/g, '<br>')
    .replace(/\t/g, ' ');
  if (singleLine.includes('"') || singleLine.includes('\t')) {
    return `"${singleLine.replace(/"/g, '""')}"`;
  }
  return singleLine;
}

function sanitizeTag(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_:-]/g, '')
    .trim();
}

export function normalizeDeckMatchKey(name: string): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^\d+[\s.)\-–]+/, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

export function buildAnkiSemanticCss(settings: FlashcardSettings): string {
  const boldDark = formatColorHex(settings.boldColor, 'dark');
  const italicDark = formatColorHex(settings.italicColor, 'dark');
  const underlineDark = formatColorHex(settings.underlineColor, 'dark');
  const boldLight = formatColorHex(settings.boldColor, 'light');
  const italicLight = formatColorHex(settings.italicColor, 'light');
  const underlineLight = formatColorHex(settings.underlineColor, 'light');

  return [
    '/* Cole em Anki > Cartões > Estilo para manter as mesmas cores do Vértice */',
    `.card b, .card strong { color: ${boldLight}; font-weight: 600; }`,
    `.card i, .card em { color: ${italicLight}; font-style: italic; }`,
    `.card u { color: ${underlineLight}; text-decoration-thickness: 1.5px; text-underline-offset: 3px; }`,
    `.nightMode .card b, .nightMode .card strong { color: ${boldDark}; }`,
    `.nightMode .card i, .nightMode .card em { color: ${italicDark}; }`,
    `.nightMode .card u { color: ${underlineDark}; }`,
  ].join('\n');
}

export function exportFlashcardsToAnkiTxt(cards: Flashcard[], subjects: Subject[]): string {
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  // Deduplicar notas Cloze irmãs para não exportar a mesma nota 2x para o Anki
  const seenNoteIds = new Set<string>();
  const lines: string[] = [
    '#separator:tab',
    '#html:true',
    '#tags column:4',
    '#deck column:5',
  ];

  for (const c of cards) {
    if ((c.kind === 'cloze' || c.kind === 'occlusion') && c.noteId) {
      if (seenNoteIds.has(c.noteId)) continue;
      seenNoteIds.add(c.noteId);
    }
    const subj = c.subjectId ? subjectById.get(c.subjectId) : undefined;
    const topic = subj && c.topicId ? subj.topics.find((t) => t.id === c.topicId) : undefined;
    const deckName = subj
      ? topic
        ? `Vértice::${subj.name}::${topic.title}`
        : `Vértice::${subj.name}`
      : 'Vértice';

    const tagSet = new Set<string>();
    if (c.kind === 'cloze') tagSet.add('cloze');
    if (c.kind === 'occlusion') tagSet.add('oclusao');
    for (const t of c.tags || []) {
      const clean = sanitizeTag(t);
      if (clean) tagSet.add(clean);
    }

    const frontField = c.kind === 'occlusion' && c.occlusion?.image
      ? `${c.front ? `${c.front}<br>` : ''}<img src="${c.occlusion.image}" alt="Oclusão">`
      : c.front;
    const col1 = escapeTsvField(frontField);
    const col2 = escapeTsvField(c.kind === 'basic' ? c.back : (c.extra || ''));
    const col3 = escapeTsvField(c.kind === 'basic' ? (c.extra || '') : '');
    const col4 = Array.from(tagSet).join(' ');
    const col5 = deckName.replace(/\t/g, ' ');
    lines.push([col1, col2, col3, col4, col5].join('\t'));
  }

  return lines.join('\n');
}

export function exportFlashcardsToJson(cards: Flashcard[]): string {
  const seenOcclusionNotes = new Set<string>();
  const exported: Array<{
    kind: FlashcardKind;
    header?: string;
    front: string;
    back: string;
    extra?: string;
    occlusion?: FlashcardOcclusion;
    tags: string[];
  }> = [];
  for (const c of cards) {
    if ((c.kind === 'cloze' || c.kind === 'occlusion') && c.noteId) {
      const k = `${c.kind}:${c.noteId}`;
      if (seenOcclusionNotes.has(k)) continue;
      seenOcclusionNotes.add(k);
    }
    exported.push({
      kind: c.kind,
      header: c.header,
      front: c.front,
      back: c.back,
      extra: c.extra,
      ...(c.kind === 'occlusion' && c.occlusion ? { occlusion: c.occlusion } : {}),
      tags: c.tags || [],
    });
  }
  return JSON.stringify(
    {
      format: 'vertice-flashcards-v1',
      exportedAt: Date.now(),
      cards: exported,
    },
    null,
    2,
  );
}

// =============================================================================
// Normalização de HTML exportado do Anki
// =============================================================================

function escapePlainToHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r?\n/g, '<br>');
}

function cleanAnkiMedia(raw: string): string {
  return raw
    .replace(/\[sound:[^\]]+\]/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
}

function parseStyleFlags(styleStr: string): { bold: boolean; italic: boolean; underline: boolean } {
  const s = styleStr.toLowerCase();
  const weightMatch = /font-weight\s*:\s*([^;]+)/.exec(s);
  let bold = false;
  if (weightMatch) {
    const w = weightMatch[1].trim();
    const num = Number.parseInt(w, 10);
    bold = w === 'bold' || w === 'bolder' || (Number.isFinite(num) && num >= 600);
  }
  const italic = /font-style\s*:\s*(italic|oblique)/.test(s);
  const underline = /text-decoration(?:-line)?\s*:\s*[^;]*underline/.test(s);
  return { bold, italic, underline };
}

function normalizeAnkiHtmlDom(safeWithStyles: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = safeWithStyles;

  const walk = (root: ParentNode) => {
    const children = Array.from(root.childNodes);
    for (const node of children) {
      if (node.nodeType === Node.TEXT_NODE) {
        const val = node.nodeValue || '';
        // Substituir &nbsp; (\u00A0) por espaço normal para permitir quebra de linha fluida
        if (val.includes('\u00A0')) {
          node.nodeValue = val.replace(/\u00A0+/g, ' ');
        }
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const el = node as HTMLElement;
      walk(el);

      const tag = el.tagName.toLowerCase();

      // Preservar imagens seguras em base64 (embutidas de .apkg ou backup JSON); remover links quebrados
      if (tag === 'img') {
        const src = (el.getAttribute('src') || '').trim();
        if (isSafeFlashcardImageDataUrl(src)) {
          const widthPct = parseFlashcardImageWidth(el.getAttribute('style') || el.getAttribute('data-width'));
          el.setAttribute('src', src);
          el.setAttribute('class', 'fc-img');
          if (!el.getAttribute('alt')) el.setAttribute('alt', 'Imagem');
          if (widthPct !== null) {
            el.setAttribute('style', `width: ${widthPct}%`);
          } else {
            el.removeAttribute('style');
          }
          el.removeAttribute('width');
          el.removeAttribute('height');
          continue;
        }
        const alt = el.getAttribute('alt')?.trim();
        if (alt) {
          el.replaceWith(document.createTextNode(`[${alt}]`));
        } else {
          el.remove();
        }
        continue;
      }

      // Converter cabeçalhos grandes (h1..h6) em parágrafo negrito discreto
      if (/^h[1-6]$/.test(tag)) {
        const p = document.createElement('p');
        const b = document.createElement('b');
        while (el.firstChild) b.appendChild(el.firstChild);
        p.appendChild(b);
        el.replaceWith(p);
        continue;
      }

      // Converter estilos inline (font-weight, font-style, text-decoration) em <b>, <i>, <u>
      const styleAttr = el.getAttribute('style') || '';
      const flags = styleAttr ? parseStyleFlags(styleAttr) : { bold: false, italic: false, underline: false };

      if (tag === 'span' || tag === 'font') {
        const keepCloze = tag === 'span' && /\bfc-cloze\b/.test(el.getAttribute('class') || '');
        if (!keepCloze) {
          const frag = document.createDocumentFragment();
          let container: ParentNode = frag;
          if (flags.bold) {
            const b = document.createElement('b');
            container.appendChild(b);
            container = b;
          }
          if (flags.italic) {
            const i = document.createElement('i');
            container.appendChild(i);
            container = i;
          }
          if (flags.underline) {
            const u = document.createElement('u');
            container.appendChild(u);
            container = u;
          }
          while (el.firstChild) container.appendChild(el.firstChild);
          el.replaceWith(frag);
          continue;
        }
      } else if (flags.bold || flags.italic || flags.underline) {
        let inner: HTMLElement | null = null;
        let leaf: HTMLElement | null = null;
        const wrap = (t: 'b' | 'i' | 'u') => {
          const n = document.createElement(t);
          if (!inner) inner = n;
          if (leaf) leaf.appendChild(n);
          leaf = n;
        };
        if (flags.bold && tag !== 'b' && tag !== 'strong') wrap('b');
        if (flags.italic && tag !== 'i' && tag !== 'em') wrap('i');
        if (flags.underline && tag !== 'u') wrap('u');
        if (inner && leaf) {
          while (el.firstChild) (leaf as HTMLElement).appendChild(el.firstChild);
          el.appendChild(inner);
        }
      }

      // <div><br></div> vazio vira quebra simples limpa
      if ((tag === 'div' || tag === 'p') && el.childNodes.length === 1 && el.firstChild?.nodeName === 'BR') {
        el.replaceWith(document.createElement('br'));
        continue;
      }

      // Remover atributos visuais do Anki (style, align, dir, color, etc.)
      el.removeAttribute('style');
      el.removeAttribute('align');
      el.removeAttribute('dir');
      el.removeAttribute('color');
      el.removeAttribute('size');
      el.removeAttribute('face');
      if (tag !== 'span' || !/\bfc-cloze\b/.test(el.getAttribute('class') || '')) {
        el.removeAttribute('class');
      }

      // Remover tags de formatação vazias (preservando imagens e quebras)
      if (
        (tag === 'b' || tag === 'strong' || tag === 'i' || tag === 'em' || tag === 'u') &&
        !el.textContent?.trim() &&
        !el.querySelector('br, img')
      ) {
        el.remove();
      }
    }
  };

  walk(tpl.content);
  return tpl.innerHTML;
}

function normalizeAnkiHtmlFallback(raw: string): string {
  // Fallback para ambiente sem DOM (Node / testes)
  let s = raw
    .replace(/<(style|script|iframe|object|embed)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<img\b([^>]*)>/gi, (_m, attrs: string) => {
      const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
      const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? '').trim();
      const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
      const alt = (altMatch?.[1] ?? altMatch?.[2] ?? '').trim();
      if (isSafeFlashcardImageDataUrl(src)) {
        const safeAlt = (alt || 'Imagem').replace(/[&<>"']/g, '');
        const styleMatch = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
        const widthPct = parseFlashcardImageWidth(styleMatch?.[1] ?? styleMatch?.[2]);
        const styleAttr = widthPct !== null ? ` style="width: ${widthPct}%"` : '';
        return `<img class="fc-img" src="${src}" alt="${safeAlt}"${styleAttr}>`;
      }
      return alt ? `[${alt}]` : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/\u00A0+/g, ' ');

  // Converter <span style="..."> simples em <b>, <i>, <u>
  s = s.replace(/<(span|font)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (_m, _tag, attrs: string, inner: string) => {
    const styleMatch = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const styleStr = styleMatch ? (styleMatch[1] ?? styleMatch[2] ?? '') : '';
    const flags = parseStyleFlags(styleStr);
    let out = inner;
    if (flags.underline) out = `<u>${out}</u>`;
    if (flags.italic) out = `<i>${out}</i>`;
    if (flags.bold) out = `<b>${out}</b>`;
    return out;
  });

  // Converter cabeçalhos em parágrafo negrito
  s = s.replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi, '<p><b>$1</b></p>');
  // <div><br></div> vazio → <br>
  s = s.replace(/<(div|p)\b[^>]*>\s*<br\s*\/?>\s*<\/\1>/gi, '<br>');
  return s;
}

export function normalizeAnkiHtml(raw: string, isHtml = true): string {
  const cleaned = cleanAnkiMedia(String(raw || ''));
  if (!cleaned) return '';

  if (!isHtml) {
    return sanitizeFlashcardHtml(escapePlainToHtml(cleaned)).trim();
  }

  // Remover <style> e <script> antes de qualquer etapa
  const withoutStyle = cleaned
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

  // Proteger `<` dentro de fórmulas LaTeX antes do DOMPurify
  const mathProtected = protectMathAngleBrackets(withoutStyle);

  // Se o campo veio com quebras de linha literais (\n) sem tags de bloco, preservá-las como <br>
  const hasBlockTags = /<(div|p|br|ul|ol|li|table|tr|blockquote|h[1-6])\b/i.test(mathProtected);
  const withLineBreaks = hasBlockTags
    ? mathProtected
    : mathProtected.replace(/\r?\n/g, '<br>');

  let normalized: string;
  if (typeof document !== 'undefined' && typeof DOMPurify?.sanitize === 'function') {
    // Primeiro sanitizar permitindo style/color/font/img(data:) temporariamente para extrair semântica sem XSS
    const preSafe = DOMPurify.sanitize(withLineBreaks, {
      ALLOWED_TAGS: [
        'b', 'strong', 'i', 'em', 'u', 'br', 'p', 'div', 'ul', 'ol', 'li',
        'code', 'span', 'font', 'sub', 'sup', 'blockquote', 'table', 'thead',
        'tbody', 'tr', 'th', 'td', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'img',
      ],
      ALLOWED_ATTR: ['class', 'style', 'color', 'alt', 'src'],
      ALLOWED_URI_REGEXP: /^(?:data:image\/(?:png|jpeg|jpg|webp|gif);base64,|vertice-fc-img:\/\/img\/[a-f0-9]{64}\.(?:png|jpg|jpeg|webp|gif|bmp|avif|svg)$)/i,
    });
    normalized = normalizeAnkiHtmlDom(preSafe);
  } else {
    normalized = normalizeAnkiHtmlFallback(withLineBreaks);
  }

  // Sanitização final estrita (remove style, font, etc.) + limpeza de espaços/quebras extras
  let result = sanitizeFlashcardHtml(normalized)
    .replace(/(?:<br\s*\/?>\s*){3,}/gi, '<br><br>')
    .replace(/^(?:\s|<br\s*\/?>)+/i, '')
    .replace(/(?:\s|<br\s*\/?>)+$/i, '')
    .trim();

  // Desembrulhar único <div> externo redundante se ele envolve tudo
  if (/^<div>[\s\S]*<\/div>$/i.test(result) && !/<\/div>\s*<div/i.test(result)) {
    const inner = result.slice(5, -6).trim();
    if (inner) result = inner;
  }

  return result;
}

// =============================================================================
// Parser RFC-4180 (suporta campos multilinhas entre aspas e diretivas do Anki)
// =============================================================================

interface AnkiHeaderDirectives {
  sep: string | null;
  isHtml: boolean | null;
  guidCol: number;
  noteTypeCol: number;
  deckCol: number;
  tagsCol: number;
  defaultDeck: string | null;
  hasAnyDirective: boolean;
  bodyStartIndex: number;
}

function extractAnkiHeaders(text: string): AnkiHeaderDirectives {
  let sep: string | null = null;
  let isHtml: boolean | null = null;
  let guidCol = -1;
  let noteTypeCol = -1;
  let deckCol = -1;
  let tagsCol = -1;
  let defaultDeck: string | null = null;
  let hasAnyDirective = false;

  let pos = 0;
  const len = text.length;

  while (pos < len) {
    let lineEnd = text.indexOf('\n', pos);
    if (lineEnd === -1) lineEnd = len;
    const rawLine = text.slice(pos, lineEnd).replace(/\r$/, '');
    const trimmed = rawLine.trim();

    if (!trimmed) {
      pos = lineEnd + 1;
      continue;
    }

    if (!trimmed.startsWith('#')) {
      break;
    }

    // Só consome linhas # que parecem diretivas do Anki (#separator:, #html:, #... column:, #columns:, #notetype:, #deck:)
    const sepMatch = /^#separator\s*:\s*(.+)$/i.exec(trimmed);
    const htmlMatch = /^#html\s*:\s*(true|false|1|0)$/i.exec(trimmed);
    const guidMatch = /^#guid\s+column\s*:\s*(\d+)$/i.exec(trimmed);
    const noteTypeColMatch = /^#notetype\s+column\s*:\s*(\d+)$/i.exec(trimmed);
    const deckColMatch = /^#deck\s+column\s*:\s*(\d+)$/i.exec(trimmed);
    const tagsColMatch = /^#tags\s+column\s*:\s*(\d+)$/i.exec(trimmed);
    const deckDefaultMatch = /^#deck\s*:\s*(.+)$/i.exec(trimmed);
    const otherDirective = /^#(columns|notetype|tags)\s*:/i.test(trimmed);

    if (sepMatch) {
      hasAnyDirective = true;
      const val = sepMatch[1].trim().toLowerCase();
      if (val === 'tab') sep = '\t';
      else if (val === 'semicolon') sep = ';';
      else if (val === 'comma') sep = ',';
      else if (val === 'pipe') sep = '|';
      else if (val === 'space') sep = ' ';
      else if (val === 'colon') sep = ':';
      else if (val.length === 1) sep = val;
    } else if (htmlMatch) {
      hasAnyDirective = true;
      const v = htmlMatch[1].toLowerCase();
      isHtml = v === 'true' || v === '1';
    } else if (guidMatch) {
      hasAnyDirective = true;
      guidCol = Number(guidMatch[1]) - 1;
    } else if (noteTypeColMatch) {
      hasAnyDirective = true;
      noteTypeCol = Number(noteTypeColMatch[1]) - 1;
    } else if (deckColMatch) {
      hasAnyDirective = true;
      deckCol = Number(deckColMatch[1]) - 1;
    } else if (tagsColMatch) {
      hasAnyDirective = true;
      tagsCol = Number(tagsColMatch[1]) - 1;
    } else if (deckDefaultMatch) {
      hasAnyDirective = true;
      const d = deckDefaultMatch[1].trim();
      if (d) defaultDeck = d;
    } else if (otherDirective) {
      hasAnyDirective = true;
    } else {
      // Linha iniciada com # que não é diretiva Anki (ex.: "# Artigo 5º...")
      break;
    }

    pos = lineEnd + 1;
  }

  return {
    sep,
    isHtml,
    guidCol,
    noteTypeCol,
    deckCol,
    tagsCol,
    defaultDeck,
    hasAnyDirective,
    bodyStartIndex: pos,
  };
}

function parseDelimitedStream(body: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let atFieldStart = true;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];

    if (inQuotes) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (atFieldStart && ch === '"') {
      inQuotes = true;
      atFieldStart = false;
      continue;
    }

    if (ch === sep) {
      row.push(field);
      field = '';
      atFieldStart = true;
      continue;
    }

    if (ch === '\r') {
      if (body[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = '';
      atFieldStart = true;
      continue;
    }

    if (ch === '\n') {
      row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = '';
      atFieldStart = true;
      continue;
    }

    field += ch;
    atFieldStart = false;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim().length > 0)) rows.push(row);
  }

  return rows;
}

function detectSeparator(body: string): string {
  // Analisar primeira linha fora de aspas
  let inQuotes = false;
  let firstLine = '';
  for (let i = 0; i < body.length && i < 4000; i++) {
    const ch = body[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
    firstLine += ch;
  }
  if (firstLine.includes('\t')) return '\t';
  if (firstLine.includes(';')) return ';';
  if (firstLine.includes('|')) return '|';
  if (firstLine.includes(',')) return ',';
  return '\t';
}

function looksLikeAnkiGuid(val: string): boolean {
  const s = val.trim();
  return s.length >= 6 && s.length <= 24 && !/\s/.test(s) && !s.includes('<') && !s.includes('::');
}

function looksLikeNoteType(val: string): boolean {
  const s = val.trim();
  if (!s || s.length > 60 || s.includes('<') || s.includes('\n')) return false;
  return /^(basic|b[aá]sico|cloze|omiss[aã]o|image occlusion)/i.test(s);
}

function splitCardsExportAnswer(backRaw: string): string {
  // Em "Cartões em texto simples", o verso contém "<frente><hr id=answer><resposta>"
  const hrMatch = /<hr\b[^>]*id\s*=\s*["']?answer["']?[^>]*>/i.exec(backRaw);
  if (hrMatch && hrMatch.index !== undefined) {
    const after = backRaw.slice(hrMatch.index + hrMatch[0].length).trim();
    if (after) return after;
  }
  return backRaw;
}

// =============================================================================
// Classificação semântica de campos + resolução via template Anki (qfmt / afmt)
// =============================================================================

function normalizeFieldName(name: string): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_\-./]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const HEADER_FIELD_RE = /\b(titulo|cabecalho|header|assunto|subassunto|tema|subtema|topico|subtopico|materia|disciplina|capitulo|secao|contexto|subtitulo|title|topic|subject|heading|categoria|modulo|unidade|area|bloco|banca|origem|deck|baralho|livro|aula)\b/i;
const META_ONLY_FIELD_RE = /^(?:id|uid|guid|num|numero|ordem|index|sort|add\s*reverse|reverse|flag|marcador|tag|tags)$/i;
const FRONT_FIELD_RE = /\b(frente|pergunta|front|question|enunciado|questao|termo|conceito|cloze|omissao|frase|afirmacao|item|leitura|card|cartao|expressao|expression|palavra|word)\b|^texto?$|^text$/i;
const BACK_FIELD_RE = /^(?!.*\bextra\b).*\b(verso|resposta|back|answer|definicao|gabarito|significado|solucao|correcao|regra|explicacao|justificativa|meaning|reading)\b/i;
const EXTRA_FIELD_RE = /\b(extra|obs|observacao|observacoes|nota|notas|bizu|dica|comentario|comentarios|mnemonico|referencia|fonte|exemplo|exemplos|complemento|detalhe|detalhes|hint|notes)\b/i;
const HEADER_CLASS_RE = /\b(header|head|title|titulo|cabecalho|topic|topico|assunto|tema|subtema|materia|disciplina|deck|subdeck|category|categoria|kicker|badge|tag|subtitle|subtitulo|meta|breadcrumb|top|bar)\b/i;
const BUILTIN_ANKI_FIELDS = new Set(['frontside', 'deck', 'subdeck', 'tags', 'card', 'cardflag', 'type']);

interface NormalizedFieldEntry {
  idx: number;
  raw: string;
  norm: string;
  plain: string;
  hasContent: boolean;
  name: string;
  normName: string;
}

interface TemplateFieldRef {
  entry: NormalizedFieldEntry;
  modifier: 'plain' | 'cloze' | 'type' | 'hint';
  inHeaderContainer: boolean;
}

function isHeaderFieldName(normName: string): boolean {
  return Boolean(normName && HEADER_FIELD_RE.test(normName));
}

function isMetaOnlyFieldName(normName: string): boolean {
  return Boolean(normName && META_ONLY_FIELD_RE.test(normName));
}

function stripTemplateComments(tpl: string): string {
  return tpl
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\{\{![\s\S]*?\}\}/g, '');
}

function lookupTemplateField(
  rawName: string,
  byExact: Map<string, NormalizedFieldEntry>,
  byNorm: Map<string, NormalizedFieldEntry>,
): { entry?: NormalizedFieldEntry; modifier: 'plain' | 'cloze' | 'type' | 'hint'; isBuiltin: boolean } {
  const trimmed = rawName.trim();
  const exactLow = trimmed.toLowerCase();
  if (exactLow === 'frontside') {
    return { modifier: 'plain', isBuiltin: true };
  }
  const direct = byExact.get(exactLow);
  if (direct) return { entry: direct, modifier: 'plain', isBuiltin: false };

  // Desembrulhar filtros do Anki: {{cloze:Texto}}, {{type:Resposta}}, {{hint:Dica}}, {{furigana:Leitura}}, {{text:Campo}}
  let modifier: 'plain' | 'cloze' | 'type' | 'hint' = 'plain';
  let remainder = trimmed;
  while (remainder.includes(':')) {
    const colonIdx = remainder.indexOf(':');
    const prefix = remainder.slice(0, colonIdx).trim().toLowerCase();
    const rest = remainder.slice(colonIdx + 1).trim();
    if (!rest) break;
    if (prefix === 'cloze' || prefix === 'cloze-only') modifier = 'cloze';
    else if (prefix === 'type' || prefix === 'type:nc') modifier = 'type';
    else if (prefix === 'hint') modifier = 'hint';
    else if (
      prefix === 'text' ||
      prefix === 'furigana' ||
      prefix === 'kana' ||
      prefix === 'kanji' ||
      prefix === 'nc' ||
      prefix.startsWith('tts')
    ) {
      // mantém modifier atual
    } else {
      break;
    }
    remainder = rest;
    const hit = byExact.get(remainder.toLowerCase());
    if (hit) return { entry: hit, modifier, isBuiltin: false };
  }

  const normKey = normalizeFieldName(remainder);
  const byNormHit = normKey ? byNorm.get(normKey) : undefined;
  if (byNormHit) return { entry: byNormHit, modifier, isBuiltin: false };

  if (BUILTIN_ANKI_FIELDS.has(remainder.toLowerCase())) {
    return { modifier, isBuiltin: true };
  }
  return { modifier, isBuiltin: false };
}

function evaluateAnkiConditionals(
  tpl: string,
  byExact: Map<string, NormalizedFieldEntry>,
  byNorm: Map<string, NormalizedFieldEntry>,
  conditionalFieldIndices: Set<number>,
): string {
  let out = stripTemplateComments(tpl);
  // Avaliar blocos condicionais Mustache do mais interno para o mais externo ({{#Campo}}...{{/Campo}} e {{^Campo}}...{{/Campo}})
  const blockRe = /\{\{([#^])([^{}]+?)\}\}([\s\S]*?)\{\{\/\2\}\}/g;
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    out = out.replace(blockRe, (_full, kind: string, rawField: string, inner: string) => {
      changed = true;
      const found = lookupTemplateField(rawField, byExact, byNorm);
      if (found.entry) {
        conditionalFieldIndices.add(found.entry.idx);
      }
      const truthy = found.entry ? found.entry.hasContent : found.isBuiltin;
      if (kind === '#') return truthy ? inner : '';
      return truthy ? '' : inner;
    });
    if (!changed) break;
  }
  return out;
}

function isInsideHeaderContainer(htmlBefore: string): boolean {
  // Rastreia a pilha de tags abertas antes do placeholder para saber se ele está dentro de <header> ou <div class="header/assunto/tema/...">
  const stack: { tag: string; isHeader: boolean }[] = [];
  const tagRe = /<(\/)?([a-z][a-z0-9]*)\b([^>]*)>/gi;
  const voidTags = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(htmlBefore)) !== null) {
    const closing = Boolean(m[1]);
    const tag = m[2].toLowerCase();
    const attrs = m[3] || '';
    if (voidTags.has(tag) || attrs.trim().endsWith('/')) continue;
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          stack.splice(i);
          break;
        }
      }
    } else {
      const clsMatch = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const idMatch = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const clsStr = `${clsMatch?.[1] ?? clsMatch?.[2] ?? clsMatch?.[3] ?? ''} ${idMatch?.[1] ?? idMatch?.[2] ?? idMatch?.[3] ?? ''}`;
      const isHeader =
        tag === 'header' ||
        tag === 'h1' ||
        tag === 'h2' ||
        tag === 'h3' ||
        HEADER_CLASS_RE.test(normalizeFieldName(clsStr));
      stack.push({ tag, isHeader });
    }
  }
  return stack.some((s) => s.isHeader);
}

function extractTemplateRefs(
  evaluatedTpl: string,
  byExact: Map<string, NormalizedFieldEntry>,
  byNorm: Map<string, NormalizedFieldEntry>,
): TemplateFieldRef[] {
  const refs: TemplateFieldRef[] = [];
  const tagRe = /\{\{([^{}]+)\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(evaluatedTpl)) !== null) {
    const token = m[1].trim();
    if (!token || token.startsWith('#') || token.startsWith('^') || token.startsWith('/') || token.startsWith('!')) {
      continue;
    }
    const found = lookupTemplateField(token, byExact, byNorm);
    if (!found.entry) continue;
    const inHeaderContainer = isInsideHeaderContainer(evaluatedTpl.slice(0, m.index));
    refs.push({
      entry: found.entry,
      modifier: found.modifier,
      inHeaderContainer,
    });
  }
  return refs;
}

function resolveViaAnkiTemplate(
  entries: NormalizedFieldEntry[],
  opts: { qfmt: string; afmt?: string; isClozeModel?: boolean; leadingHeaderIndex?: number },
): ResolvedAnkiFields | null {
  const byExact = new Map<string, NormalizedFieldEntry>();
  const byNorm = new Map<string, NormalizedFieldEntry>();
  for (const e of entries) {
    if (!e.name) continue;
    const exactKey = e.name.trim().toLowerCase();
    if (!byExact.has(exactKey)) byExact.set(exactKey, e);
    if (e.normName && !byNorm.has(e.normName)) byNorm.set(e.normName, e);
  }
  if (byExact.size === 0) return null;

  const conditionalFieldIndices = new Set<number>();
  const evalQ = evaluateAnkiConditionals(opts.qfmt, byExact, byNorm, conditionalFieldIndices);
  const qRefs = extractTemplateRefs(evalQ, byExact, byNorm);

  // Na resposta (afmt), considerar preferencialmente o que vem depois de <hr id=answer> quando presente
  let rawA = opts.afmt || '';
  rawA = rawA.replace(/\{\{\s*FrontSide\s*\}\}/gi, '');
  const hrMatch = /<hr\b[^>]*id\s*=\s*["']?answer["']?[^>]*>/i.exec(rawA);
  const aAfterHr = hrMatch && hrMatch.index !== undefined ? rawA.slice(hrMatch.index + hrMatch[0].length) : rawA;
  const evalA = evaluateAnkiConditionals(aAfterHr, byExact, byNorm, conditionalFieldIndices);
  let aRefs = extractTemplateRefs(evalA, byExact, byNorm);
  if (aRefs.length === 0 && hrMatch) {
    const evalAFull = evaluateAnkiConditionals(rawA, byExact, byNorm, conditionalFieldIndices);
    aRefs = extractTemplateRefs(evalAFull, byExact, byNorm);
  }

  // 1) Caso Cloze: modelo Cloze, filtro {{cloze:Campo}} ou marcação {{c1::...}} em algum campo referenciado
  const clozeRef =
    qRefs.find((r) => r.modifier === 'cloze' && r.entry.hasContent) ||
    aRefs.find((r) => r.modifier === 'cloze' && r.entry.hasContent) ||
    qRefs.find((r) => r.entry.hasContent && extractClozeIndices(r.entry.norm).length > 0) ||
    aRefs.find((r) => r.entry.hasContent && extractClozeIndices(r.entry.norm).length > 0);

  if (clozeRef && extractClozeIndices(clozeRef.entry.norm).length > 0) {
    const clozeIdx = clozeRef.entry.idx;
    const seenHeader = new Set<number>([clozeIdx]);
    const headerParts: string[] = [];
    for (const r of qRefs) {
      if (seenHeader.has(r.entry.idx) || !r.entry.hasContent) continue;
      seenHeader.add(r.entry.idx);
      if (r.entry.plain) headerParts.push(r.entry.plain);
    }
    const seenExtra = new Set<number>(seenHeader);
    const extraParts: string[] = [];
    for (const r of aRefs) {
      if (seenExtra.has(r.entry.idx) || !r.entry.hasContent) continue;
      seenExtra.add(r.entry.idx);
      extraParts.push(r.entry.norm);
    }
    return {
      kind: 'cloze',
      header: headerParts.length ? headerParts.join(' · ') : undefined,
      front: clozeRef.entry.norm,
      back: '',
      extra: extraParts.length ? extraParts.join('<br><br>') : undefined,
    };
  }
  if (opts.isClozeModel) {
    // Modelo Cloze mas nenhum campo tem {{c1::...}} válido
    return null;
  }

  // 2) Caso Básico (ou Multi-card): usar exatamente os campos que o template coloca na Frente e no Verso
  const qSeen = new Set<number>();
  const qFrontRefs: TemplateFieldRef[] = [];
  const qTypeBackEntries: NormalizedFieldEntry[] = [];
  const qHintExtraEntries: NormalizedFieldEntry[] = [];

  for (const r of qRefs) {
    if (!r.entry.hasContent || qSeen.has(r.entry.idx)) continue;
    qSeen.add(r.entry.idx);
    if (r.modifier === 'type') {
      qTypeBackEntries.push(r.entry);
    } else if (r.modifier === 'hint') {
      qHintExtraEntries.push(r.entry);
    } else {
      qFrontRefs.push(r);
    }
  }

  if (qFrontRefs.length === 0) {
    if (qHintExtraEntries.length > 0) {
      qFrontRefs.push({ entry: qHintExtraEntries.shift()!, modifier: 'plain', inHeaderContainer: false });
    } else {
      // Template condicional não gera frente para esta nota (ex.: Card 2 sem campo preenchido)
      return null;
    }
  }

  // Separar cabeçalho (ex.: "Ortografia" em Assunto/Tema/Header) da pergunta principal
  let headerEntries: NormalizedFieldEntry[] = [];
  let frontEntries: NormalizedFieldEntry[] = [];

  if (qFrontRefs.length >= 2) {
    const hasExplicitFrontInQ = qFrontRefs.some((r) => FRONT_FIELD_RE.test(r.entry.normName));
    for (let i = 0; i < qFrontRefs.length; i++) {
      const r = qFrontRefs[i];
      const looksHeader =
        r.inHeaderContainer ||
        isHeaderFieldName(r.entry.normName) ||
        opts.leadingHeaderIndex === r.entry.idx ||
        (i === 0 && hasExplicitFrontInQ && !FRONT_FIELD_RE.test(r.entry.normName) && r.entry.plain.length <= 70);
      if (looksHeader) headerEntries.push(r.entry);
      else frontEntries.push(r.entry);
    }
    if (frontEntries.length === 0) {
      // Nunca deixar a frente vazia caso todos os campos pareçam cabeçalho
      frontEntries = [headerEntries.pop()!];
    }
  } else {
    frontEntries = [qFrontRefs[0].entry];
  }

  const frontUsed = new Set<number>([...headerEntries.map((e) => e.idx), ...frontEntries.map((e) => e.idx)]);

  const aBackEntries: NormalizedFieldEntry[] = [];
  const aExtraEntries: NormalizedFieldEntry[] = [...qHintExtraEntries];
  const aSeen = new Set<number>([...frontUsed, ...aExtraEntries.map((e) => e.idx)]);

  for (const e of qTypeBackEntries) {
    if (!aSeen.has(e.idx)) {
      aSeen.add(e.idx);
      aBackEntries.push(e);
    }
  }

  for (const r of aRefs) {
    if (!r.entry.hasContent || aSeen.has(r.entry.idx)) continue;
    aSeen.add(r.entry.idx);
    if (r.modifier === 'hint' || EXTRA_FIELD_RE.test(r.entry.normName)) {
      aExtraEntries.push(r.entry);
    } else {
      aBackEntries.push(r.entry);
    }
  }

  if (aBackEntries.length === 0 && aExtraEntries.length > 0) {
    aBackEntries.push(aExtraEntries.shift()!);
  }

  if (aBackEntries.length === 0) {
    // Último recurso se afmt não listou campo diferente: procurar campo restante não-condicional/não-meta
    const fallbackBack = entries.find(
      (e) => e.hasContent && !aSeen.has(e.idx) && !conditionalFieldIndices.has(e.idx) && !isMetaOnlyFieldName(e.normName),
    );
    if (fallbackBack) aBackEntries.push(fallbackBack);
  }

  if (aBackEntries.length === 0) return null;

  const frontHtml = frontEntries.map((e) => e.norm).join('<br><br>');
  const backHtml = aBackEntries.map((e) => e.norm).join('<br><br>');
  if (!hasFlashcardContent(frontHtml) || !hasFlashcardContent(backHtml)) return null;

  const headerText = headerEntries.map((e) => e.plain).filter(Boolean).join(' · ').trim();
  const extraHtml = aExtraEntries.map((e) => e.norm).filter((x) => hasFlashcardContent(x)).join('<br><br>');

  return {
    kind: 'basic',
    header: headerText || undefined,
    front: frontHtml,
    back: backHtml,
    extra: extraHtml || undefined,
  };
}

/**
 * Detecta estatisticamente quando a coluna 0 de um lote (ex.: .txt sem nomes de campos ou modelo sem template)
 * é uma coluna de cabeçalho/tópico repetida (ex.: "Ortografia", "Crase") em vez da pergunta do cartão.
 */
export function detectLeadingHeaderColumn(rowsOfContentRaw: string[][]): number {
  const eligible: { col0: string; col1: string }[] = [];
  for (let i = 0; i < rowsOfContentRaw.length; i++) {
    const row = rowsOfContentRaw[i];
    if (row.length < 3) continue;
    let nonEmptyCount = 0;
    let hasCloze = false;
    for (let c = 0; c < row.length; c++) {
      const cell = row[c] || '';
      if (extractClozeIndices(cell).length > 0) hasCloze = true;
      if (hasFlashcardContent(cell)) nonEmptyCount++;
    }
    if (hasCloze || nonEmptyCount < 3) continue;
    const raw0 = row[0] || '';
    if (/<img\b/i.test(raw0)) continue;
    const col0 = stripHtmlToText(raw0);
    const col1 = stripHtmlToText(row[1] || '');
    if (!col0) continue;
    eligible.push({ col0, col1 });
  }

  if (eligible.length < 3) return -1;

  const freq = new Map<string, number>();
  let shortCount = 0;
  let questionLikeCol0 = 0;
  let sumLen0 = 0;
  let sumLen1 = 0;
  const uniqueCol1 = new Set<string>();

  for (const item of eligible) {
    const k0 = item.col0.toLowerCase();
    freq.set(k0, (freq.get(k0) || 0) + 1);
    if (item.col0.length <= 65) shortCount++;
    if (/[?¿]$/.test(item.col0)) questionLikeCol0++;
    sumLen0 += item.col0.length;
    sumLen1 += item.col1.length;
    uniqueCol1.add(item.col1.toLowerCase());
  }

  const hasRepeat = Array.from(freq.values()).some((n) => n >= 2);
  if (!hasRepeat) return -1;
  if (shortCount / eligible.length < 0.85) return -1;
  if (questionLikeCol0 / eligible.length > 0.15) return -1;
  if (freq.size > Math.max(1, Math.floor(eligible.length * 0.6))) return -1;

  const avgLen0 = sumLen0 / eligible.length;
  const avgLen1 = sumLen1 / eligible.length;
  const col1MoreSpecific = uniqueCol1.size > freq.size || avgLen1 > avgLen0 * 1.15;
  if (!col1MoreSpecific) return -1;

  return 0;
}

export interface ResolvedAnkiFields {
  kind: FlashcardKind;
  header?: string;
  front: string;
  back: string;
  extra?: string;
}

/**
 * Resolve os papéis (cabeçalho, frente, verso, extra) dos campos de uma nota do Anki.
 * 1) Quando os templates do cartão (`qfmt`/`afmt`) estão disponíveis (ex.: .apkg), segue exatamente
 *    o que o Anki renderiza na frente e no verso do cartão ativo.
 * 2) Detecta Cloze ({{c1::...}}) em QUALQUER campo, tratando campos anteriores como cabeçalho/título.
 * 3) Em notas Básicas, usa os nomes normalizados dos campos do Anki (sem acentos) e detecção de cabeçalho
 *    para nunca confundir o assunto/tópico (ex.: "Ortografia") com a pergunta.
 */
export function resolveAnkiNoteFields(
  rawFields: string[],
  opts: {
    fieldNames?: string[];
    qfmt?: string;
    afmt?: string;
    isClozeModel?: boolean;
    leadingHeaderIndex?: number;
    isHtml?: boolean;
    splitHrAnswer?: boolean;
  } = {},
): ResolvedAnkiFields | null {
  const isHtml = opts.isHtml ?? true;
  const fieldNames = opts.fieldNames || [];

  const entries: NormalizedFieldEntry[] = rawFields.map((raw, idx) => {
    const norm = normalizeAnkiHtml(raw, isHtml);
    const plain = stripHtmlToText(norm);
    const hasContent = hasFlashcardContent(norm);
    const name = (fieldNames[idx] || '').trim();
    const normName = normalizeFieldName(name);
    return { idx, raw, norm, plain, hasContent, name, normName };
  });

  // 0) Se temos o template real do cartão Anki (`qfmt`), resolver diretamente pelo template!
  if (opts.qfmt && fieldNames.length > 0) {
    const byTpl = resolveViaAnkiTemplate(entries, {
      qfmt: opts.qfmt,
      afmt: opts.afmt,
      isClozeModel: opts.isClozeModel,
      leadingHeaderIndex: opts.leadingHeaderIndex,
    });
    if (byTpl) return byTpl;
    // Se o template condicional explicitamente não gerou cartão (ex.: Card 2 inativo), respeitar
    if (opts.qfmt.includes('{{#') || opts.qfmt.includes('{{^') || opts.isClozeModel) {
      return null;
    }
  }

  // 1) Se QUALQUER campo contém marcação Cloze {{c1::...}}, ele é a frente do card Cloze!
  const clozeEntry = entries.find((e) => e.hasContent && extractClozeIndices(e.norm).length > 0);
  if (clozeEntry) {
    const beforeHeader = entries
      .filter((e) => e.idx < clozeEntry.idx && e.hasContent && !isMetaOnlyFieldName(e.normName))
      .map((e) => e.plain)
      .filter(Boolean)
      .join(' · ')
      .trim();

    const extraParts = entries
      .filter((e) => e.idx > clozeEntry.idx && e.hasContent && !isMetaOnlyFieldName(e.normName))
      .map((e) => e.norm);

    return {
      kind: 'cloze',
      header: beforeHeader || undefined,
      front: clozeEntry.norm,
      back: '',
      extra: extraParts.length ? extraParts.join('<br><br>') : undefined,
    };
  }

  // 2) Nota Básica: filtrar campos vazios e flags de metadados (ex.: ID, Add Reverse)
  const nonEmptyAll = entries.filter((e) => e.hasContent);
  const nonEmpty = nonEmptyAll.filter((e) => !isMetaOnlyFieldName(e.normName));
  const pool = nonEmpty.length >= 2 ? nonEmpty : nonEmptyAll;
  if (pool.length < 2) return null;

  if (fieldNames.length > 0) {
    const explicitFront = pool.find((e) => e.normName && FRONT_FIELD_RE.test(e.normName));
    const explicitBack = pool.find((e) => e.normName && BACK_FIELD_RE.test(e.normName) && e.idx !== explicitFront?.idx);

    if (explicitFront && explicitBack) {
      const headerEntries = pool.filter(
        (e) =>
          e.idx !== explicitFront.idx &&
          e.idx !== explicitBack.idx &&
          (isHeaderFieldName(e.normName) || e.idx < explicitFront.idx || opts.leadingHeaderIndex === e.idx),
      );
      const headerSet = new Set(headerEntries.map((e) => e.idx));
      const headerParts = headerEntries.map((e) => e.plain).filter(Boolean);
      const extraParts = pool
        .filter((e) => e.idx !== explicitFront.idx && e.idx !== explicitBack.idx && !headerSet.has(e.idx))
        .map((e) => e.norm);
      return {
        kind: 'basic',
        header: headerParts.length ? headerParts.join(' · ') : undefined,
        front: explicitFront.norm,
        back: explicitBack.norm,
        extra: extraParts.length ? extraParts.join('<br><br>') : undefined,
      };
    }

    // Se o(s) primeiro(s) campo(s) preenchido(s) são de cabeçalho/título e há >= 2 campos depois deles (Frente + Verso)
    const leadingHeaders: NormalizedFieldEntry[] = [];
    let startIdx = 0;
    while (
      startIdx < pool.length - 2 &&
      (isHeaderFieldName(pool[startIdx].normName) || opts.leadingHeaderIndex === pool[startIdx].idx)
    ) {
      leadingHeaders.push(pool[startIdx]);
      startIdx++;
    }
    if (leadingHeaders.length > 0) {
      const afterHeader = pool.slice(startIdx);
      const nonExtra = afterHeader.filter((e) => !EXTRA_FIELD_RE.test(e.normName));
      const frontEntry = nonExtra[0] ?? afterHeader[0];
      const backEntry = nonExtra[1] ?? afterHeader[1];
      if (frontEntry && backEntry) {
        const extraParts = afterHeader
          .filter((e) => e.idx !== frontEntry.idx && e.idx !== backEntry.idx)
          .map((e) => e.norm);
        return {
          kind: 'basic',
          header: leadingHeaders.map((e) => e.plain).filter(Boolean).join(' · ') || undefined,
          front: frontEntry.norm,
          back: backEntry.norm,
          extra: extraParts.length ? extraParts.join('<br><br>') : undefined,
        };
      }
    }
  }

  // 2.5) Coluna inicial detectada estatisticamente como cabeçalho/tópico repetido (ex.: .txt com "Ortografia" na col 0)
  if (opts.leadingHeaderIndex !== undefined && opts.leadingHeaderIndex >= 0 && pool.length >= 3 && pool[0].idx === opts.leadingHeaderIndex) {
    const headerEntry = pool[0];
    const frontEntry = pool[1];
    const rawBack = opts.splitHrAnswer ? splitCardsExportAnswer(pool[2].raw) : pool[2].raw;
    const backNorm = opts.splitHrAnswer ? normalizeAnkiHtml(rawBack, isHtml) : pool[2].norm;
    if (hasFlashcardContent(backNorm)) {
      const extraParts = pool.slice(3).map((e) => e.norm);
      return {
        kind: 'basic',
        header: headerEntry.plain || undefined,
        front: frontEntry.norm,
        back: backNorm,
        extra: extraParts.length ? extraParts.join('<br><br>') : undefined,
      };
    }
  }

  // 3) Fallback posicional (também trata "Cartões em texto simples" com <hr id=answer>)
  const frontEntry = pool[0];
  const rawBack = opts.splitHrAnswer ? splitCardsExportAnswer(pool[1].raw) : pool[1].raw;
  const backNorm = opts.splitHrAnswer ? normalizeAnkiHtml(rawBack, isHtml) : pool[1].norm;
  if (!hasFlashcardContent(backNorm)) return null;

  const extraParts = pool.slice(2).map((e) => e.norm);
  return {
    kind: 'basic',
    front: frontEntry.norm,
    back: backNorm,
    extra: extraParts.length ? extraParts.join('<br><br>') : undefined,
  };
}

export function extractDeckHierarchy(deckPaths: string[]): Map<string, { subject: string; topic?: string }> {
  const uniquePaths = Array.from(new Set(deckPaths.filter(Boolean)));
  const result = new Map<string, { subject: string; topic?: string }>();
  if (!uniquePaths.length) return result;

  // Verificar se todos os baralhos compartilham uma raiz comum (ex.: "CONCURSOS::..." ou "Vértice::...")
  const splitPaths = uniquePaths.map((p) => p.split('::').map((part) => part.trim()).filter(Boolean));
  const firstRoot = splitPaths[0]?.[0] || '';
  const hasMultipleWithSubdecks = splitPaths.some((parts) => parts.length >= 2);
  const shareCommonRoot =
    Boolean(firstRoot) &&
    hasMultipleWithSubdecks &&
    splitPaths.every((parts) => parts[0].toLowerCase() === firstRoot.toLowerCase());

  for (let i = 0; i < uniquePaths.length; i++) {
    const rawPath = uniquePaths[i];
    const parts = splitPaths[i];
    const effective = shareCommonRoot && parts.length >= 2 ? parts.slice(1) : parts;
    const subject = effective[0] || parts[parts.length - 1] || rawPath;
    const topic = effective.length >= 2 ? effective.slice(1).join(' — ') : undefined;
    result.set(rawPath, { subject, topic });
  }

  return result;
}

function looksLikeBinaryText(text: string): boolean {
  if (!text) return false;
  if (text.startsWith('PK\x03\x04') || text.startsWith('SQLite format 3')) return true;
  const sample = text.slice(0, 2000);
  let bad = 0;
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    if (code === 0 || code === 0xfffd || (code < 9 && code !== 0) || (code >= 14 && code < 32)) {
      bad++;
    }
  }
  return bad >= 8 && bad / sample.length > 0.025;
}

export function parseAnkiImport(raw: string): ParsedAnkiImport {
  const text = String(raw || '').replace(/^\uFEFF/, '').trim();
  if (!text) {
    return { cards: [], format: 'delimited', detectedDecks: [], hasDeckColumn: false, skippedCount: 0 };
  }

  if (looksLikeBinaryText(text)) {
    return {
      cards: [],
      format: 'delimited',
      detectedDecks: [],
      hasDeckColumn: false,
      skippedCount: 0,
      error: 'Este conteúdo parece um arquivo binário (.apkg ou compactado). Use o botão "Escolher arquivo" acima para importar o .apkg diretamente.',
    };
  }

  // 1) Tenta JSON do Vértice primeiro
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cards) ? parsed.cards : null;
      if (list) {
        const cards: ImportedCardDraft[] = [];
        let skippedCount = 0;
        for (const item of list) {
          if (!item || typeof item !== 'object') {
            skippedCount++;
            continue;
          }
          const front = normalizeAnkiHtml(String(item.front || ''), true);
          const back = normalizeAnkiHtml(String(item.back || ''), true);
          const extra = item.extra ? normalizeAnkiHtml(String(item.extra), true) : undefined;
          if (item.kind === 'occlusion') {
            const occ = sanitizeFlashcardOcclusion(item.occlusion);
            if (!occ || extractOcclusionGroups(occ).length === 0) {
              skippedCount++;
              continue;
            }
            cards.push({
              kind: 'occlusion',
              header: typeof item.header === 'string' && item.header.trim() ? item.header.trim() : undefined,
              front,
              back: '',
              extra: extra || undefined,
              occlusion: occ,
              tags: Array.isArray(item.tags) ? item.tags.map((t: unknown) => String(t).trim()).filter(Boolean) : [],
            });
            continue;
          }
          if (!hasFlashcardContent(front)) {
            skippedCount++;
            continue;
          }
          const isCloze = item.kind === 'cloze' || extractClozeIndices(front).length > 0;
          if (!isCloze && !hasFlashcardContent(back)) {
            skippedCount++;
            continue;
          }
          cards.push({
            kind: isCloze ? 'cloze' : 'basic',
            header: typeof item.header === 'string' && item.header.trim() ? item.header.trim() : undefined,
            front,
            back: isCloze ? '' : back,
            extra: extra || undefined,
            tags: Array.isArray(item.tags) ? item.tags.map((t: unknown) => String(t).trim()).filter(Boolean) : [],
          });
        }
        return { cards, format: 'json', detectedDecks: [], hasDeckColumn: false, skippedCount };
      }
    } catch {
      // fallback para TSV/CSV
    }
  }

  // 2) Extrair diretivas do cabeçalho Anki (#separator, #html, #guid column, #notetype column, #deck column, #tags column, #deck:)
  const headers = extractAnkiHeaders(text);
  const body = text.slice(headers.bodyStartIndex);
  if (!body.trim()) {
    return { cards: [], format: headers.hasAnyDirective ? 'anki-txt' : 'delimited', detectedDecks: [], hasDeckColumn: false, skippedCount: 0 };
  }

  const sep = headers.sep ?? detectSeparator(body);
  const rows = parseDelimitedStream(body, sep);
  if (!rows.length) {
    return { cards: [], format: headers.hasAnyDirective ? 'anki-txt' : 'delimited', detectedDecks: [], hasDeckColumn: false, skippedCount: 0 };
  }

  let { guidCol, noteTypeCol, deckCol, tagsCol } = headers;

  // Heurística caso o usuário tenha colado linhas do Anki sem as linhas # do cabeçalho
  if (!headers.hasAnyDirective && rows.length > 0) {
    const sample = rows.slice(0, Math.min(5, rows.length));
    if (
      sample.every((r) => r.length >= 5) &&
      sample.every((r) => looksLikeAnkiGuid(r[0]) && looksLikeNoteType(r[1]))
    ) {
      guidCol = 0;
      noteTypeCol = 1;
      deckCol = 2;
    } else if (
      sample.every((r) => r.length >= 4) &&
      sample.every((r) => looksLikeNoteType(r[0]) && r[1].includes('::'))
    ) {
      noteTypeCol = 0;
      deckCol = 1;
    }
  }

  const isHtml = headers.isHtml ?? true;
  const metaCols = new Set<number>();
  if (guidCol >= 0) metaCols.add(guidCol);
  if (noteTypeCol >= 0) metaCols.add(noteTypeCol);
  if (deckCol >= 0) metaCols.add(deckCol);
  if (tagsCol >= 0) metaCols.add(tagsCol);

  // Separar colunas de conteúdo antes de resolver para poder detectar coluna de cabeçalho repetida (ex.: "Ortografia")
  const preparedRows = rows.map((cols) => {
    const guid = guidCol >= 0 ? (cols[guidCol] || '').trim() : undefined;
    const noteType = noteTypeCol >= 0 ? (cols[noteTypeCol] || '').trim() : undefined;
    const deckPath = (deckCol >= 0 ? (cols[deckCol] || '').trim() : '') || headers.defaultDeck || undefined;
    const rawTags = tagsCol >= 0 ? (cols[tagsCol] || '').trim() : '';
    const contentRaw: string[] = [];
    for (let i = 0; i < cols.length; i++) {
      if (metaCols.has(i)) continue;
      contentRaw.push(cols[i] || '');
    }
    return { guid, noteType, deckPath, rawTags, contentRaw };
  });

  const leadingHeaderIndex = detectLeadingHeaderColumn(preparedRows.map((r) => r.contentRaw));

  const cards: ImportedCardDraft[] = [];
  let skippedCount = 0;

  for (const row of preparedRows) {
    const resolved = resolveAnkiNoteFields(row.contentRaw, {
      isHtml,
      splitHrAnswer: true,
      leadingHeaderIndex,
    });
    if (!resolved) {
      skippedCount++;
      continue;
    }

    const tags = row.rawTags
      ? Array.from(
          new Set(
            row.rawTags
              .split(/[\s,]+/)
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        )
      : [];

    cards.push({
      kind: resolved.kind,
      header: resolved.header,
      front: resolved.front,
      back: resolved.back,
      extra: resolved.extra,
      tags,
      deckPath: row.deckPath || undefined,
      noteType: row.noteType || undefined,
      guid: row.guid || undefined,
    });
  }

  // Resolver hierarquia de baralhos / subbaralhos (ex.: CONCURSOS::Direito Constitucional → Direito Constitucional)
  const deckPaths = cards.map((c) => c.deckPath).filter((p): p is string => Boolean(p));
  const hierarchy = extractDeckHierarchy(deckPaths);
  const deckCounts = new Map<string, number>();

  for (const c of cards) {
    if (c.deckPath) {
      const h = hierarchy.get(c.deckPath);
      if (h) {
        c.deckSubject = h.subject;
        c.deckTopic = h.topic;
      }
      deckCounts.set(c.deckPath, (deckCounts.get(c.deckPath) || 0) + 1);
    }
  }

  const detectedDecks: DetectedAnkiDeck[] = Array.from(deckCounts.entries())
    .map(([deckPath, count]) => ({
      deckPath,
      suggestedSubject: hierarchy.get(deckPath)?.subject || deckPath,
      count,
    }))
    .sort((a, b) => a.suggestedSubject.localeCompare(b.suggestedSubject, 'pt-BR', { sensitivity: 'base' }));

  return {
    cards,
    format: headers.hasAnyDirective ? 'anki-txt' : 'delimited',
    detectedDecks,
    hasDeckColumn: (deckCol >= 0 || Boolean(headers.defaultDeck)) && detectedDecks.length > 0,
    skippedCount,
  };
}

export function parseImportedFlashcards(raw: string): ImportedCardDraft[] {
  return parseAnkiImport(raw).cards;
}

export function triggerFileDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
