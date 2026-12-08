import { Marked, type Token, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import type { Subject, Summary, SummaryHighlight, SummarySource, SummaryStatus, Topic } from './types';
import { uid } from './util';

export const SUMMARY_SOURCES: { id: SummarySource; label: string }[] = [
  { id: 'claude', label: 'Claude' },
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'outra', label: 'Outra IA' },
  { id: 'eu', label: 'Escrito por mim' },
];

export const defaultStatusForSource = (source: SummarySource): SummaryStatus =>
  source === 'eu' ? 'conferido' : 'a-conferir';

export const summarySourceLabel = (source: SummarySource, custom?: string): string => {
  const trimmed = custom?.trim();
  if (trimmed) return trimmed;
  return SUMMARY_SOURCES.find((s) => s.id === source)?.label ?? 'Outra IA';
};

export function normalizeMatch(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function stripLeadingNumber(s: string): string {
  return s.replace(/^\d+(?:\.\d+)*[.)\-–]?\s+/, '').trim();
}

export function slugifyFileName(s: string): string {
  const clean = s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return clean || 'resumo';
}

export interface ParsedFrontmatter {
  hasFrontmatter: boolean;
  title?: string;
  subjectName?: string;
  topicNames: string[];
  source?: SummarySource;
  sourceLabel?: string;
  body: string;
}

function unquote(v: string): string {
  const t = v.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function parseListValue(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ',') {
      const item = unquote(cur);
      if (item) out.push(item);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const last = unquote(cur);
  if (last) out.push(last);
  return out;
}

export function parseSourceFromHeader(raw: string): { source: SummarySource; sourceLabel?: string } {
  const label = unquote(raw);
  const norm = normalizeMatch(label);
  if (!norm) return { source: 'outra' };
  if (norm.includes('claude') || norm.includes('anthropic')) {
    return { source: 'claude', sourceLabel: norm === 'claude' ? undefined : label };
  }
  if (norm.includes('chatgpt') || norm.includes('openai') || /\bgpt\b/.test(norm)) {
    return { source: 'chatgpt', sourceLabel: norm === 'chatgpt' ? undefined : label };
  }
  if (norm.includes('gemini') || norm.includes('google')) {
    return { source: 'gemini', sourceLabel: norm === 'gemini' ? undefined : label };
  }
  if (norm === 'eu' || norm === 'proprio' || norm === 'autoral' || norm === 'escrito por mim') {
    return { source: 'eu' };
  }
  return { source: 'outra', sourceLabel: label };
}

export function parseSummaryFrontmatter(raw: string): ParsedFrontmatter {
  const text = raw.replace(/^\uFEFF/, '');
  const match = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) {
    return { hasFrontmatter: false, topicNames: [], body: text };
  }

  const headerLines = match[1].split(/\r?\n/);
  const body = text.slice(match[0].length).replace(/^\r?\n/, '');
  const fields: Record<string, string> = {};
  const listFields: Record<string, string[]> = {};
  let currentListKey: string | null = null;

  for (const line of headerLines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const listItem = line.match(/^\s*-\s+(.*)$/);
    if (listItem && currentListKey) {
      const val = unquote(listItem[1]);
      if (val) {
        listFields[currentListKey] = listFields[currentListKey] || [];
        listFields[currentListKey].push(val);
      }
      continue;
    }
    const kv = line.match(/^([^:]+):(.*)$/);
    if (!kv) {
      currentListKey = null;
      continue;
    }
    const key = normalizeMatch(kv[1]).replace(/\s+/g, '_');
    const val = kv[2].trim();
    if (!val) {
      currentListKey = key;
      listFields[key] = listFields[key] || [];
    } else {
      currentListKey = null;
      fields[key] = val;
    }
  }

  const titleRaw = fields.titulo ?? fields.title;
  const subjectRaw = fields.materia ?? fields.disciplina ?? fields.subject;
  const topicsRaw = fields.topicos ?? fields.topics ?? fields.assuntos;
  const topicsArr = topicsRaw
    ? parseListValue(topicsRaw)
    : (listFields.topicos ?? listFields.topics ?? listFields.assuntos ?? []);
  const sourceRaw = fields.fonte ?? fields.source;

  const parsedSource = sourceRaw ? parseSourceFromHeader(sourceRaw) : undefined;

  return {
    hasFrontmatter: true,
    title: titleRaw ? unquote(titleRaw) : undefined,
    subjectName: subjectRaw ? unquote(subjectRaw) : undefined,
    topicNames: topicsArr,
    source: parsedSource?.source,
    sourceLabel: parsedSource?.sourceLabel,
    body,
  };
}

export interface EditalMatchResult {
  subjectId?: string;
  topicIds: string[];
  unmatchedSubject?: string;
  unmatchedTopics: string[];
}

function findTopicMatch(topics: Topic[], rawName: string): Topic | undefined {
  const norm = normalizeMatch(rawName);
  const normNoNum = normalizeMatch(stripLeadingNumber(rawName));
  if (!norm) return undefined;

  // 1. correspondência exata (ignorando maiúsculas, acentos e numeração)
  const exact = topics.find((t) => {
    const tn = normalizeMatch(t.title);
    const tnNoNum = normalizeMatch(stripLeadingNumber(t.title));
    return tn === norm || tnNoNum === norm || tn === normNoNum || tnNoNum === normNoNum;
  });
  if (exact) return exact;

  // 2. correspondência por inclusão quando não ambígua (ou melhor cobertura)
  const candidates = topics.filter((t) => {
    const tn = normalizeMatch(stripLeadingNumber(t.title));
    return tn.length >= 4 && (tn.includes(normNoNum) || normNoNum.includes(tn));
  });
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    candidates.sort((a, b) => Math.abs(a.title.length - rawName.length) - Math.abs(b.title.length - rawName.length));
    return candidates[0];
  }
  return undefined;
}

export function matchFrontmatterToEdital(
  meta: Pick<ParsedFrontmatter, 'subjectName' | 'topicNames'>,
  subjects: Subject[],
): EditalMatchResult {
  let matchedSubject: Subject | undefined;
  let unmatchedSubject: string | undefined;

  if (meta.subjectName) {
    const norm = normalizeMatch(meta.subjectName);
    matchedSubject =
      subjects.find((s) => normalizeMatch(s.name) === norm) ??
      subjects.find((s) => {
        const sn = normalizeMatch(s.name);
        return sn.length >= 4 && (sn.includes(norm) || norm.includes(sn));
      });
    if (!matchedSubject) unmatchedSubject = meta.subjectName;
  }

  const topicIds: string[] = [];
  const unmatchedTopics: string[] = [];

  if (meta.topicNames.length) {
    if (matchedSubject) {
      for (const name of meta.topicNames) {
        const found = findTopicMatch(matchedSubject.topics, name);
        if (found) {
          if (!topicIds.includes(found.id)) topicIds.push(found.id);
        } else {
          unmatchedTopics.push(name);
        }
      }
    } else {
      unmatchedTopics.push(...meta.topicNames);
    }
  }

  return {
    subjectId: matchedSubject?.id,
    topicIds,
    unmatchedSubject,
    unmatchedTopics,
  };
}

export interface TocHeading {
  id: string;
  level: number;
  text: string;
}

export interface RenderedMarkdown {
  html: string;
  toc: TocHeading[];
}

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizeRelAssetPath(raw: string): string {
  let decoded = raw.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {}
  return decoded
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_HTTP_RE = /^https?:\/\//i;
const SAFE_HREF_RE = /^(?:https?:\/\/|mailto:|#)/i;

export function resolveAssetUrl(href: string, assets: Record<string, string>): string | null {
  const clean = (href || '').trim();
  if (!clean) return null;
  if (SAFE_DATA_IMAGE_RE.test(clean) || clean.startsWith('blob:') || SAFE_HTTP_RE.test(clean)) {
    return clean;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) {
    // Bloqueia javascript:, file:, data:text/html, etc.
    return null;
  }
  const rel = normalizeRelAssetPath(clean);
  if (!rel || rel.split('/').includes('..')) return null;

  if (assets[rel]) return assets[rel];
  const lower = rel.toLowerCase();
  for (const [k, v] of Object.entries(assets)) {
    if (normalizeRelAssetPath(k).toLowerCase() === lower) return v;
  }
  return null;
}

export function renderSummaryMarkdown(markdown: string, assets: Record<string, string> = {}): RenderedMarkdown {
  const toc: TocHeading[] = [];
  const usedIds = new Map<string, number>();

  const makeId = (text: string) => {
    const base =
      'sec-' +
      (text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'secao');
    const n = usedIds.get(base) ?? 0;
    usedIds.set(base, n + 1);
    return n === 0 ? base : `${base}-${n + 1}`;
  };

  const md = new Marked({
    gfm: true,
    breaks: false,
  });

  md.use({
    renderer: {
      heading(this: any, token: Tokens.Heading) {
        const inner = this.parser.parseInline(token.tokens);
        const plain = token.text.replace(/[*_`~[\]()]/g, '').trim();
        const id = makeId(plain);
        if (token.depth <= 3 && plain) {
          toc.push({ id, level: token.depth, text: plain });
        }
        return `<h${token.depth} id="${escapeAttr(id)}">${inner}</h${token.depth}>\n`;
      },
      table(this: any, token: Tokens.Table) {
        let header = '';
        let cell = '';
        for (let j = 0; j < token.header.length; j++) {
          const align = token.align[j];
          const attr = align ? ` align="${escapeAttr(align)}"` : '';
          cell += `<th${attr}>${this.parser.parseInline(token.header[j].tokens)}</th>`;
        }
        header += `<tr>${cell}</tr>\n`;

        let body = '';
        for (let j = 0; j < token.rows.length; j++) {
          const row = token.rows[j];
          let rowCells = '';
          for (let k = 0; k < row.length; k++) {
            const align = token.align[k];
            const attr = align ? ` align="${escapeAttr(align)}"` : '';
            rowCells += `<td${attr}>${this.parser.parseInline(row[k].tokens)}</td>`;
          }
          body += `<tr>${rowCells}</tr>\n`;
        }
        return `<div class="sum-table-wrap"><table><thead>${header}</thead><tbody>${body}</tbody></table></div>\n`;
      },
      image(token: Tokens.Image) {
        const resolved = resolveAssetUrl(token.href || '', assets);
        const alt = escapeAttr(token.text || '');
        const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
        if (!resolved) {
          const label = escapeHtml(token.text || token.href || 'imagem');
          return `<span class="sum-img-missing">Imagem não encontrada: ${label}</span>`;
        }
        // Sempre renderiza dentro de <img> (nunca SVG inline)
        return `<figure class="sum-figure"><img src="${escapeAttr(resolved)}" alt="${alt}"${title} loading="lazy" />${token.text ? `<figcaption>${escapeHtml(token.text)}</figcaption>` : ''}</figure>`;
      },
      link(this: any, token: Tokens.Link) {
        const href = (token.href || '').trim();
        const inner = this.parser.parseInline(token.tokens);
        if (!SAFE_HREF_RE.test(href)) {
          return inner;
        }
        const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
        const isHash = href.startsWith('#');
        return isHash
          ? `<a href="${escapeAttr(href)}"${title}>${inner}</a>`
          : `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer"${title}>${inner}</a>`;
      },
      html(token: Tokens.HTML | Tokens.Tag) {
        // Escapa ou deixa DOMPurify filtrar qualquer HTML bruto (nunca permite <svg> embutido)
        return token.text;
      },
    },
  });

  const rawHtml = md.parse(markdown || '') as string;

  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['svg', 'math', 'script', 'iframe', 'object', 'embed', 'style', 'form', 'input', 'textarea', 'button', 'select', 'meta', 'link', 'base'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick', 'onmouseover', 'srcdoc'],
    ADD_ATTR: ['target', 'rel', 'loading', 'align'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|#|blob:|data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml);base64,)/i,
  });

  return { html: cleanHtml, toc };
}

export function buildSummaryExportMarkdown(
  summary: Summary,
  subject?: Subject,
  topics: Topic[] = [],
): string {
  const lines: string[] = ['---'];
  lines.push(`titulo: ${summary.title}`);
  if (subject) lines.push(`materia: ${subject.name}`);
  if (topics.length) {
    const names = topics.map((t) => (t.title.includes(',') ? `"${t.title.replace(/"/g, '')}"` : t.title));
    lines.push(`topicos: [${names.join(', ')}]`);
  }
  lines.push(`fonte: ${summarySourceLabel(summary.source, summary.sourceLabel)}`);
  lines.push('---', '');
  return lines.join('\n') + summary.content;
}

/* ==================== Notion-like Blocks & Inline Markdown ==================== */

export interface SummaryListItem {
  id: string;
  text: string;
  indent: number;
  ordered: boolean;
}

export type SummaryBlock =
  | { id: string; type: 'heading'; depth: 1 | 2 | 3 | 4; text: string }
  | { id: string; type: 'paragraph'; text: string }
  | { id: string; type: 'list'; items: SummaryListItem[] }
  | { id: string; type: 'blockquote'; text: string }
  | { id: string; type: 'table'; headers: string[]; align: ('left' | 'center' | 'right' | null)[]; rows: string[][] }
  | { id: string; type: 'code'; lang: string; code: string }
  | { id: string; type: 'image'; alt: string; src: string; title?: string }
  | { id: string; type: 'qa'; question: string; answer: string }
  | { id: string; type: 'hr' }
  | { id: string; type: 'raw'; raw: string };

const inlineMd = new Marked({ gfm: true, breaks: true });
inlineMd.use({
  renderer: {
    link(this: any, token: Tokens.Link) {
      const href = (token.href || '').trim();
      const inner = this.parser.parseInline(token.tokens);
      if (!SAFE_HREF_RE.test(href)) return inner;
      const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
      const isHash = href.startsWith('#');
      return isHash
        ? `<a href="${escapeAttr(href)}"${title}>${inner}</a>`
        : `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer"${title}>${inner}</a>`;
    },
  },
});

export function renderInlineMarkdown(text: string): string {
  if (!text) return '';
  const raw = inlineMd.parseInline(text) as string;
  return DOMPurify.sanitize(raw, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['svg', 'math', 'script', 'iframe', 'object', 'embed', 'style', 'form', 'input', 'textarea', 'button', 'select', 'meta', 'link', 'base'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick', 'onmouseover', 'srcdoc'],
    ADD_ATTR: ['target', 'rel'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|#|blob:|data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml);base64,)/i,
  });
}

function flattenListTokens(list: Tokens.List, indent: number, out: SummaryListItem[]) {
  for (const item of list.items) {
    const textParts: string[] = [];
    const nestedLists: Tokens.List[] = [];
    for (const child of item.tokens || []) {
      if (child.type === 'list') {
        nestedLists.push(child as Tokens.List);
      } else if (child.type === 'text' || child.type === 'paragraph') {
        textParts.push((child as any).text || '');
      } else if (child.type !== 'space') {
        textParts.push((child as any).raw?.trim() || '');
      }
    }
    const text = textParts.join('\n').trim() || item.text.split(/\r?\n/)[0]?.trim() || '';
    out.push({ id: uid(), text, indent, ordered: Boolean(list.ordered) });
    for (const nl of nestedLists) {
      flattenListTokens(nl, indent + 1, out);
    }
  }
}

export function parseMarkdownBlocks(markdown: string): SummaryBlock[] {
  const src = (markdown || '').replace(/\r\n/g, '\n');
  if (!src.trim()) return [];
  const lexer = new Marked({ gfm: true, breaks: false });
  const tokens = lexer.lexer(src);
  const blocks: SummaryBlock[] = [];

  const tokenList = tokens as Token[];
  for (let ti = 0; ti < tokenList.length; ti++) {
    const tok = tokenList[ti];
    if (tok.type === 'space') continue;
    if (tok.type === 'html') {
      const rawHtml = (tok.raw || '').trim();
      const singleQa = rawHtml.match(/^<details\b[^>]*>\s*<summary\b[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>$/i);
      if (singleQa) {
        blocks.push({
          id: uid(),
          type: 'qa',
          question: singleQa[1].trim(),
          answer: singleQa[2].trim(),
        });
        continue;
      }
      if (/^<details\b/i.test(rawHtml) && !/<\/details>/i.test(rawHtml)) {
        let combined = rawHtml;
        let endIdx = -1;
        for (let tj = ti + 1; tj < tokenList.length; tj++) {
          combined += '\n' + (tokenList[tj].raw || '');
          if (/<\/details>/i.test(tokenList[tj].raw || '')) {
            endIdx = tj;
            break;
          }
        }
        if (endIdx > ti) {
          const multiQa = combined.trim().match(/^<details\b[^>]*>\s*<summary\b[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>$/i);
          if (multiQa) {
            blocks.push({
              id: uid(),
              type: 'qa',
              question: multiQa[1].trim(),
              answer: multiQa[2].trim(),
            });
            ti = endIdx;
            continue;
          }
        }
      }
    }
    if (tok.type === 'heading') {
      const h = tok as Tokens.Heading;
      const depth = Math.max(1, Math.min(4, h.depth)) as 1 | 2 | 3 | 4;
      blocks.push({ id: uid(), type: 'heading', depth, text: h.text.trim() });
      continue;
    }
    if (tok.type === 'paragraph') {
      const p = tok as Tokens.Paragraph;
      if (p.tokens?.length === 1 && p.tokens[0].type === 'image') {
        const img = p.tokens[0] as Tokens.Image;
        blocks.push({
          id: uid(),
          type: 'image',
          alt: img.text || '',
          src: img.href || '',
          title: img.title || undefined,
        });
      } else {
        blocks.push({ id: uid(), type: 'paragraph', text: p.text });
      }
      continue;
    }
    if (tok.type === 'list') {
      const items: SummaryListItem[] = [];
      flattenListTokens(tok as Tokens.List, 0, items);
      if (items.length) blocks.push({ id: uid(), type: 'list', items });
      continue;
    }
    if (tok.type === 'blockquote') {
      const bq = tok as Tokens.Blockquote;
      const clean = bq.raw
        .split('\n')
        .map((line) => line.replace(/^\s*>\s?/, ''))
        .join('\n')
        .trim();
      blocks.push({ id: uid(), type: 'blockquote', text: clean || bq.text.trim() });
      continue;
    }
    if (tok.type === 'table') {
      const tb = tok as Tokens.Table;
      blocks.push({
        id: uid(),
        type: 'table',
        headers: tb.header.map((c) => c.text.trim()),
        align: tb.align.map((a) => (a === 'left' || a === 'center' || a === 'right' ? a : null)),
        rows: tb.rows.map((r) => r.map((c) => c.text.trim())),
      });
      continue;
    }
    if (tok.type === 'code') {
      const c = tok as Tokens.Code;
      blocks.push({ id: uid(), type: 'code', lang: c.lang || '', code: c.text });
      continue;
    }
    if (tok.type === 'hr') {
      blocks.push({ id: uid(), type: 'hr' });
      continue;
    }
    if (tok.raw?.trim()) {
      blocks.push({ id: uid(), type: 'raw', raw: tok.raw.trim() });
    }
  }
  return blocks;
}

function escapeTableCell(s: string): string {
  return (s || '').replace(/\r?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();
}

export function blocksToMarkdown(blocks: SummaryBlock[]): string {
  const parts: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        parts.push(`${'#'.repeat(b.depth)} ${b.text.trim()}`);
        break;
      case 'paragraph':
        if (b.text.trim()) parts.push(b.text.trim());
        break;
      case 'blockquote': {
        const lines = b.text.split('\n').map((l) => (l.trim() ? `> ${l}` : '>'));
        parts.push(lines.join('\n'));
        break;
      }
      case 'list': {
        const counters = new Map<number, number>();
        const lines: string[] = [];
        for (const it of b.items) {
          for (const k of [...counters.keys()]) {
            if (k > it.indent) counters.delete(k);
          }
          const pad = '   '.repeat(it.indent);
          if (it.ordered) {
            const n = (counters.get(it.indent) || 0) + 1;
            counters.set(it.indent, n);
            lines.push(`${pad}${n}. ${it.text}`);
          } else {
            counters.delete(it.indent);
            lines.push(`${pad}- ${it.text}`);
          }
        }
        if (lines.length) parts.push(lines.join('\n'));
        break;
      }
      case 'table': {
        const cols = Math.max(1, b.headers.length);
        const hdr = Array.from({ length: cols }, (_, i) => escapeTableCell(b.headers[i] || '')).join(' | ');
        const sep = Array.from({ length: cols }, (_, i) => {
          const a = b.align[i];
          if (a === 'center') return ':---:';
          if (a === 'right') return '---:';
          if (a === 'left') return ':---';
          return '---';
        }).join(' | ');
        const rows = b.rows.map(
          (r) => `| ${Array.from({ length: cols }, (_, i) => escapeTableCell(r[i] || '')).join(' | ')} |`,
        );
        parts.push([`| ${hdr} |`, `| ${sep} |`, ...rows].join('\n'));
        break;
      }
      case 'code':
        parts.push(`\`\`\`${b.lang || ''}\n${b.code}\n\`\`\``);
        break;
      case 'image':
        parts.push(`![${b.alt}](${b.src}${b.title ? ` "${b.title}"` : ''})`);
        break;
      case 'qa':
        parts.push(`<details>\n<summary>${b.question.trim() || 'Pergunta'}</summary>\n\n${b.answer.trim()}\n</details>`);
        break;
      case 'hr':
        parts.push('---');
        break;
      case 'raw':
        if (b.raw.trim()) parts.push(b.raw.trim());
        break;
    }
  }
  return parts.join('\n\n') + (parts.length ? '\n' : '');
}

/* ==================== Hidden Question Answers (Gabarito dentro da pergunta) ==================== */

export interface FoldedQuestionGroup {
  startBlockId: string;
  memberBlockIds: string[];
  number?: number;
  answerMd: string;
}

export interface HiddenAnswersAnalysis {
  listItemAnswers: Record<string, string>;
  hiddenListItemKeys: Set<string>;
  blockGroups: Record<string, FoldedQuestionGroup>;
  groupedMemberIds: Set<string>;
  hiddenBlockIds: Set<string>;
}

function stripMdPlain(s: string): string {
  return (s || '')
    .replace(/[*_`~]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

function getGabaritoHeaderLevel(block: SummaryBlock): number | null {
  if (block.type !== 'heading' && block.type !== 'paragraph') return null;
  const firstLine = block.text.split('\n')[0] || '';
  if (block.type === 'paragraph' && block.text.includes('\n')) return null;
  const clean = stripMdPlain(firstLine)
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/^\d+(?:\.\d+)*[.)\-–—]?\s*/, '')
    .replace(/[:\-–—\s]+$/, '')
    .trim();
  const norm = normalizeMatch(clean);
  if (!norm) return null;
  const isGab =
    /^gabarito(?:\s+(?:comentado|comentados|oficial|final|rapido|das\s+questoes|dos\s+exercicios|do\s+simulado|e\s+comentarios|e\s+justificativas|e\s+resolucao|respostas))?$/.test(norm) ||
    /^respostas?(?:\s+(?:comentadas|das\s+questoes|dos\s+exercicios|finais|corretas|do\s+simulado))?$/.test(norm) ||
    /^chave\s+de\s+respostas?$/.test(norm) ||
    /^resolucao(?:\s+(?:comentada|das\s+questoes|dos\s+exercicios))?$/.test(norm) ||
    /^comentarios?\s+(?:das\s+questoes|do\s+gabarito)$/.test(norm);
  if (!isGab) return null;
  return block.type === 'heading' ? block.depth : 5;
}

function extractInlineGabaritoSectionBlock(block: SummaryBlock): string | null {
  if (block.type !== 'paragraph' && block.type !== 'blockquote') return null;
  const m = block.text.match(
    /^\s*(?:\*{1,2}|_{1,2})?(?:gabarito(?:\s+comentado|\s+das\s+quest[oõ]es)?|respostas?(?:\s+comentadas)?)(?:\*{1,2}|_{1,2})?\s*[:\-–—]\s*(?:\*{1,2}|_{1,2})?\s*([\s\S]+)$/i,
  );
  return m ? m[1].trim() : null;
}

function isQuestionsSectionHeader(block: SummaryBlock): boolean {
  if (block.type !== 'heading' && block.type !== 'paragraph') return false;
  if (block.type === 'paragraph' && block.text.includes('\n')) return false;
  const norm = normalizeMatch(stripMdPlain(block.text));
  if (!norm) return false;
  return /\b(?:questoes|questao|exercicios|simulado|mini simulado|fixacao|teste rapido|teste seus conhecimentos|perguntas|revisao ativa|pratique|bateria de questoes|hora de praticar|certo ou errado|julgue os itens)\b/.test(norm);
}

function extractCompactLineAnswers(text: string): Map<number, string> | null {
  const singleLine = text.replace(/\n+/g, ' ').trim();
  const pairs = new Map<number, string>();
  const re = /(?:^|[\s|,;·•/]+)(?:\*{1,2})?(?:q(?:uest[aã]o)?\s*)?(\d{1,2})\s*(?:[-–—:.)])\s*(?:\*{1,2})?\s*([^|,;·•\n]+?)(?=(?:\s*[|,;·•]\s*|\s+)(?:\*{1,2})?(?:q(?:uest[aã]o)?\s*)?\d{1,2}\s*[-–—:.)]|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(singleLine))) {
    const n = Number(m[1]);
    const val = m[2].trim();
    if (n >= 1 && n <= 99 && val && !pairs.has(n)) {
      pairs.set(n, val);
    }
  }
  return pairs.size >= 2 ? pairs : null;
}

function matchNumberedStart(line: string): { num: number; rest: string } | null {
  const cleanLead = line.trim();
  if (!cleanLead) return null;
  const qMatch = cleanLead.match(
    /^(?:\*{1,2}|_{1,2})?(?:quest[aã]o|item|pergunta|q\.?)\s*0*(\d{1,2})\b(?:\*{1,2}|_{1,2})?\s*(?:\([^)]*\))?\s*[:\-–—.)]*\s*(?:\*{1,2}|_{1,2})?\s*([\s\S]*)$/i,
  );
  if (qMatch) {
    return { num: Number(qMatch[1]), rest: qMatch[2].trim() };
  }
  const nMatch = cleanLead.match(
    /^(?:\*{1,2}|_{1,2})?0*(\d{1,2})\s*[.)\-–—:]\s*(?:\*{1,2}|_{1,2})?\s*([\s\S]+)$/,
  );
  if (nMatch) {
    const num = Number(nMatch[1]);
    if (num >= 1 && num <= 99) {
      return { num, rest: nMatch[2].trim() };
    }
  }
  return null;
}

function parseGabaritoAnswers(sectionBlocks: SummaryBlock[], inlineBody?: string): Map<number, string> {
  const answers = new Map<number, string>();
  let currentNum: number | null = null;

  const appendAnswer = (num: number, chunk: string) => {
    const trimmed = chunk.trim();
    if (!trimmed) return;
    const prev = answers.get(num);
    answers.set(num, prev ? `${prev}\n${trimmed}` : trimmed);
  };

  const parseTextBody = (text: string) => {
    const compact = extractCompactLineAnswers(text);
    if (compact) {
      for (const [k, v] of compact) answers.set(k, v);
      currentNum = null;
      return;
    }
    for (const line of text.split('\n')) {
      const m = matchNumberedStart(line);
      if (m) {
        currentNum = m.num;
        if (m.rest) appendAnswer(m.num, m.rest);
      } else if (currentNum !== null && line.trim()) {
        appendAnswer(currentNum, line.trim());
      }
    }
  };

  if (inlineBody) parseTextBody(inlineBody);

  for (const b of sectionBlocks) {
    if (b.type === 'list') {
      let autoCounter = 0;
      let activeItemNum: number | null = null;
      for (const it of b.items) {
        if (it.indent === 0) {
          const explicit = matchNumberedStart(it.text);
          if (explicit) {
            activeItemNum = explicit.num;
            autoCounter = explicit.num;
            appendAnswer(explicit.num, explicit.rest || it.text);
          } else {
            autoCounter += 1;
            activeItemNum = autoCounter;
            appendAnswer(autoCounter, it.text);
          }
        } else if (activeItemNum !== null && it.text.trim()) {
          appendAnswer(activeItemNum, `• ${it.text.trim()}`);
        }
      }
      currentNum = activeItemNum;
      continue;
    }
    if (b.type === 'table') {
      for (const row of b.rows) {
        const first = stripMdPlain(row[0] || '');
        const nm = first.match(/^(?:q(?:uest[aã]o)?|item|#)?\s*0*(\d{1,2})\b/i);
        if (!nm) continue;
        const num = Number(nm[1]);
        const restCols = row.slice(1).map((c) => c.trim()).filter(Boolean);
        if (restCols.length) {
          const formatted = restCols.length >= 2
            ? `**${stripMdPlain(restCols[0])}** — ${restCols.slice(1).join(' · ')}`
            : restCols[0];
          appendAnswer(num, formatted);
        }
      }
      currentNum = null;
      continue;
    }
    if (b.type === 'paragraph' || b.type === 'blockquote' || b.type === 'heading') {
      parseTextBody(b.text);
    }
  }

  return answers;
}

function getBlockQuestionStartNumber(block: SummaryBlock): number | null {
  if (block.type === 'heading' || block.type === 'paragraph') {
    const firstLine = block.text.split('\n')[0] || '';
    const m = matchNumberedStart(firstLine);
    return m ? m.num : null;
  }
  return null;
}

/**
 * Detecta seções de gabarito ao final de questões (ou respostas inline "Gabarito:/Resposta:")
 * e associa cada resposta de forma oculta à respectiva pergunta para exibição interativa.
 */
export function detectHiddenQuestionAnswers(blocks: SummaryBlock[]): HiddenAnswersAnalysis {
  const listItemAnswers: Record<string, string> = {};
  const hiddenListItemKeys = new Set<string>();
  const blockGroups: Record<string, FoldedQuestionGroup> = {};
  const groupedMemberIds = new Set<string>();
  const hiddenBlockIds = new Set<string>();

  if (!blocks.length) {
    return { listItemAnswers, hiddenListItemKeys, blockGroups, groupedMemberIds, hiddenBlockIds };
  }

  // 1. Encontra todas as seções de Gabarito / Respostas no final (ou entre blocos de questões)
  let prevBoundary = 0;
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    const headerLevel = getGabaritoHeaderLevel(blk);
    let inlineGabBody: string | null = null;
    if (headerLevel === null) {
      const candidateBody = extractInlineGabaritoSectionBlock(blk);
      if (candidateBody) {
        const parsedInline = parseGabaritoAnswers([], candidateBody);
        if (parsedInline.size >= 2) inlineGabBody = candidateBody;
      }
    }
    if (headerLevel === null && !inlineGabBody) continue;

    // Determina fim da seção de gabarito
    let gabEnd = i + 1;
    if (headerLevel !== null) {
      while (gabEnd < blocks.length) {
        const next = blocks[gabEnd];
        if (next.type === 'heading' && next.depth <= headerLevel) break;
        if (next.type === 'hr') break;
        if (isQuestionsSectionHeader(next)) break;
        if (getGabaritoHeaderLevel(next) !== null) break;
        gabEnd++;
      }
    }

    const sectionBlocks = headerLevel !== null ? blocks.slice(i + 1, gabEnd) : [];
    const answers = parseGabaritoAnswers(sectionBlocks, inlineGabBody || undefined);
    if (answers.size === 0) continue;

    // Determina onde começam as questões correspondentes a este gabarito
    let searchStart = prevBoundary;
    for (let k = i - 1; k >= prevBoundary; k--) {
      if (isQuestionsSectionHeader(blocks[k])) {
        searchStart = k + 1;
        break;
      }
    }
    if (searchStart === prevBoundary) {
      // Sem título explícito de "Questões": limita ao título de seção mais próximo acima
      for (let k = i - 1; k >= prevBoundary; k--) {
        const bk = blocks[k];
        if (bk.type === 'heading' && bk.depth <= 2) {
          searchStart = k + 1;
          break;
        }
      }
    }

    let matchedCount = 0;

    // Estratégia A: perguntas numeradas em blocos individuais (### Questão 1, **1.**, ou listas de 1 item intercaladas com alternativas)
    const blockStarts: { idx: number; num: number }[] = [];
    let runningOrderedListNum = 0;
    for (let k = searchStart; k < i; k++) {
      const b = blocks[k];
      if (hiddenBlockIds.has(b.id)) continue;
      const explicitNum = getBlockQuestionStartNumber(b);
      if (explicitNum !== null && answers.has(explicitNum)) {
        blockStarts.push({ idx: k, num: explicitNum });
        runningOrderedListNum = explicitNum;
        continue;
      }
      if (b.type === 'list') {
        const topOrdered = b.items.filter((it) => it.indent === 0 && it.ordered);
        if (topOrdered.length === 1) {
          const explicitItem = matchNumberedStart(topOrdered[0].text);
          const candidateNum = explicitItem ? explicitItem.num : runningOrderedListNum + 1;
          if (answers.has(candidateNum)) {
            blockStarts.push({ idx: k, num: candidateNum });
            runningOrderedListNum = candidateNum;
          }
        }
      }
    }

    // Estratégia B: uma lista com múltiplos itens numerados (1. Pergunta...\n2. Pergunta...)
    const multiItemLists: { idx: number; block: Extract<SummaryBlock, { type: 'list' }>; topCount: number }[] = [];
    for (let k = searchStart; k < i; k++) {
      const b = blocks[k];
      if (b.type === 'list') {
        const topItems = b.items.filter((it) => it.indent === 0);
        if (topItems.length >= 2) {
          multiItemLists.push({ idx: k, block: b, topCount: topItems.length });
        }
      }
    }

    const useBlockStarts =
      blockStarts.length >= 2 ||
      (blockStarts.length >= 1 && multiItemLists.length === 0);

    if (useBlockStarts) {
      for (let s = 0; s < blockStarts.length; s++) {
        const { idx: qIdx, num } = blockStarts[s];
        const answerMd = answers.get(num);
        if (!answerMd) continue;
        const limit = s + 1 < blockStarts.length ? blockStarts[s + 1].idx : i;
        const memberBlockIds: string[] = [];
        for (let m = qIdx + 1; m < limit; m++) {
          const mb = blocks[m];
          if (mb.type === 'hr') break;
          if (mb.type === 'heading' && getBlockQuestionStartNumber(mb) === null) break;
          memberBlockIds.push(mb.id);
          groupedMemberIds.add(mb.id);
        }
        blockGroups[blocks[qIdx].id] = {
          startBlockId: blocks[qIdx].id,
          memberBlockIds,
          number: num,
          answerMd,
        };
        matchedCount++;
      }
    } else if (multiItemLists.length > 0) {
      // Escolhe a lista mais próxima do gabarito (ou a que tem o mesmo número de itens do gabarito)
      const best =
        [...multiItemLists].reverse().find((l) => l.topCount === answers.size) ||
        multiItemLists[multiItemLists.length - 1];
      let counter = 0;
      for (const it of best.block.items) {
        if (it.indent !== 0) continue;
        const explicit = matchNumberedStart(it.text);
        const num = explicit ? explicit.num : ++counter;
        if (explicit) counter = explicit.num;
        const ans = answers.get(num);
        if (ans) {
          listItemAnswers[`${best.block.id}:${it.id}`] = ans;
          matchedCount++;
        }
      }
    }

    if (matchedCount > 0) {
      for (let h = i; h < gabEnd; h++) {
        hiddenBlockIds.add(blocks[h].id);
      }
      if (i > 0 && blocks[i - 1].type === 'hr') {
        hiddenBlockIds.add(blocks[i - 1].id);
      }
      prevBoundary = gabEnd;
      i = gabEnd - 1;
    }
  }

  // 2. Respostas inline logo abaixo de uma pergunta (ex.: parágrafo/citação "Gabarito: ..." ou subitem de lista "Gabarito: ...")
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    if (hiddenBlockIds.has(blk.id)) continue;

    // 2a. Subitem de lista começando com "Gabarito:" ou "Resposta:"
    if (blk.type === 'list') {
      let lastTopId: string | null = null;
      for (const it of blk.items) {
        if (it.indent === 0) {
          lastTopId = it.id;
        } else if (lastTopId) {
          const m = it.text.match(
            /^\s*(?:\*{1,2}|_{1,2})?(?:gabarito(?:\s+comentado)?|resposta(?:\s+comentada)?)(?:\*{1,2}|_{1,2})?\s*[:\-–—]\s*(?:\*{1,2}|_{1,2})?\s*([\s\S]+)$/i,
          );
          if (m) {
            const key = `${blk.id}:${lastTopId}`;
            listItemAnswers[key] = listItemAnswers[key] ? `${listItemAnswers[key]}\n${m[1].trim()}` : m[1].trim();
            hiddenListItemKeys.add(`${blk.id}:${it.id}`);
          }
        }
      }
      continue;
    }

    // 2b. Parágrafo ou citação "Gabarito: ..." logo após uma pergunta
    const inlineAns = extractInlineGabaritoSectionBlock(blk);
    if (inlineAns && i > 0) {
      // Não captura se for bloco de gabarito múltiplo já tratado ou sem pergunta antes
      let prevIdx = i - 1;
      while (prevIdx >= 0 && hiddenBlockIds.has(blocks[prevIdx].id)) prevIdx--;
      if (prevIdx < 0) continue;
      const prev = blocks[prevIdx];
      if (prev.type === 'hr' || prev.type === 'qa') continue;

      // Se o bloco anterior já pertence a um grupo, ou se há um cabeçalho de questão logo acima
      let startIdx = prevIdx;
      for (let back = prevIdx; back >= Math.max(0, prevIdx - 3); back--) {
        if (blockGroups[blocks[back].id] || groupedMemberIds.has(blocks[back].id)) {
          startIdx = -1;
          break;
        }
        if (getBlockQuestionStartNumber(blocks[back]) !== null) {
          startIdx = back;
          break;
        }
        if (blocks[back].type === 'heading' || blocks[back].type === 'hr') break;
      }

      if (startIdx >= 0) {
        const startBlk = blocks[startIdx];
        if (startBlk.type === 'list' && startIdx === prevIdx) {
          const topItems = startBlk.items.filter((it) => it.indent === 0);
          if (topItems.length === 1) {
            const key = `${startBlk.id}:${topItems[0].id}`;
            if (!listItemAnswers[key]) {
              listItemAnswers[key] = inlineAns;
              hiddenBlockIds.add(blk.id);
            }
          }
        } else if (!blockGroups[startBlk.id]) {
          const memberBlockIds: string[] = [];
          for (let m = startIdx + 1; m <= prevIdx; m++) {
            memberBlockIds.push(blocks[m].id);
            groupedMemberIds.add(blocks[m].id);
          }
          blockGroups[startBlk.id] = {
            startBlockId: startBlk.id,
            memberBlockIds,
            number: getBlockQuestionStartNumber(startBlk) ?? undefined,
            answerMd: inlineAns,
          };
          hiddenBlockIds.add(blk.id);
        }
      }
    }
  }

  return {
    listItemAnswers,
    hiddenListItemKeys,
    blockGroups,
    groupedMemberIds,
    hiddenBlockIds,
  };
}

/** Verifica se o texto da pergunta contém alternativas de múltipla escolha (ex.: a), b), c), d), e)). */
export function hasMultipleChoiceAlternatives(text: string): boolean {
  const lines = String(text || '').split(/\r?\n/);
  const letters = new Set<string>();
  for (const raw of lines) {
    const clean = raw
      .replace(/^\s*(?:[-*+]\s+)?(?:\*{1,2}|_{1,2})?/, '')
      .trim();
    const m = /^(?:\(([a-e])\)|([a-e])[).:-])\s+\S/i.exec(clean);
    if (m) letters.add((m[1] || m[2]).toLowerCase());
  }
  return letters.size >= 2;
}

/**
 * Classifica o gabarito de uma questão nos Resumos como 'wrong' (Errado/Incorreto/Falso)
 * ou 'correct' (Certo/Correto/Verdadeiro ou alternativa de múltipla escolha).
 */
export function detectGabaritoTone(answerMd: string, isMultipleChoice = false): 'correct' | 'wrong' {
  const raw = String(answerMd || '').trim();
  if (!raw) return 'correct';

  // Sinais explícitos por símbolo no início
  if (/^\s*(?:❌|✗|✘|🔴)/.test(raw)) return 'wrong';
  if (/^\s*(?:✅|✔|🟢)/.test(raw)) return 'correct';

  // Remove formatação markdown e prefixo opcional "Gabarito:" / "Resposta:"
  let plain = raw
    .replace(/[*_`~]/g, '')
    .replace(/^[\s>•\-–—]+/, '')
    .trim();
  plain = plain.replace(/^(?:gabarito(?:\s+comentado)?|resposta(?:\s+comentada)?)\s*[:\-–—]\s*/i, '').trim();

  const folded = plain
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  // Palavras explícitas de errado/falso/incorreto
  if (/^(?:errad[oa]|incorret[oa]|fals[oa]|nao\s+procede|(?:afirmativa|item|assertiva|proposicao|questao)\s+(?:errad[oa]|incorret[oa]|fals[oa]))\b/.test(folded)) {
    return 'wrong';
  }
  // Palavras explícitas de certo/correto/verdadeiro
  if (/^(?:cert[oa]|corret[oa]|verdadeir[oa]|(?:afirmativa|item|assertiva|proposicao|questao)\s+(?:cert[oa]|corret[oa]|verdadeir[oa]))\b/.test(folded)) {
    return 'correct';
  }

  // Abreviações de Verdadeiro/Falso (V / F) nunca são alternativas A-E
  if (/^(?:\(\s*f\s*\)|\[\s*f\s*\]|f(?:\s*[.):\-–—]|$))/.test(folded)) return 'wrong';
  if (/^(?:\(\s*v\s*\)|\[\s*v\s*\]|v(?:\s*[.):\-–—]|$))/.test(folded)) return 'correct';

  // Abreviação "E." / "(E)" / "E -" / "E:" / "E" em questões de Certo/Errado (não múltipla escolha)
  if (!isMultipleChoice && /^(?:\(\s*e\s*\)|\[\s*e\s*\]|e(?:\s*[.):\-–—]|$))/.test(folded)) {
    return 'wrong';
  }

  return 'correct';
}

export function buildTocFromBlocks(
  blocks: SummaryBlock[],
  hiddenBlockIds?: Set<string>,
): { toc: TocHeading[]; headingIds: Record<string, string> } {
  const toc: TocHeading[] = [];
  const headingIds: Record<string, string> = {};
  const usedIds = new Map<string, number>();

  const makeId = (text: string) => {
    const base =
      'sec-' +
      (text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'secao');
    const n = usedIds.get(base) ?? 0;
    usedIds.set(base, n + 1);
    return n === 0 ? base : `${base}-${n + 1}`;
  };

  for (const b of blocks) {
    if (b.type !== 'heading') continue;
    if (hiddenBlockIds?.has(b.id)) continue;
    const plain = b.text.replace(/[*_`~[\]()]/g, '').trim();
    const id = makeId(plain);
    headingIds[b.id] = id;
    if (b.depth <= 3 && plain) {
      toc.push({ id, level: b.depth, text: plain });
    }
  }
  return { toc, headingIds };
}

export function htmlToInlineMarkdown(root: HTMLElement): string {
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\u00A0/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') return '\n';
    const inner = [...el.childNodes].map(walk).join('');
    if (tag === 'STRONG' || tag === 'B') {
      if (!inner.trim()) return inner;
      const lead = inner.match(/^\s*/)?.[0] || '';
      const trail = inner.match(/\s*$/)?.[0] || '';
      return `${lead}**${inner.trim()}**${trail}`;
    }
    if (tag === 'EM' || tag === 'I') {
      if (!inner.trim()) return inner;
      const lead = inner.match(/^\s*/)?.[0] || '';
      const trail = inner.match(/\s*$/)?.[0] || '';
      return `${lead}*${inner.trim()}*${trail}`;
    }
    if (tag === 'CODE') {
      if (!inner) return '';
      return `\`${inner.replace(/`/g, '')}\``;
    }
    if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
      if (!inner.trim()) return inner;
      return `~~${inner.trim()}~~`;
    }
    if (tag === 'A') {
      const href = el.getAttribute('href') || '';
      return href && inner.trim() ? `[${inner.trim()}](${href})` : inner;
    }
    if (tag === 'DIV' || tag === 'P') {
      return `\n${inner}`;
    }
    return inner;
  };
  return [...root.childNodes]
    .map(walk)
    .join('')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '');
}

/* ==================== Summary Highlights Anchoring & Rendering ==================== */

function stripHtmlPlainText(html: string): string {
  if (!html) return '';
  if (typeof document === 'undefined') return html.replace(/<[^>]+>/g, '');
  const d = document.createElement('div');
  d.innerHTML = html;
  return d.textContent || '';
}

function commonSuffixLen(a: string, b: string): number {
  let i = a.length - 1;
  let j = b.length - 1;
  let n = 0;
  while (i >= 0 && j >= 0 && a[i] === b[j]) {
    n++;
    i--;
    j--;
  }
  return n;
}

function commonPrefixLen(a: string, b: string): number {
  let i = 0;
  const max = Math.min(a.length, b.length);
  while (i < max && a[i] === b[i]) i++;
  return i;
}

function findHighlightSpan(docText: string, hl: SummaryHighlight): { start: number; end: number } | null {
  const needle = hl.text;
  if (!needle) return null;

  // 1. Posição exata gravada
  if (
    typeof hl.startOffset === 'number' &&
    hl.startOffset >= 0 &&
    docText.slice(hl.startOffset, hl.startOffset + needle.length) === needle
  ) {
    return { start: hl.startOffset, end: hl.startOffset + needle.length };
  }

  // 2. Todas as ocorrências exatas, desempate por prefixo/sufixo e proximidade
  const hits: number[] = [];
  let pos = 0;
  while (pos <= docText.length - needle.length) {
    const idx = docText.indexOf(needle, pos);
    if (idx < 0) break;
    hits.push(idx);
    pos = idx + 1;
  }
  if (hits.length === 1) {
    return { start: hits[0], end: hits[0] + needle.length };
  }
  if (hits.length > 1) {
    let best = hits[0];
    let bestScore = -Infinity;
    for (const idx of hits) {
      const before = docText.slice(Math.max(0, idx - 40), idx);
      const after = docText.slice(idx + needle.length, Math.min(docText.length, idx + needle.length + 40));
      let score = 0;
      if (hl.prefix) score += commonSuffixLen(before, hl.prefix) * 3;
      if (hl.suffix) score += commonPrefixLen(after, hl.suffix) * 3;
      if (typeof hl.startOffset === 'number') {
        score -= Math.min(100, Math.abs(idx - hl.startOffset) / 20);
      }
      if (score > bestScore) {
        bestScore = score;
        best = idx;
      }
    }
    return { start: best, end: best + needle.length };
  }

  // 3. Fallback tolerante a espaços/quebras de linha (útil quando seleção cruza blocos)
  const normChars: string[] = [];
  const normToOrig: number[] = [];
  let inWs = false;
  for (let i = 0; i < docText.length; i++) {
    const ch = docText[i];
    if (/\s/.test(ch)) {
      if (!inWs) {
        normChars.push(' ');
        normToOrig.push(i);
        inWs = true;
      }
    } else {
      normChars.push(ch);
      normToOrig.push(i);
      inWs = false;
    }
  }
  const normDoc = normChars.join('');
  const normNeedle = needle.replace(/\s+/g, ' ').trim();
  if (!normNeedle) return null;
  const nIdx = normDoc.indexOf(normNeedle);
  if (nIdx >= 0) {
    const start = normToOrig[nIdx];
    const lastCharIdx = nIdx + normNeedle.length - 1;
    const end = (normToOrig[lastCharIdx] ?? start) + 1;
    return { start, end };
  }

  return null;
}

interface LocalSpan {
  start: number;
  end: number;
  id: string;
  color: string;
}

function wrapHtmlRanges(html: string, spans: LocalSpan[]): string {
  if (!spans.length || !html || typeof document === 'undefined') return html;
  const container = document.createElement('div');
  container.innerHTML = html;

  // Coleta text nodes em ordem de leitura
  const textNodes: { node: Text; start: number; end: number }[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    const t = cur as Text;
    const len = t.data.length;
    if (len > 0) {
      textNodes.push({ node: t, start: offset, end: offset + len });
      offset += len;
    }
  }
  if (!textNodes.length) return html;

  // Resolve sobreposições mantendo marcações mais recentes por cima sem aninhar <mark>
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const nonOverlapping: LocalSpan[] = [];
  for (const sp of sorted) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (!prev || sp.start >= prev.end) {
      nonOverlapping.push({ ...sp });
    } else if (sp.end > prev.end) {
      nonOverlapping.push({ ...sp, start: prev.end });
    }
  }

  // Aplica de trás para frente para não invalidar offsets dos text nodes
  for (let i = textNodes.length - 1; i >= 0; i--) {
    const tn = textNodes[i];
    const overlapping = nonOverlapping.filter((s) => s.start < tn.end && s.end > tn.start);
    if (!overlapping.length) continue;

    const raw = tn.node.data;
    const frag = document.createDocumentFragment();
    let cursor = 0;
    for (const sp of overlapping) {
      const s = Math.max(0, sp.start - tn.start);
      const e = Math.min(raw.length, sp.end - tn.start);
      if (s > cursor) {
        frag.appendChild(document.createTextNode(raw.slice(cursor, s)));
      }
      if (e > s) {
        const mark = document.createElement('mark');
        mark.className = 'sum-hl';
        mark.dataset.hlId = sp.id;
        mark.dataset.hlColor = sp.color;
        mark.style.setProperty('--hl', sp.color);
        mark.textContent = raw.slice(s, e);
        frag.appendChild(mark);
      }
      cursor = Math.max(cursor, e);
    }
    if (cursor < raw.length) {
      frag.appendChild(document.createTextNode(raw.slice(cursor)));
    }
    tn.node.parentNode?.replaceChild(frag, tn.node);
  }

  return container.innerHTML;
}

export interface HighlightSegmentInput {
  key: string;
  html: string;
}

/**
 * Aplica todas as marcações salvas sobre os segmentos HTML renderizados dos blocos do resumo,
 * inclusive marcações que atravessam tags inline (negrito/itálico) ou múltiplos blocos.
 */
export function applyHighlightsToSegments(
  segments: HighlightSegmentInput[],
  highlights: SummaryHighlight[],
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!highlights.length) {
    for (const s of segments) out[s.key] = s.html;
    return out;
  }

  const meta: { key: string; html: string; start: number; end: number }[] = [];
  const textParts: string[] = [];
  let cursor = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const plain = stripHtmlPlainText(seg.html);
    const start = cursor;
    const end = start + plain.length;
    meta.push({ key: seg.key, html: seg.html, start, end });
    textParts.push(plain);
    cursor = end + 1; // separador '\n'
  }
  const docText = textParts.join('\n');

  const spansByKey = new Map<string, LocalSpan[]>();
  for (const hl of highlights) {
    const span = findHighlightSpan(docText, hl);
    if (!span || span.end <= span.start) continue;
    for (const seg of meta) {
      if (span.end <= seg.start || span.start >= seg.end) continue;
      const localStart = Math.max(0, span.start - seg.start);
      const localEnd = Math.min(seg.end - seg.start, span.end - seg.start);
      if (localEnd <= localStart) continue;
      const list = spansByKey.get(seg.key) || [];
      list.push({ start: localStart, end: localEnd, id: hl.id, color: hl.color });
      spansByKey.set(seg.key, list);
    }
  }

  for (const seg of meta) {
    const spans = spansByKey.get(seg.key);
    out[seg.key] = spans?.length ? wrapHtmlRanges(seg.html, spans) : seg.html;
  }
  return out;
}

/**
 * Extrai uma SummaryHighlight ancorada a partir de uma seleção (Range) dentro do container de blocos (.sum-blocks).
 */
export function extractSelectionHighlight(
  container: HTMLElement,
  range: Range,
  color: string,
): SummaryHighlight | null {
  const segEls = [...container.querySelectorAll<HTMLElement>('[data-hl-seg]')];
  if (!segEls.length) return null;

  let docText = '';
  let selStart = -1;
  let selEnd = -1;
  let firstMatchedEl: HTMLElement | null = null;

  const getOffsetInEl = (el: HTMLElement, targetNode: Node, targetOffset: number): number | null => {
    if (!el.contains(targetNode)) return null;
    try {
      const r = document.createRange();
      r.selectNodeContents(el);
      r.setEnd(targetNode, targetOffset);
      return r.toString().length;
    } catch {
      return null;
    }
  };

  for (let i = 0; i < segEls.length; i++) {
    const el = segEls[i];
    const segStart = docText.length;
    const segText = el.textContent || '';
    const segEnd = segStart + segText.length;

    if (selStart === -1) {
      const sOff = getOffsetInEl(el, range.startContainer, range.startOffset);
      if (sOff !== null) {
        selStart = segStart + sOff;
        firstMatchedEl = el;
      } else {
        try {
          if (range.intersectsNode(el)) {
            selStart = segStart;
            firstMatchedEl = el;
          }
        } catch {}
      }
    }

    if (selStart !== -1) {
      const eOff = getOffsetInEl(el, range.endContainer, range.endOffset);
      if (eOff !== null) {
        selEnd = segStart + eOff;
      } else {
        try {
          if (range.intersectsNode(el)) {
            selEnd = segEnd;
          }
        } catch {}
      }
    }

    docText += segText + (i < segEls.length - 1 ? '\n' : '');
  }

  if (selStart < 0 || selEnd <= selStart) {
    const fallback = range.toString().trim();
    if (!fallback) return null;
    const idx = docText.indexOf(fallback);
    if (idx < 0) {
      return { id: uid(), text: fallback, color, createdAt: Date.now() };
    }
    selStart = idx;
    selEnd = idx + fallback.length;
  }

  // Ajusta espaços nas bordas
  let raw = docText.slice(selStart, selEnd);
  const leadTrim = raw.length - raw.trimStart().length;
  const trailTrim = raw.length - raw.trimEnd().length;
  selStart += leadTrim;
  selEnd -= trailTrim;
  raw = docText.slice(selStart, selEnd);
  if (!raw.trim()) return null;

  const prefix = docText.slice(Math.max(0, selStart - 36), selStart);
  const suffix = docText.slice(selEnd, Math.min(docText.length, selEnd + 36));

  // Encontra o título (h1/h2/h3) mais próximo acima da seleção
  let headingId: string | undefined;
  let headingText: string | undefined;
  const headings = [...container.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id]')];
  const refNode = firstMatchedEl || (range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement);
  if (refNode && headings.length) {
    for (const h of headings) {
      if (h === refNode || h.contains(refNode) || (h.compareDocumentPosition(refNode) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        headingId = h.id;
        headingText = (h.textContent || '').trim();
      }
    }
  }

  return {
    id: uid(),
    text: raw,
    color,
    prefix: prefix || undefined,
    suffix: suffix || undefined,
    startOffset: selStart,
    headingId,
    headingText,
    createdAt: Date.now(),
  };
}

