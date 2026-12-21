import type { ClipboardEvent as ReactClipboardEvent } from 'react';

const COPY_INLINE_FORMAT_TAGS = new Set([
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
]);

function isEditableNode(node: Node | null): boolean {
  const el = node && node.nodeType === 1 ? (node as HTMLElement) : node?.parentElement ?? null;
  if (!el) return false;
  return Boolean(el.closest('input, textarea, [contenteditable="true"], [contenteditable=""]'));
}

function unwrapClozeElementsInDom(root: ParentNode): void {
  let el = root.querySelector('.fc-cloze');
  while (el) {
    const parent = el.parentNode;
    if (!parent) break;
    if (el.tagName === 'SPAN') {
      while (el.firstChild) {
        parent.insertBefore(el.firstChild, el);
      }
      parent.removeChild(el);
    } else {
      el.classList.remove('fc-cloze', 'revealed', 'blank');
      if (el.classList.length === 0) el.removeAttribute('class');
    }
    el = root.querySelector('.fc-cloze');
  }
}

function wrapContainerChildren(container: HTMLElement, tagName: string): void {
  const wrapper = document.createElement(tagName.toLowerCase());
  while (container.firstChild) {
    wrapper.appendChild(container.firstChild);
  }
  container.appendChild(wrapper);
}

function hasDirectChildTag(container: HTMLElement, tags: Set<string>): boolean {
  for (let child = container.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1 && tags.has((child as HTMLElement).tagName)) {
      return true;
    }
  }
  return false;
}

/**
 * Monta HTML e texto limpos ao copiar conteúdo de flashcards renderizados quando a seleção
 * atravessa marcações de Cloze (`.fc-cloze`): remove o destaque amarelo do Cloze,
 * preservando integralmente negrito, itálico, sublinhado, listas, tabelas e demais formatações.
 */
export function buildCleanFlashcardCopyPayload(
  selection: Selection,
  boundary: HTMLElement,
): { html: string; text: string } | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  if (isEditableNode(selection.anchorNode) || isEditableNode(selection.focusNode)) return null;

  const range = selection.getRangeAt(0);
  const common = range.commonAncestorContainer;
  if (!boundary.contains(common)) return null;

  let ancestorHasCloze = false;
  let scan: Node | null = common.nodeType === 1 ? common : common.parentNode;
  while (scan && scan !== boundary) {
    if (scan.nodeType === 1 && (scan as HTMLElement).classList.contains('fc-cloze')) {
      ancestorHasCloze = true;
      break;
    }
    scan = scan.parentNode;
  }

  const frag = range.cloneContents();
  const fragHasCloze = frag.querySelector('.fc-cloze') !== null;
  if (!ancestorHasCloze && !fragHasCloze) return null;

  const container = document.createElement('div');
  container.appendChild(frag);
  unwrapClozeElementsInDom(container);

  // Reaplica tags semânticas inline acima de commonAncestorContainer (sem reintroduzir .fc-cloze)
  const startNode: Node | null = common.nodeType === 1 ? common : common.parentNode;
  const startEl = startNode && startNode.nodeType === 1 ? (startNode as HTMLElement) : null;
  const richRoot = startEl?.closest('.fc-rich') as HTMLElement | null;
  const stopAt = richRoot && boundary.contains(richRoot) ? richRoot : boundary;

  let cur: Node | null = startNode;
  while (cur && cur !== stopAt) {
    if (cur.nodeType === 1) {
      const el = cur as HTMLElement;
      if (!el.classList.contains('fc-cloze') && COPY_INLINE_FORMAT_TAGS.has(el.tagName)) {
        wrapContainerChildren(container, el.tagName);
      }
    }
    cur = cur.parentNode;
  }

  // Preserva estrutura válida caso o recorte tenha copiado filhos diretos de lista ou tabela
  if (hasDirectChildTag(container, new Set(['LI']))) {
    const listEl = startEl?.closest('ol, ul');
    wrapContainerChildren(container, listEl?.tagName || 'ul');
  } else if (hasDirectChildTag(container, new Set(['TD', 'TH']))) {
    wrapContainerChildren(container, 'tr');
    wrapContainerChildren(container, 'tbody');
    wrapContainerChildren(container, 'table');
  } else if (hasDirectChildTag(container, new Set(['TR']))) {
    wrapContainerChildren(container, 'tbody');
    wrapContainerChildren(container, 'table');
  } else if (hasDirectChildTag(container, new Set(['THEAD', 'TBODY']))) {
    wrapContainerChildren(container, 'table');
  }

  return {
    html: container.innerHTML,
    text: selection.toString(),
  };
}

export function handleFlashcardRichCopy(e: ReactClipboardEvent<HTMLElement>): void {
  const clipboard = e.clipboardData;
  if (!clipboard) return;
  const sel = window.getSelection();
  if (!sel) return;

  const payload = buildCleanFlashcardCopyPayload(sel, e.currentTarget);
  if (!payload) return;

  e.preventDefault();
  clipboard.setData('text/plain', payload.text);
  clipboard.setData('text/html', payload.html);
}
