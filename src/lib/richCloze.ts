// =============================================================================
// Helpers para criação de omissões Cloze ({{c1::...}}) preservando formatação
// inline (negrito, itálico, sublinhado, tachado, código, sub/sobrescrito etc.)
// dentro da lacuna sem estilizar os delimitadores {{c1:: e }}.
// =============================================================================

const INLINE_FORMAT_TAGS = new Set([
  'B',
  'STRONG',
  'I',
  'EM',
  'U',
  'S',
  'DEL',
  'STRIKE',
  'SUB',
  'SUP',
  'CODE',
  'MARK',
  'FONT',
]);

const BLOCK_BOUNDARY_TAGS = new Set([
  'DIV',
  'P',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TD',
  'TH',
  'HR',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'PRE',
]);

const CLOZE_MARKER_STYLE = 'font-weight:normal;font-style:normal;text-decoration:none';

export interface ClozeWrapPlan {
  /** Se presente, substituir o nó inteiro (split de ancestrais inline); senão, substituir a seleção atual. */
  targetNode: HTMLElement | null;
  /** HTML pronto para `document.execCommand('insertHTML', false, html)`. */
  html: string;
}

export interface InlineTagShell {
  tag: string;
  attrs?: string;
}

function isProtectedSpan(el: Element): boolean {
  const cls = el.getAttribute('class') || '';
  return /\b(katex|fc-cloze|fc-math)\b/.test(cls);
}

function isMeaningfulSpan(el: Element): boolean {
  if (isProtectedSpan(el)) return false;
  const style = (el.getAttribute('style') || '').trim();
  const cls = (el.getAttribute('class') || '').trim();
  return Boolean(style || cls);
}

function isInlineFormatElement(node: Node | null): node is HTMLElement {
  if (!node || node.nodeType !== 1) return false;
  const el = node as HTMLElement;
  if (INLINE_FORMAT_TAGS.has(el.tagName)) return true;
  if (el.tagName === 'SPAN' && isMeaningfulSpan(el)) return true;
  return false;
}

function isTransparentInlineSpan(node: Node | null): node is HTMLElement {
  if (!node || node.nodeType !== 1) return false;
  const el = node as HTMLElement;
  return el.tagName === 'SPAN' && !isProtectedSpan(el) && !isMeaningfulSpan(el);
}

function isWalkableInline(node: Node | null): node is HTMLElement {
  return isInlineFormatElement(node) || isTransparentInlineSpan(node);
}

function hasVisibleNodeContent(node: Node): boolean {
  if (node.nodeType === 3) {
    return (node.textContent || '').replace(/[\u200B\uFEFF]/g, '').length > 0;
  }
  if (node.nodeType === 1) {
    const el = node as HTMLElement;
    if (el.tagName === 'IMG' || el.tagName === 'BR' || el.tagName === 'HR' || el.tagName === 'TABLE') {
      return true;
    }
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (hasVisibleNodeContent(c)) return true;
    }
  }
  return false;
}

function pruneEmptyInlineElements(container: HTMLElement): void {
  const children = Array.from(container.children);
  for (const child of children) {
    pruneEmptyInlineElements(child as HTMLElement);
    if (isWalkableInline(child) && !hasVisibleNodeContent(child)) {
      child.remove();
    }
  }
}

function wrapHtmlInElementShell(el: HTMLElement, innerHtml: string): string {
  const shell = el.cloneNode(false) as HTMLElement;
  shell.innerHTML = innerHtml;
  return shell.outerHTML;
}

/**
 * Envolve um trecho HTML com uma pilha de tags inline (da mais interna para a mais externa)
 * e monta o marcador Cloze `{{cN::...}}` preservando espaços externos fora da lacuna.
 * Função pura (também usada em testes unitários sem DOM).
 */
export function buildFormattedClozeHtml(
  rawSelectedHtml: string,
  clozeIndex: number,
  ancestorStackInnerToOuter: InlineTagShell[] = [],
  options?: { useResetMarkers?: boolean; placeholder?: string },
): string {
  const leadMatch = /^(\s|&nbsp;)+/.exec(rawSelectedHtml);
  const trailMatch = /(\s|&nbsp;)+$/.exec(rawSelectedHtml);
  const lead = leadMatch ? leadMatch[0] : '';
  const trail = trailMatch && (!leadMatch || trailMatch.index >= lead.length) ? trailMatch[0] : '';
  const core = rawSelectedHtml.slice(lead.length, rawSelectedHtml.length - trail.length);
  const innerBase = core || options?.placeholder || 'trecho';

  let formattedInner = innerBase;
  for (let i = 0; i < ancestorStackInnerToOuter.length; i++) {
    const item = ancestorStackInnerToOuter[i];
    const tag = item.tag.toLowerCase();
    const attrs = item.attrs ? ` ${item.attrs.trim()}` : '';
    formattedInner = `<${tag}${attrs}>${formattedInner}</${tag}>`;
  }

  const openMark = options?.useResetMarkers
    ? `<span data-cloze-marker="open" style="${CLOZE_MARKER_STYLE}">{{c${clozeIndex}::</span>`
    : `{{c${clozeIndex}::`;
  const closeMark = options?.useResetMarkers
    ? `<span data-cloze-marker="close" style="${CLOZE_MARKER_STYLE}">}}</span>`
    : `}}`;

  return `${lead}${openMark}${formattedInner}${closeMark}${trail}`;
}

function serializeFragmentTrimmingEmpty(frag: DocumentFragment): string {
  const div = document.createElement('div');
  div.appendChild(frag);
  pruneEmptyInlineElements(div);
  return div.innerHTML;
}

function extractInlineShell(el: HTMLElement): InlineTagShell {
  const attrs: string[] = [];
  for (const attr of Array.from(el.attributes)) {
    const escaped = attr.value.replace(/"/g, '&quot;');
    attrs.push(`${attr.name}="${escaped}"`);
  }
  return {
    tag: el.tagName.toLowerCase(),
    attrs: attrs.length ? attrs.join(' ') : undefined,
  };
}

/**
 * Calcula a substituição segura para envolver `range` em `{{cN::...}}` dentro de `root`:
 * - Se a seleção estiver dentro de tags inline de formatação (ex.: `<b>`, `<i>`, `<u>`),
 *   divide a cadeia inline nos limites da seleção, mantém a formatação DENTRO do Cloze
 *   (`{{c1::<b>palavra</b>}}`) e preserva o texto antes/depois com a formatação intacta.
 * - Mantém os delimitadores `{{cN::` e `}}` sem formatação herdada.
 */
export function buildClozeWrapPlan(
  root: HTMLElement,
  range: Range,
  clozeIndex: number,
): ClozeWrapPlan {
  // Coleta ancestrais inline entre commonAncestorContainer e root (parando em blocos)
  const formatAncestors: HTMLElement[] = [];
  let topInline: HTMLElement | null = null;

  let cur: Node | null =
    range.commonAncestorContainer.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentNode;

  while (cur && cur !== root) {
    if (cur.nodeType === 1) {
      const el = cur as HTMLElement;
      if (BLOCK_BOUNDARY_TAGS.has(el.tagName) || !isWalkableInline(el)) {
        break;
      }
      topInline = el;
      if (isInlineFormatElement(el)) {
        formatAncestors.push(el);
      }
    }
    cur = cur.parentNode;
  }

  const selDiv = document.createElement('div');
  selDiv.appendChild(range.cloneContents());
  pruneEmptyInlineElements(selDiv);
  const rawSelected = selDiv.innerHTML;

  const shells = formatAncestors.map(extractInlineShell);
  const clozeHtml = buildFormattedClozeHtml(rawSelected, clozeIndex, shells, {
    useResetMarkers: true,
    placeholder: 'trecho',
  });

  if (!topInline || formatAncestors.length === 0) {
    return { targetNode: null, html: clozeHtml };
  }

  // Divide topInline em: [antes da seleção] + [cloze formatado] + [depois da seleção]
  const beforeRange = document.createRange();
  beforeRange.setStart(topInline, 0);
  beforeRange.setEnd(range.startContainer, range.startOffset);
  const beforeInner = serializeFragmentTrimmingEmpty(beforeRange.cloneContents());
  const beforeHtml = beforeInner ? wrapHtmlInElementShell(topInline, beforeInner) : '';

  const afterRange = document.createRange();
  afterRange.setStart(range.endContainer, range.endOffset);
  afterRange.setEnd(topInline, topInline.childNodes.length);
  const afterInner = serializeFragmentTrimmingEmpty(afterRange.cloneContents());
  const afterHtml = afterInner ? wrapHtmlInElementShell(topInline, afterInner) : '';

  return {
    targetNode: topInline,
    html: `${beforeHtml}${clozeHtml}${afterHtml}`,
  };
}

/**
 * Remove os spans temporários `[data-cloze-marker]` usados para impedir que o Chromium
 * aplique negrito/itálico/sublinhado nos delimitadores `{{cN::` e `}}`, deixando texto puro
 * e posicionando o cursor logo após `}}`.
 */
export function finalizeClozeMarkers(root: HTMLElement): void {
  const markers = Array.from(root.querySelectorAll<HTMLElement>('span[data-cloze-marker]'));
  let lastCloseNode: Text | null = null;

  for (const marker of markers) {
    const kind = marker.getAttribute('data-cloze-marker');
    const txt = document.createTextNode(marker.textContent || '');

    // Se o Chromium ainda envolveu o marcador sozinho dentro de um <b>/<i>/<u> vazio, remove o wrapper
    let target: HTMLElement = marker;
    while (
      target.parentElement &&
      target.parentElement !== root &&
      isWalkableInline(target.parentElement) &&
      target.parentElement.childNodes.length === 1
    ) {
      target = target.parentElement;
    }

    target.parentNode?.replaceChild(txt, target);
    if (kind === 'close') {
      lastCloseNode = txt;
    }
  }

  if (lastCloseNode) {
    try {
      const sel = window.getSelection();
      if (sel) {
        const r = document.createRange();
        r.setStart(lastCloseNode, lastCloseNode.length);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    } catch {}
  }
}
