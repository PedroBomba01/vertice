import { Marked, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import type { Subject, Summary, SummarySource, SummaryStatus, Topic } from './types';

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

export function formatLawDate(iso?: string): string | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function normalizeLawDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().replace(/^["']|["']$/g, '');
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (br) return `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
  return undefined;
}

export interface ParsedFrontmatter {
  hasFrontmatter: boolean;
  title?: string;
  subjectName?: string;
  topicNames: string[];
  source?: SummarySource;
  sourceLabel?: string;
  updatedLawAt?: string;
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
  const updatedRaw = fields.atualizado_em ?? fields.atualizado ?? fields.updated_law_at ?? fields.atualizado_ate;

  const parsedSource = sourceRaw ? parseSourceFromHeader(sourceRaw) : undefined;

  return {
    hasFrontmatter: true,
    title: titleRaw ? unquote(titleRaw) : undefined,
    subjectName: subjectRaw ? unquote(subjectRaw) : undefined,
    topicNames: topicsArr,
    source: parsedSource?.source,
    sourceLabel: parsedSource?.sourceLabel,
    updatedLawAt: normalizeLawDate(updatedRaw),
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

function resolveAssetUrl(href: string, assets: Record<string, string>): string | null {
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
  if (summary.updatedLawAt) lines.push(`atualizado_em: ${summary.updatedLawAt}`);
  lines.push('---', '');
  return lines.join('\n') + summary.content;
}
