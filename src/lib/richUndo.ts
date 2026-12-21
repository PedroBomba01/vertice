export interface SelectionOffsets {
  start: number;
  end: number;
}

export interface RichUndoSnapshot {
  html: string;
  sel: SelectionOffsets | null;
}

export interface RichUndoOptions {
  maxEntries?: number;
  burstMs?: number;
}

/**
 * Gerenciador determinístico de histórico (Desfazer / Refazer) para campos contentEditable.
 * Evita corrupção do undo nativo do Chromium quando comandos misturam execCommand com
 * mutações diretas de DOM (Cloze com marcadores neutros, reparo de listas, tabelas, imagens).
 */
export class RichUndoStack {
  private stack: RichUndoSnapshot[] = [];
  private index = -1;
  private lastInputAt = 0;
  private lastInputBurst = false;
  private readonly maxEntries: number;
  private readonly burstMs: number;

  constructor(options: RichUndoOptions = {}) {
    this.maxEntries = Math.max(10, options.maxEntries ?? 120);
    this.burstMs = Math.max(0, options.burstMs ?? 650);
  }

  reset(html: string, sel: SelectionOffsets | null = null): void {
    this.stack = [{ html, sel }];
    this.index = 0;
    this.lastInputAt = 0;
    this.lastInputBurst = false;
  }

  current(): RichUndoSnapshot | null {
    if (this.index < 0 || this.index >= this.stack.length) return null;
    return this.stack[this.index];
  }

  size(): number {
    return this.stack.length;
  }

  canUndo(): boolean {
    return this.index > 0;
  }

  canRedo(): boolean {
    return this.index >= 0 && this.index < this.stack.length - 1;
  }

  /**
   * Garante que o estado atual do DOM (e a seleção exata antes do comando) esteja salvo
   * no topo da pilha antes de uma edição programática (Cloze, lista, tabela, imagem etc.).
   */
  flushBeforeEdit(html: string, sel: SelectionOffsets | null = null): void {
    if (this.stack.length === 0 || this.index < 0) {
      this.reset(html, sel);
      return;
    }
    const cur = this.stack[this.index];
    if (cur.html !== html) {
      this.pushSnapshot({ html, sel });
    } else if (sel !== null) {
      this.stack[this.index] = { html: cur.html, sel };
    }
    this.lastInputBurst = false;
  }

  /**
   * Registra um passo atômico de edição (cada chamada gera exatamente 1 etapa de Ctrl+Z).
   */
  commit(html: string, sel: SelectionOffsets | null = null): boolean {
    if (this.stack.length === 0 || this.index < 0) {
      this.reset(html, sel);
      return true;
    }
    const cur = this.stack[this.index];
    if (cur.html === html) {
      if (sel !== null) this.stack[this.index] = { html: cur.html, sel };
      this.lastInputBurst = false;
      return false;
    }
    this.pushSnapshot({ html, sel });
    this.lastInputBurst = false;
    return true;
  }

  /**
   * Registra digitação contínua agrupando rajadas curtas em uma única etapa de desfazer.
   */
  recordTyping(
    html: string,
    sel: SelectionOffsets | null = null,
    now = Date.now(),
    forceNewEntry = false,
  ): boolean {
    if (this.stack.length === 0 || this.index < 0) {
      this.reset(html, sel);
      return true;
    }
    const cur = this.stack[this.index];
    if (cur.html === html) {
      if (sel !== null) this.stack[this.index] = { html: cur.html, sel };
      return false;
    }

    const canCoalesce =
      !forceNewEntry &&
      this.lastInputBurst &&
      this.index > 0 &&
      this.index === this.stack.length - 1 &&
      now - this.lastInputAt <= this.burstMs;

    if (canCoalesce) {
      this.stack[this.index] = { html, sel };
      this.lastInputAt = now;
      return true;
    }

    this.pushSnapshot({ html, sel });
    this.lastInputAt = now;
    this.lastInputBurst = !forceNewEntry;
    return true;
  }

  undo(currentHtml?: string, currentSel: SelectionOffsets | null = null): RichUndoSnapshot | null {
    if (this.index >= 0 && currentHtml !== undefined && this.stack[this.index]?.html !== currentHtml) {
      this.pushSnapshot({ html: currentHtml, sel: currentSel });
    }
    if (this.index <= 0) return null;
    this.index -= 1;
    this.lastInputBurst = false;
    return this.stack[this.index];
  }

  redo(): RichUndoSnapshot | null {
    if (this.index < 0 || this.index >= this.stack.length - 1) return null;
    this.index += 1;
    this.lastInputBurst = false;
    return this.stack[this.index];
  }

  private pushSnapshot(snap: RichUndoSnapshot): void {
    if (this.index < this.stack.length - 1) {
      this.stack.splice(this.index + 1);
    }
    this.stack.push(snap);
    if (this.stack.length > this.maxEntries) {
      const excess = this.stack.length - this.maxEntries;
      this.stack.splice(0, excess);
    }
    this.index = this.stack.length - 1;
  }
}

export function captureSelectionOffsets(root: HTMLElement): SelectionOffsets | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  try {
    const pre = document.createRange();
    pre.selectNodeContents(root);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    const len = range.toString().length;
    return { start, end: start + len };
  } catch {
    return null;
  }
}

export function restoreSelectionOffsets(root: HTMLElement, offsets: SelectionOffsets | null): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();

  if (!offsets) {
    range.selectNodeContents(root);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    return;
  }

  const targetStart = Math.max(0, offsets.start);
  const targetEnd = Math.max(targetStart, offsets.end);

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let consumed = 0;
  let startNode: Node | null = null;
  let startOffset = 0;
  let endNode: Node | null = null;
  let endOffset = 0;
  let lastText: Text | null = null;

  let node = walker.nextNode() as Text | null;
  while (node) {
    lastText = node;
    const len = node.nodeValue?.length ?? 0;
    if (!startNode && consumed + len >= targetStart) {
      startNode = node;
      startOffset = Math.max(0, targetStart - consumed);
    }
    if (!endNode && consumed + len >= targetEnd) {
      endNode = node;
      endOffset = Math.max(0, targetEnd - consumed);
      break;
    }
    consumed += len;
    node = walker.nextNode() as Text | null;
  }

  try {
    if (startNode && endNode) {
      range.setStart(startNode, startOffset);
      range.setEnd(endNode, endOffset);
    } else if (startNode && lastText) {
      range.setStart(startNode, startOffset);
      range.setEnd(lastText, lastText.nodeValue?.length ?? 0);
    } else if (lastText) {
      const endLen = lastText.nodeValue?.length ?? 0;
      range.setStart(lastText, endLen);
      range.collapse(true);
    } else {
      range.selectNodeContents(root);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    range.selectNodeContents(root);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}
