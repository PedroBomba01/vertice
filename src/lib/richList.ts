// =============================================================================
// Helpers de integridade para listas e blocos no editor rich-text de flashcards.
// Evita o bug do Chromium em `execCommand('insertUnorderedList' | 'insertOrderedList')`
// que herda tags inline (ex.: <u>, <b>, <i>) de linhas anteriores e envolve toda a
// lista ou o <li> inteiro com sublinhado/negrito/itálico indesejado.
// =============================================================================

export type CanonicalInlineTag = 'U' | 'B' | 'I' | 'S' | 'CODE';

export interface LineInlineContext {
  tagsAnywhere: Set<CanonicalInlineTag>;
  tagsCoveringWholeLine: Set<CanonicalInlineTag>;
}

const INLINE_FORMAT_TAGS = new Set(['U', 'B', 'STRONG', 'I', 'EM', 'S', 'DEL', 'STRIKE', 'CODE', 'SPAN', 'FONT']);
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
]);

export function canonicalInlineTag(tagName: string): CanonicalInlineTag | null {
  const t = tagName.toUpperCase();
  if (t === 'U') return 'U';
  if (t === 'B' || t === 'STRONG') return 'B';
  if (t === 'I' || t === 'EM') return 'I';
  if (t === 'S' || t === 'DEL' || t === 'STRIKE') return 'S';
  if (t === 'CODE') return 'CODE';
  return null;
}

function isProtectedInlineSpan(el: Element): boolean {
  const cls = el.getAttribute('class') || '';
  return /\b(katex|fc-cloze|fc-math)\b/.test(cls);
}

function isInlineFormatElement(node: Node | null): node is HTMLElement {
  if (!node || node.nodeType !== 1) return false;
  const el = node as HTMLElement;
  if (!INLINE_FORMAT_TAGS.has(el.tagName)) return false;
  if (el.tagName === 'SPAN' && isProtectedInlineSpan(el)) return false;
  return true;
}

function nodeContainsRange(node: Node, range: Range | null): boolean {
  if (!range) return false;
  try {
    return (
      node.contains(range.startContainer) ||
      node.contains(range.endContainer) ||
      range.intersectsNode(node)
    );
  } catch {
    return false;
  }
}

function hasVisibleContent(node: Node): boolean {
  if (node.nodeType === 3) {
    return (node.textContent || '').replace(/[\u200B\uFEFF]/g, '').length > 0;
  }
  if (node.nodeType === 1) {
    const el = node as HTMLElement;
    if (el.tagName === 'IMG' || el.tagName === 'TABLE' || el.tagName === 'HR') return true;
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (hasVisibleContent(c)) return true;
    }
  }
  return false;
}

function hasOnlyBrOrEmpty(el: HTMLElement): boolean {
  if (el.querySelector('img, table, hr')) return false;
  const txt = (el.textContent || '').replace(/[\u200B\uFEFF]/g, '');
  return txt.length === 0;
}

function unwrapElement(el: HTMLElement): void {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el);
  }
  parent.removeChild(el);
}

/**
 * Remove wrappers inline vazios (como `<div><u><br></u></div>` gerados pelo Chromium ao
 * dar Enter após um trecho sublinhado) e puxa `<br>` finais para fora de tags inline
 * (`<u>texto<br></u>` → `<u>texto</u><br>`) antes de executar comandos de lista.
 */
export function cleanDanglingInlineBreaks(root: HTMLElement, range: Range | null): void {
  const candidates = Array.from(root.querySelectorAll<HTMLElement>('u, b, strong, i, em, s, del, strike, code, span, font')).reverse();
  for (const el of candidates) {
    if (!root.contains(el)) continue;
    if (el.tagName === 'SPAN' && isProtectedInlineSpan(el)) continue;
    if (nodeContainsRange(el, range)) continue;

    if (hasOnlyBrOrEmpty(el)) {
      unwrapElement(el);
      continue;
    }

    // Move <br> finais para imediatamente depois da tag inline para que não fiquem "abertos" antes da próxima linha
    while (el.lastChild && el.lastChild.nodeType === 1 && (el.lastChild as HTMLElement).tagName === 'BR') {
      const br = el.lastChild;
      if (el.parentNode) {
        el.parentNode.insertBefore(br, el.nextSibling);
      } else {
        break;
      }
    }
  }
}

function collectTagsInsideNode(node: Node, out: Set<CanonicalInlineTag>): void {
  if (node.nodeType !== 1) return;
  const el = node as HTMLElement;
  const canon = canonicalInlineTag(el.tagName);
  if (canon) out.add(canon);
  for (let c = el.firstChild; c; c = c.nextSibling) {
    collectTagsInsideNode(c, out);
  }
}

function nodeIsFullyCoveredByTag(node: Node, tag: CanonicalInlineTag): boolean {
  if (node.nodeType === 8) return true; // comment
  if (node.nodeType === 3) {
    const txt = (node.textContent || '').replace(/[\u200B\uFEFF\s]/g, '');
    return txt.length === 0;
  }
  if (node.nodeType !== 1) return true;
  const el = node as HTMLElement;
  if (el.tagName === 'BR') return true;
  if (canonicalInlineTag(el.tagName) === tag) return true;
  if (!hasVisibleContent(el)) return true;
  // Verifica se todos os filhos visíveis estão cobertos pela tag
  let hasChild = false;
  for (let c = el.firstChild; c; c = c.nextSibling) {
    if (hasVisibleContent(c)) {
      hasChild = true;
      if (!nodeIsFullyCoveredByTag(c, tag)) return false;
    }
  }
  return hasChild;
}

function getLineSliceNodes(root: HTMLElement, range: Range): { container: HTMLElement; nodes: Node[] } {
  const common = range.commonAncestorContainer;
  let container: HTMLElement = common.nodeType === 1 ? (common as HTMLElement) : (common.parentElement || root);

  // Sobe até um bloco (div, p, li, blockquote, td, th) ou até o próprio root
  while (container !== root && !BLOCK_BOUNDARY_TAGS.has(container.tagName)) {
    container = container.parentElement || root;
  }
  if (!root.contains(container)) container = root;

  const children = Array.from(container.childNodes);
  if (children.length === 0) return { container, nodes: [] };

  const directChildFor = (node: Node, offset: number): number => {
    if (node === container) {
      return Math.max(0, Math.min(children.length - 1, offset > 0 && offset === children.length ? offset - 1 : offset));
    }
    let cur: Node | null = node;
    while (cur && cur.parentNode !== container) {
      cur = cur.parentNode;
    }
    const idx = cur ? children.indexOf(cur as ChildNode) : -1;
    return idx >= 0 ? idx : 0;
  };

  let startIdx = directChildFor(range.startContainer, range.startOffset);
  let endIdx = directChildFor(range.endContainer, range.endOffset);
  if (startIdx > endIdx) [startIdx, endIdx] = [endIdx, startIdx];

  const isBoundary = (n: Node) =>
    n.nodeType === 1 && ((n as HTMLElement).tagName === 'BR' || BLOCK_BOUNDARY_TAGS.has((n as HTMLElement).tagName));

  // Se o cursor caiu exatamente em um <br>, tenta recuar para a linha adjacente se possível
  if (startIdx === endIdx && isBoundary(children[startIdx]) && startIdx + 1 < children.length && !isBoundary(children[startIdx + 1])) {
    startIdx += 1;
    endIdx = startIdx;
  }

  let left = startIdx;
  while (left > 0 && !isBoundary(children[left - 1])) {
    left -= 1;
  }
  let right = endIdx;
  while (right + 1 < children.length && !isBoundary(children[right + 1])) {
    right += 1;
  }

  return { container, nodes: children.slice(left, right + 1) };
}

/**
 * Captura quais formatações inline (`U`, `B`, `I`, `S`, `CODE`) existem na(s) linha(s)
 * selecionada(s) ANTES do `execCommand`, distinguindo formatação parcial de linha inteira.
 */
export function captureLineInlineContext(root: HTMLElement, range: Range | null): LineInlineContext {
  const tagsAnywhere = new Set<CanonicalInlineTag>();
  const tagsCoveringWholeLine = new Set<CanonicalInlineTag>();
  if (!range || !root.contains(range.commonAncestorContainer)) {
    return { tagsAnywhere, tagsCoveringWholeLine };
  }

  const { container, nodes } = getLineSliceNodes(root, range);

  // Ancestrais inline entre container e root (caso o bloco inteiro esteja dentro de uma tag inline)
  const ancestorTags = new Set<CanonicalInlineTag>();
  let cur: HTMLElement | null = container;
  while (cur && cur !== root) {
    const canon = canonicalInlineTag(cur.tagName);
    if (canon) {
      ancestorTags.add(canon);
      tagsAnywhere.add(canon);
      tagsCoveringWholeLine.add(canon);
    }
    cur = cur.parentElement;
  }

  const visibleNodes = nodes.filter((n) => hasVisibleContent(n));
  for (const n of nodes) {
    collectTagsInsideNode(n, tagsAnywhere);
  }

  if (visibleNodes.length > 0) {
    const allCanon: CanonicalInlineTag[] = ['U', 'B', 'I', 'S', 'CODE'];
    for (const tag of allCanon) {
      if (ancestorTags.has(tag)) continue;
      if (tagsAnywhere.has(tag) && visibleNodes.every((n) => nodeIsFullyCoveredByTag(n, tag))) {
        tagsCoveringWholeLine.add(tag);
      }
    }
  }

  return { tagsAnywhere, tagsCoveringWholeLine };
}

function splitInlineParentAroundBlock(
  inlineEl: HTMLElement,
  blockEl: HTMLElement,
  preserveTagInListItems: boolean,
): void {
  const parent = inlineEl.parentNode;
  if (!parent) return;

  const beforeNodes: Node[] = [];
  const afterNodes: Node[] = [];
  let seenBlock = false;
  for (const child of Array.from(inlineEl.childNodes)) {
    if (child === blockEl) {
      seenBlock = true;
    } else if (!seenBlock) {
      beforeNodes.push(child);
    } else {
      afterNodes.push(child);
    }
  }

  if (beforeNodes.some((n) => hasVisibleContent(n) || (n.nodeType === 1 && (n as HTMLElement).tagName === 'BR'))) {
    const leftClone = document.createElement(inlineEl.tagName.toLowerCase());
    for (const n of beforeNodes) leftClone.appendChild(n);
    parent.insertBefore(leftClone, inlineEl);
  } else {
    for (const n of beforeNodes) {
      if (n.nodeType === 8) parent.insertBefore(n, inlineEl);
    }
  }

  if (preserveTagInListItems && (blockEl.tagName === 'UL' || blockEl.tagName === 'OL')) {
    const tagLower = inlineEl.tagName.toLowerCase();
    for (const li of Array.from(blockEl.querySelectorAll<HTMLElement>(':scope > li'))) {
      const wrapper = document.createElement(tagLower);
      while (li.firstChild) wrapper.appendChild(li.firstChild);
      li.appendChild(wrapper);
    }
  }

  parent.insertBefore(blockEl, inlineEl);

  if (afterNodes.some((n) => hasVisibleContent(n) || (n.nodeType === 1 && (n as HTMLElement).tagName === 'BR'))) {
    const rightClone = document.createElement(inlineEl.tagName.toLowerCase());
    for (const n of afterNodes) rightClone.appendChild(n);
    parent.insertBefore(rightClone, inlineEl);
  } else {
    for (const n of afterNodes) {
      if (n.nodeType === 8) parent.insertBefore(n, inlineEl);
    }
  }

  parent.removeChild(inlineEl);
}

function matchesCanonicalTag(el: Element, tag: CanonicalInlineTag): boolean {
  return canonicalInlineTag(el.tagName) === tag;
}

function findMeaningfulChildren(parent: HTMLElement): Node[] {
  const out: Node[] = [];
  for (let c = parent.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 8) continue; // bookmark comments
    if (c.nodeType === 3 && (c.textContent || '').replace(/[\u200B\uFEFF\s]/g, '').length === 0) continue;
    if (c.nodeType === 1 && (c as HTMLElement).tagName === 'BR') continue;
    out.push(c);
  }
  return out;
}

/**
 * Repara o DOM imediatamente após `execCommand('insertUnorderedList' | 'insertOrderedList' | ...)`
 * mantendo a seleção/cursor no ponto exato:
 * 1. Retira `<ul>`/`<ol>`/`<li>`/`<blockquote>` de dentro de wrappers inline (`<u>`, `<b>`, `<i>`...)
 * 2. Remove atributos `style` indevidos e `<font>` / `<span>` sem classe criados pelo Chromium
 * 3. Desfaz tags inline (ex.: `<u>`) que o Chromium injetou erroneamente no `<li>` sem existirem na linha original
 */
export function repairListDomAfterCommand(root: HTMLElement, before: LineInlineContext): void {
  const sel = window.getSelection();
  let startMark: Comment | null = null;
  let endMark: Comment | null = null;

  if (sel && sel.rangeCount > 0 && root.contains(sel.anchorNode)) {
    try {
      const r = sel.getRangeAt(0);
      const isCollapsed = r.collapsed;
      if (!isCollapsed) {
        const endRange = r.cloneRange();
        endRange.collapse(false);
        endMark = document.createComment('fc-sel-e');
        endRange.insertNode(endMark);
      }
      const startRange = r.cloneRange();
      startRange.collapse(true);
      startMark = document.createComment('fc-sel-s');
      startRange.insertNode(startMark);
    } catch {
      startMark?.remove();
      endMark?.remove();
      startMark = null;
      endMark = null;
    }
  }

  // 1) Hoist de <ul>/<ol>/<li>/<blockquote> presos dentro de tags inline (ex.: <u><ul>...</ul></u>)
  for (let pass = 0; pass < 16; pass++) {
    let fixed = false;
    const blocks = Array.from(root.querySelectorAll<HTMLElement>('ul, ol, li, blockquote'));
    for (const blk of blocks) {
      if (!root.contains(blk)) continue;
      const parent = blk.parentElement;
      if (!parent || parent === root || !isInlineFormatElement(parent)) continue;
      const canon = canonicalInlineTag(parent.tagName);
      const preserve = Boolean(canon && before.tagsCoveringWholeLine.has(canon));
      splitInlineParentAroundBlock(parent, blk, preserve);
      fixed = true;
      break;
    }
    if (!fixed) break;
  }

  // 2) Limpa estilos inline indevidos e <font> / <span> vazios criados pelo Chromium (exceto <img> e KaTeX)
  const allEls = Array.from(root.querySelectorAll<HTMLElement>('*')).reverse();
  for (const el of allEls) {
    if (!root.contains(el)) continue;
    if (el.tagName === 'IMG' || el.closest('.katex')) continue;
    if (el.hasAttribute('style')) {
      el.removeAttribute('style');
    }
    if (el.tagName === 'FONT' || (el.tagName === 'SPAN' && !el.getAttribute('class'))) {
      unwrapElement(el);
    }
  }

  // 3) Limpa formatação inline espúria injetada dentro dos <li> ou <blockquote> afetados
  const affectedBlocks = new Set<HTMLElement>();
  const collectBlock = (node: Node | null) => {
    const parentEl = node?.nodeType === 1 ? (node as HTMLElement) : node?.parentElement;
    const blk = parentEl?.closest('li') || parentEl?.closest('blockquote');
    if (blk && root.contains(blk)) affectedBlocks.add(blk);
  };
  collectBlock(startMark);
  collectBlock(endMark);

  if (startMark && endMark && startMark !== endMark) {
    const allBlocks = Array.from(root.querySelectorAll<HTMLElement>('li, blockquote'));
    for (const blk of allBlocks) {
      if (affectedBlocks.has(blk)) continue;
      try {
        const cmpStart = startMark.compareDocumentPosition(blk);
        const cmpEnd = blk.compareDocumentPosition(endMark);
        if ((cmpStart & Node.DOCUMENT_POSITION_FOLLOWING) && (cmpEnd & Node.DOCUMENT_POSITION_FOLLOWING)) {
          affectedBlocks.add(blk);
        }
      } catch {
        // noop
      }
    }
  }

  const allCanon: CanonicalInlineTag[] = ['U', 'B', 'I', 'S', 'CODE'];
  for (const li of affectedBlocks) {
    // 3a) Se a linha original NÃO tinha nenhuma ocorrência da tag T (ex.: <u>), remove qualquer <T> injetada
    for (const tag of allCanon) {
      if (before.tagsAnywhere.has(tag)) continue;
      const badEls = Array.from(li.querySelectorAll<HTMLElement>('u, b, strong, i, em, s, del, strike, code'))
        .filter((el) => matchesCanonicalTag(el, tag))
        .reverse();
      for (const el of badEls) {
        if (li.contains(el)) unwrapElement(el);
      }
    }

    // 3b) Se a linha original tinha T apenas em parte da frase (não na linha inteira),
    // mas o Chromium envolveu o <li> inteiro em um <T> externo redundante com outro <T> dentro, desfaz o externo
    for (const tag of allCanon) {
      if (!before.tagsAnywhere.has(tag) || before.tagsCoveringWholeLine.has(tag)) continue;
      const meaningful = findMeaningfulChildren(li);
      if (meaningful.length === 1 && meaningful[0].nodeType === 1) {
        const sole = meaningful[0] as HTMLElement;
        if (matchesCanonicalTag(sole, tag)) {
          const hasNestedSame = Array.from(sole.querySelectorAll('u, b, strong, i, em, s, del, strike, code')).some(
            (n) => matchesCanonicalTag(n, tag),
          );
          if (hasNestedSame) {
            unwrapElement(sole);
          }
        }
      }
    }
  }

  // 4) Restaura seleção/cursor com precisão a partir dos bookmarks
  if (sel && startMark && root.contains(startMark)) {
    try {
      const nextRange = document.createRange();
      nextRange.setStartBefore(startMark);
      if (endMark && root.contains(endMark)) {
        nextRange.setEndBefore(endMark);
      } else {
        nextRange.collapse(true);
      }
      startMark.remove();
      endMark?.remove();
      sel.removeAllRanges();
      sel.addRange(nextRange);
    } catch {
      startMark.remove();
      endMark?.remove();
    }
  } else {
    startMark?.remove();
    endMark?.remove();
  }
}

/**
 * Sanitização estrutural em nível de string (executada ANTES do DOMPurify/HTML5 parser):
 * impede que listas inválidas dentro de tags inline (`<u><ul><li>...</li></ul></u>`)
 * sejam convertidas pelo Adoption Agency Algorithm do HTML5 em `<ul><li><u>...</u></li></ul>`.
 *
 * Ex.: `<u>texto<ul><li>item</li></ul></u>` → `<u>texto</u><ul><li>item</li></ul>`
 * Preserva intacto `<ul><li><u>item sublinhado</u></li></ul>` (onde `<u>` está dentro do `<li>`).
 */
export function unwrapInlineWrappersAroundLists(html: string): string {
  if (!html || !/<(?:ul|ol)\b/i.test(html) || !/<(?:u|b|strong|i|em|s|del|strike|code)\b/i.test(html)) {
    return html;
  }

  const inlineOpenRe = /^<(u|b|strong|i|em|s|del|strike|code)(?:\s[^>]*)?>$/i;
  const inlineCloseRe = /^<\/(u|b|strong|i|em|s|del|strike|code)\s*>$/i;
  const listOpenRe = /^<(ul|ol)(?:\s[^>]*)?>$/i;
  const listCloseRe = /^<\/(ul|ol)\s*>$/i;
  const tokenRe = /<\/?[a-z][a-z0-9]*(?:\s[^>]*)?>|[^<]+/gi;

  const tokens = html.match(tokenRe);
  if (!tokens) return html;

  const out: string[] = [];
  const openInlineStack: { tag: string; openToken: string }[] = [];
  const suspendedStack: { tag: string; openToken: string }[][] = [];
  let listDepth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok[0] === '<') {
      if (listOpenRe.test(tok)) {
        if (listDepth === 0 && openInlineStack.length > 0) {
          // Fecha temporariamente todas as tags inline abertas antes de iniciar a lista
          const snapshot = [...openInlineStack];
          for (let j = openInlineStack.length - 1; j >= 0; j--) {
            out.push(`</${openInlineStack[j].tag}>`);
          }
          openInlineStack.length = 0;
          suspendedStack.push(snapshot);
        } else {
          suspendedStack.push([]);
        }
        listDepth += 1;
        out.push(tok);
        continue;
      }

      if (listCloseRe.test(tok)) {
        out.push(tok);
        if (listDepth > 0) {
          listDepth -= 1;
          const toReopen = suspendedStack.pop() || [];
          if (listDepth === 0 && toReopen.length > 0) {
            // Só reabre se houver conteúdo real antes da tag de fechamento correspondente
            let hasTrailingContent = false;
            const expectedClose = toReopen[toReopen.length - 1].tag;
            for (let k = i + 1; k < tokens.length; k++) {
              const peek = tokens[k];
              const cm = inlineCloseRe.exec(peek);
              if (cm && cm[1].toLowerCase() === expectedClose) break;
              if (peek[0] !== '<') {
                if (peek.trim().length > 0) {
                  hasTrailingContent = true;
                  break;
                }
              } else if (!inlineCloseRe.test(peek)) {
                hasTrailingContent = true;
                break;
              }
            }
            if (hasTrailingContent) {
              for (const item of toReopen) {
                openInlineStack.push(item);
                out.push(item.openToken);
              }
            }
          }
        }
        continue;
      }

      if (listDepth === 0) {
        const om = inlineOpenRe.exec(tok);
        if (om) {
          openInlineStack.push({ tag: om[1].toLowerCase(), openToken: tok });
          out.push(tok);
          continue;
        }
        const cm = inlineCloseRe.exec(tok);
        if (cm) {
          const tag = cm[1].toLowerCase();
          let idx = -1;
          for (let j = openInlineStack.length - 1; j >= 0; j--) {
            if (openInlineStack[j].tag === tag) {
              idx = j;
              break;
            }
          }
          if (idx >= 0) {
            openInlineStack.splice(idx, 1);
            out.push(tok);
          }
          // Se a tag inline já foi fechada antes da lista e não tinha conteúdo depois, descarta o fechamento órfão
          continue;
        }
      }
    }

    out.push(tok);
  }

  return out
    .join('')
    .replace(/<(u|b|strong|i|em|s|del|strike|code)(?:\s[^>]*)?><\/\1>/gi, '');
}
