import DOMPurify from 'dompurify';
import type { Flashcard, FlashcardKind, FlashcardSettings, Subject } from './types';
import { extractClozeIndices, formatColorHex, sanitizeFlashcardHtml, stripHtmlToText } from './fsrs';

export interface ImportedCardDraft {
  kind: FlashcardKind;
  header?: string;
  front: string;
  back: string;
  extra?: string;
  tags: string[];
  deckPath?: string;
  deckSubject?: string;
  deckTopic?: string;
  noteType?: string;
  guid?: string;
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

export function exportFlashcardsToAnkiTxt(
  cards: Flashcard[],
  subjects: Subject[],
): string {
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
    if (c.kind === 'cloze' && c.noteId) {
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
    for (const t of c.tags || []) {
      const clean = sanitizeTag(t);
      if (clean) tagSet.add(clean);
    }

    const col1 = escapeTsvField(c.front);
    const col2 = escapeTsvField(c.kind === 'cloze' ? (c.extra || '') : c.back);
    const col3 = escapeTsvField(c.kind === 'cloze' ? '' : (c.extra || ''));
    const col4 = Array.from(tagSet).join(' ');
    const col5 = deckName.replace(/\t/g, ' ');
    lines.push([col1, col2, col3, col4, col5].join('\t'));
  }

  return lines.join('\n');
}

export function exportFlashcardsToJson(cards: Flashcard[]): string {
  return JSON.stringify(
    {
      format: 'vertice-flashcards-v1',
      exportedAt: Date.now(),
      cards: cards.map((c) => ({
        kind: c.kind,
        header: c.header,
        front: c.front,
        back: c.back,
        extra: c.extra,
        tags: c.tags || [],
      })),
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

      // Remover imagens locais do Anki (não existem no Vértice) para evitar ícones quebrados
      if (tag === 'img') {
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

      // Remover tags de formatação vazias
      if ((tag === 'b' || tag === 'strong' || tag === 'i' || tag === 'em' || tag === 'u') && !el.textContent?.trim() && !el.querySelector('br')) {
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
    .replace(/<img\b[^>]*>/gi, '')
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

  // Se o campo veio com quebras de linha literais (\n) sem tags de bloco, preservá-las como <br>
  const hasBlockTags = /<(div|p|br|ul|ol|li|table|tr|blockquote|h[1-6])\b/i.test(withoutStyle);
  const withLineBreaks = hasBlockTags
    ? withoutStyle
    : withoutStyle.replace(/\r?\n/g, '<br>');

  let normalized: string;
  if (typeof document !== 'undefined' && typeof DOMPurify?.sanitize === 'function') {
    // Primeiro sanitizar permitindo style/color/font/img temporariamente para extrair semântica sem XSS
    const preSafe = DOMPurify.sanitize(withLineBreaks, {
      ALLOWED_TAGS: [
        'b', 'strong', 'i', 'em', 'u', 'br', 'p', 'div', 'ul', 'ol', 'li',
        'code', 'span', 'font', 'sub', 'sup', 'blockquote', 'table', 'thead',
        'tbody', 'tr', 'th', 'td', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'img',
      ],
      ALLOWED_ATTR: ['class', 'style', 'color', 'alt'],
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
    const otherDirective = /^#(columns|notetype|deck|tags)\s*:/i.test(trimmed);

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

const HEADER_FIELD_RE = /\b(t[ií]tulo|cabe[çc]alho|header|assunto|tema|t[oó]pico|mat[eé]ria|disciplina|cap[ií]tulo|se[çc][aã]o|contexto|subt[ií]tulo|title|topic|subject|heading|categoria|m[oó]dulo|unidade)\b/i;
const FRONT_FIELD_RE = /\b(frente|pergunta|front|question|enunciado|quest[aã]o|termo|conceito|cloze|omiss[aã]o)\b|^texto?$|^text$/i;
const BACK_FIELD_RE = /^(?!.*\bextra\b).*\b(verso|resposta|back|answer|defini[çc][aã]o|gabarito|significado)\b/i;
const EXTRA_FIELD_RE = /\b(extra|obs|observa[çc][aã]o|observa[çc][õo]es|nota|notas|bizu|dica|coment[aá]rio|coment[aá]rios|explica[çc][aã]o|mnem[oô]nico|refer[eê]ncia)\b/i;

export interface ResolvedAnkiFields {
  kind: FlashcardKind;
  header?: string;
  front: string;
  back: string;
  extra?: string;
}

/**
 * Resolve os papéis (cabeçalho, frente, verso, extra) dos campos de uma nota do Anki.
 * - Detecta Cloze ({{c1::...}}) em QUALQUER campo (não só no campo 0), tratando campos anteriores como cabeçalho/título.
 * - Em notas Básicas, usa os nomes reais dos campos do tipo de nota do Anki (ex.: "Título", "Cabeçalho", "Frente", "Verso")
 *   para não confundir o título/cabeçalho com a pergunta.
 */
export function resolveAnkiNoteFields(
  rawFields: string[],
  opts: { fieldNames?: string[]; isHtml?: boolean; splitHrAnswer?: boolean } = {},
): ResolvedAnkiFields | null {
  const isHtml = opts.isHtml ?? true;
  const fieldNames = opts.fieldNames || [];

  const entries = rawFields.map((raw, idx) => {
    const norm = normalizeAnkiHtml(raw, isHtml);
    const plain = stripHtmlToText(norm);
    const name = (fieldNames[idx] || '').trim();
    return { idx, raw, norm, plain, name };
  });

  // 1) Se QUALQUER campo contém marcação Cloze {{c1::...}}, ele é a frente do card Cloze!
  const clozeEntry = entries.find((e) => e.plain.length > 0 && extractClozeIndices(e.norm).length > 0);
  if (clozeEntry) {
    const beforeHeader = entries
      .filter((e) => e.idx < clozeEntry.idx && e.plain.length > 0)
      .map((e) => e.plain)
      .join(' · ')
      .trim();

    const extraParts = entries
      .filter((e) => e.idx > clozeEntry.idx && e.plain.length > 0)
      .map((e) => e.norm);

    return {
      kind: 'cloze',
      header: beforeHeader || undefined,
      front: clozeEntry.norm,
      back: '',
      extra: extraParts.length ? extraParts.join('<br><br>') : undefined,
    };
  }

  // 2) Nota Básica: tentar mapear pelos nomes explícitos dos campos do Anki (quando disponíveis)
  const nonEmpty = entries.filter((e) => e.plain.length > 0);
  if (nonEmpty.length < 2) return null;

  if (fieldNames.length > 0) {
    const explicitFront = nonEmpty.find((e) => e.name && FRONT_FIELD_RE.test(e.name));
    const explicitBack = nonEmpty.find((e) => e.name && BACK_FIELD_RE.test(e.name) && e.idx !== explicitFront?.idx);

    if (explicitFront && explicitBack) {
      const headerParts = nonEmpty
        .filter((e) => e.idx !== explicitFront.idx && e.idx !== explicitBack.idx && (HEADER_FIELD_RE.test(e.name) || e.idx < explicitFront.idx))
        .map((e) => e.plain);
      const headerSet = new Set(
        nonEmpty
          .filter((e) => e.idx !== explicitFront.idx && e.idx !== explicitBack.idx && (HEADER_FIELD_RE.test(e.name) || e.idx < explicitFront.idx))
          .map((e) => e.idx),
      );
      const extraParts = nonEmpty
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

    // Se o primeiro campo preenchido tem nome de cabeçalho/título e há >= 2 campos depois dele (Frente + Verso)
    const first = nonEmpty[0];
    if (first.name && HEADER_FIELD_RE.test(first.name) && nonEmpty.length >= 3) {
      const afterHeader = nonEmpty.slice(1);
      const nonExtra = afterHeader.filter((e) => !EXTRA_FIELD_RE.test(e.name));
      const frontEntry = nonExtra[0] ?? afterHeader[0];
      const backEntry = nonExtra[1] ?? afterHeader[1];
      if (frontEntry && backEntry) {
        const extraParts = afterHeader
          .filter((e) => e.idx !== frontEntry.idx && e.idx !== backEntry.idx)
          .map((e) => e.norm);
        return {
          kind: 'basic',
          header: first.plain,
          front: frontEntry.norm,
          back: backEntry.norm,
          extra: extraParts.length ? extraParts.join('<br><br>') : undefined,
        };
      }
    }
  }

  // 3) Fallback posicional (também trata "Cartões em texto simples" com <hr id=answer>)
  const frontEntry = nonEmpty[0];
  const rawBack = opts.splitHrAnswer ? splitCardsExportAnswer(nonEmpty[1].raw) : nonEmpty[1].raw;
  const backNorm = opts.splitHrAnswer ? normalizeAnkiHtml(rawBack, isHtml) : nonEmpty[1].norm;
  if (!stripHtmlToText(backNorm)) return null;

  const extraParts = nonEmpty.slice(2).map((e) => e.norm);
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
          if (!stripHtmlToText(front)) {
            skippedCount++;
            continue;
          }
          const isCloze = item.kind === 'cloze' || extractClozeIndices(front).length > 0;
          if (!isCloze && !stripHtmlToText(back)) {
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

  // 2) Extrair diretivas do cabeçalho Anki (#separator, #html, #guid column, #notetype column, #deck column, #tags column)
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

  const cards: ImportedCardDraft[] = [];
  let skippedCount = 0;

  for (const cols of rows) {
    const guid = guidCol >= 0 ? (cols[guidCol] || '').trim() : undefined;
    const noteType = noteTypeCol >= 0 ? (cols[noteTypeCol] || '').trim() : undefined;
    const deckPath = deckCol >= 0 ? (cols[deckCol] || '').trim() : undefined;
    const rawTags = tagsCol >= 0 ? (cols[tagsCol] || '').trim() : '';

    // Todas as colunas que NÃO são metadados do Anki são campos de conteúdo da nota
    const contentRaw: string[] = [];
    for (let i = 0; i < cols.length; i++) {
      if (metaCols.has(i)) continue;
      contentRaw.push(cols[i] || '');
    }

    const resolved = resolveAnkiNoteFields(contentRaw, { isHtml, splitHrAnswer: true });
    if (!resolved) {
      skippedCount++;
      continue;
    }

    const tags = rawTags
      ? Array.from(
          new Set(
            rawTags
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
      deckPath: deckPath || undefined,
      noteType: noteType || undefined,
      guid: guid || undefined,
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
    hasDeckColumn: deckCol >= 0 && detectedDecks.length > 0,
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
