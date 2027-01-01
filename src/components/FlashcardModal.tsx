import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpDown,
  Check,
  Copy,
  Crop,
  Download,
  ImagePlus,
  Layers,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Minus,
  Quote,
  ScanSearch,
  Sigma,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ANKI_SUBJECT_ID, useStore } from '../lib/store';
import {
  buildAutoContextTag,
  detectStudyContextFromWebSignals,
  getWebStudyContext,
  hasMatchingAutoTag,
  normDetect,
  resolveEssaySubjectId,
  resolvePdfStudyContext,
  resolveSummaryStudyContext,
  syncTagTextWithStudyTarget,
} from '../lib/studyDetect';
import { openFlashcardModal, useFlashcardDraft, type ActiveFlashcardDraft, type FlashcardDraft } from '../lib/flashcardDraft';
import { openAiWidget, startSnipToAi } from '../lib/aiWidget';
import { clearFcDrawerLayout, setFcDrawerLayout, useFcDrawerLayout } from '../lib/fcDrawerLayout';
import { useDelayedUnmount } from '../lib/motion';
import { compressImageBlobToDataUrl, startScreenSnip } from '../lib/snip';
import { useIsMobile } from '../lib/useIsMobile';
import type { Flashcard, FlashcardKind, FlashcardOcclusion } from '../lib/types';
import {
  clampFlashcardImageWidth,
  extractClozeIndices,
  extractClozeTerms,
  extractOcclusionGroups,
  flashcardColorVars,
  flashcardImageHtml,
  hasFlashcardContent,
  parseTagInput,
  removeClozeIndexFromHtml,
  removeOcclusionGroupFromData,
  renderClozeHtml,
  renderFlashcardHtml,
  resolveFlashcardSettings,
  sanitizeFlashcardHtml,
} from '../lib/fsrs';
import { resolveFlashcardImagesInHtml } from '../lib/fcImageCache';
import {
  captureLineInlineContext,
  cleanDanglingInlineBreaks,
  repairListDomAfterCommand,
} from '../lib/richList';
import { buildClozeWrapPlan, finalizeClozeMarkers } from '../lib/richCloze';
import {
  RichUndoStack,
  captureSelectionOffsets,
  restoreSelectionOffsets,
} from '../lib/richUndo';
import { handleFlashcardRichCopy } from '../lib/flashcardCopy';
import { FlashcardImageResizer } from './FlashcardImageResizer';
import { ImageOcclusionEditor, ImageOcclusionView } from './ImageOcclusion';
import { TagCardsPeek } from './TagCardsPeek';
import { ask } from '../lib/confirm';
import {
  buildAnkiSemanticCss,
  exportFlashcardsToAnkiTxt,
  exportFlashcardsToJson,
  normalizeDeckMatchKey,
  parseAnkiImport,
  triggerFileDownload,
  type ParsedAnkiImport,
} from '../lib/ankiTransfer';
import { isZipBuffer, parseApkgFile } from '../lib/apkg';
import { inkHex } from '../lib/util';
import { hasOpenBlockingOverlay, hasOpenBlockingPopup, isTextInputTarget } from '../lib/uiGuards';
import { getBindingLabel, matchesKeybinding } from '../lib/keybindings';
import { Check as CheckBox, Modal, Select, Toggle, useMenu } from './ui';

// =============================================================================
// Editor Rico contentEditable controlado pela barra geral (Ctrl+B/I/U, Cloze, LaTeX)
// =============================================================================

type EditorFieldKey = 'front' | 'back' | 'extra';

interface RichFmtState {
  ul: boolean;
  ol: boolean;
  quote: boolean;
  table: boolean;
  tableHasHeader: boolean;
}

const EMPTY_FMT_STATE: RichFmtState = {
  ul: false,
  ol: false,
  quote: false,
  table: false,
  tableHasHeader: false,
};

interface LatexInspectResult {
  tex: string;
  mode: 'inline' | 'block';
  isEdit: boolean;
  range: Range | null;
}

interface RichFieldHandle {
  focus: () => void;
  applyCmd: (cmd: 'insertUnorderedList' | 'insertOrderedList') => void;
  toggleBlockquote: () => void;
  insertDivider: () => void;
  wrapCloze: (sameIndex?: boolean) => void;
  captureRange: () => Range | null;
  inspectLatexContext: () => LatexInspectResult;
  insertLatex: (tex: string, mode: 'inline' | 'block', replaceRange?: Range | null) => void;
  insertTable: (rows: number, cols: number, withHeader: boolean, savedRange?: Range | null) => void;
  addTableRow: (where?: 'above' | 'below') => void;
  removeTableRow: () => void;
  addTableCol: () => void;
  removeTableCol: () => void;
  toggleTableHeader: () => void;
  removeTable: () => void;
  triggerImagePicker: () => void;
  getFmtState: () => RichFmtState;
}

interface RichTextFieldProps {
  label: string;
  value: string;
  onChange: (html: string) => void;
  placeholder: string;
  allowCloze?: boolean;
  compact?: boolean;
  autoFocus?: boolean;
  onCtrlEnter?: () => void;
  onRequestLatex?: () => void;
  onFocusField?: () => void;
  onFmtChange?: (fmt: RichFmtState) => void;
}

const RichTextField = forwardRef<RichFieldHandle, RichTextFieldProps>(function RichTextField(
  {
    label,
    value,
    onChange,
    placeholder,
    allowCloze = false,
    compact = false,
    autoFocus = false,
    onCtrlEnter,
    onRequestLatex,
    onFocusField,
    onFmtChange,
  },
  forwardedRef,
) {
  const ref = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastHtmlRef = useRef<string>(value);
  const lastFmtRef = useRef<RichFmtState>(EMPTY_FMT_STATE);
  const undoRef = useRef<RichUndoStack>(new RichUndoStack());
  const heightResizeCleanupRef = useRef<(() => void) | null>(null);
  const [customHeight, setCustomHeight] = useState<number | null>(null);
  const [resizingHeight, setResizingHeight] = useState(false);

  const startHeightResize = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !ref.current) return;
    e.preventDefault();
    e.stopPropagation();

    heightResizeCleanupRef.current?.();

    const startY = e.clientY;
    const startH = ref.current.getBoundingClientRect().height;
    const minH = compact ? 44 : 64;
    const maxH = Math.max(520, Math.round(window.innerHeight - 200));

    setResizingHeight(true);
    document.documentElement.classList.add('fc-field-resizing');

    const onMove = (ev: MouseEvent) => {
      const next = Math.max(minH, Math.min(maxH, Math.round(startH + (ev.clientY - startY))));
      setCustomHeight(next);
    };

    const cleanup = () => {
      setResizingHeight(false);
      document.documentElement.classList.remove('fc-field-resizing');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      if (heightResizeCleanupRef.current === cleanup) {
        heightResizeCleanupRef.current = null;
      }
    };

    heightResizeCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  useEffect(() => () => {
    heightResizeCleanupRef.current?.();
    document.documentElement.classList.remove('fc-field-resizing');
  }, []);

  const getActiveTableCell = () => {
    const el = ref.current;
    if (!el) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const node = sel.anchorNode;
    if (!node || !el.contains(node)) return null;
    const anchorEl = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
    const cell = anchorEl?.closest('td, th') as HTMLTableCellElement | null;
    const row = cell?.closest('tr') as HTMLTableRowElement | null;
    const table = row?.closest('table') as HTMLTableElement | null;
    if (!cell || !row || !table || !el.contains(table)) return null;
    return { table, row, cell, colIndex: cell.cellIndex };
  };

  const tableHasHeaderRow = (table: HTMLTableElement): boolean => {
    if (table.tHead && table.tHead.rows.length > 0) return true;
    const firstRow = table.rows[0];
    if (!firstRow || firstRow.cells.length === 0) return false;
    return Array.from(firstRow.cells).every((c) => c.tagName === 'TH');
  };

  const focusCell = (cell: HTMLTableCellElement | undefined | null) => {
    const el = ref.current;
    if (!el || !cell) return;
    if (document.activeElement !== el) el.focus();
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(cell);
    // Se a célula só tem um <br> vazio, posiciona antes dele; caso contrário vai para o fim do texto
    const onlyBr = cell.childNodes.length === 1 && cell.firstChild?.nodeName === 'BR';
    range.collapse(onlyBr);
    sel.removeAllRanges();
    sel.addRange(range);
  };

  const computeFmtState = (): RichFmtState => {
    const el = ref.current;
    if (!el || document.activeElement !== el) return EMPTY_FMT_STATE;
    const sel = window.getSelection();
    const anchorEl =
      sel && sel.rangeCount > 0
        ? (sel.anchorNode?.nodeType === 1 ? (sel.anchorNode as HTMLElement) : sel.anchorNode?.parentElement)
        : null;
    const inQuote = Boolean(anchorEl && el.contains(anchorEl) && anchorEl.closest('blockquote'));
    const activeTable = getActiveTableCell();
    return {
      ul: document.queryCommandState('insertUnorderedList'),
      ol: document.queryCommandState('insertOrderedList'),
      quote: inQuote,
      table: Boolean(activeTable),
      tableHasHeader: activeTable ? tableHasHeaderRow(activeTable.table) : false,
    };
  };

  const refreshFmtState = () => {
    const el = ref.current;
    if (!el || document.activeElement !== el) return;
    const next = computeFmtState();
    const cur = lastFmtRef.current;
    if (
      cur.ul !== next.ul ||
      cur.ol !== next.ol ||
      cur.quote !== next.quote ||
      cur.table !== next.table ||
      cur.tableHasHeader !== next.tableHasHeader
    ) {
      lastFmtRef.current = next;
      onFmtChange?.(next);
    }
  };

  useEffect(() => {
    const onSelChange = () => refreshFmtState();
    document.addEventListener('selectionchange', onSelChange);
    return () => document.removeEventListener('selectionchange', onSelChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value !== lastHtmlRef.current) {
      el.innerHTML = resolveFlashcardImagesInHtml(sanitizeFlashcardHtml(value));
      lastHtmlRef.current = value;
      undoRef.current.reset(el.innerHTML, null);
    }
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = resolveFlashcardImagesInHtml(sanitizeFlashcardHtml(value));
    lastHtmlRef.current = value;
    undoRef.current.reset(el.innerHTML, null);
    let focusTimer: ReturnType<typeof setTimeout> | null = null;
    if (autoFocus) {
      focusTimer = setTimeout(() => {
        el.focus();
      }, 30);
    }
    return () => {
      if (focusTimer) clearTimeout(focusTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sync = () => {
    const el = ref.current;
    if (!el) return;
    const raw = el.innerHTML;
    const keep = hasFlashcardContent(raw) || /<(?:table|hr)\b/i.test(raw);
    const clean = keep ? sanitizeFlashcardHtml(raw) : '';
    lastHtmlRef.current = clean;
    onChange(clean);
  };

  const runAtomicEdit = (editFn: () => void) => {
    const el = ref.current;
    if (!el) return;
    undoRef.current.flushBeforeEdit(el.innerHTML, captureSelectionOffsets(el));
    editFn();
    undoRef.current.commit(el.innerHTML, captureSelectionOffsets(el));
    sync();
    refreshFmtState();
  };

  const performUndo = () => {
    const el = ref.current;
    if (!el) return;
    const snap = undoRef.current.undo(el.innerHTML, captureSelectionOffsets(el));
    if (!snap) return;
    el.innerHTML = snap.html;
    restoreSelectionOffsets(el, snap.sel);
    sync();
    refreshFmtState();
  };

  const performRedo = () => {
    const el = ref.current;
    if (!el) return;
    const snap = undoRef.current.redo();
    if (!snap) return;
    el.innerHTML = snap.html;
    restoreSelectionOffsets(el, snap.sel);
    sync();
    refreshFmtState();
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onBeforeInput = (e: InputEvent) => {
      if (e.inputType === 'historyUndo') {
        e.preventDefault();
        performUndo();
      } else if (e.inputType === 'historyRedo') {
        e.preventDefault();
        performRedo();
      }
    };
    el.addEventListener('beforeinput', onBeforeInput);
    return () => el.removeEventListener('beforeinput', onBeforeInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const insertImageDataUrl = (dataUrl: string) => {
    const el = ref.current;
    const html = flashcardImageHtml(dataUrl, 'Imagem');
    if (!el || !html) return;
    el.focus();
    runAtomicEdit(() => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
        document.execCommand('insertHTML', false, html);
      } else {
        el.innerHTML = `${el.innerHTML}${el.innerHTML ? '<br>' : ''}${html}`;
      }
    });
  };

  const applyCmd = (
    cmd:
      | 'bold'
      | 'italic'
      | 'underline'
      | 'insertUnorderedList'
      | 'insertOrderedList'
      | 'indent'
      | 'outdent',
  ) => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    const isListCmd =
      cmd === 'insertUnorderedList' ||
      cmd === 'insertOrderedList' ||
      cmd === 'indent' ||
      cmd === 'outdent';
    runAtomicEdit(() => {
      if (isListCmd) {
        const sel = window.getSelection();
        const range = sel && sel.rangeCount > 0 && el.contains(sel.anchorNode) ? sel.getRangeAt(0) : null;
        cleanDanglingInlineBreaks(el, range);
        const refreshedSel = window.getSelection();
        const refreshedRange =
          refreshedSel && refreshedSel.rangeCount > 0 && el.contains(refreshedSel.anchorNode)
            ? refreshedSel.getRangeAt(0)
            : null;
        const beforeCtx = captureLineInlineContext(el, refreshedRange);
        document.execCommand(cmd, false);
        repairListDomAfterCommand(el, beforeCtx);
      } else {
        document.execCommand(cmd, false);
      }
    });
  };

  const toggleBlockquote = () => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    runAtomicEdit(() => {
      const sel = window.getSelection();
      const range = sel && sel.rangeCount > 0 && el.contains(sel.anchorNode) ? sel.getRangeAt(0) : null;
      cleanDanglingInlineBreaks(el, range);
      const refreshedSel = window.getSelection();
      const refreshedRange =
        refreshedSel && refreshedSel.rangeCount > 0 && el.contains(refreshedSel.anchorNode)
          ? refreshedSel.getRangeAt(0)
          : null;
      const beforeCtx = captureLineInlineContext(el, refreshedRange);
      const anchorEl =
        refreshedSel && refreshedSel.rangeCount > 0
          ? (refreshedSel.anchorNode?.nodeType === 1 ? (refreshedSel.anchorNode as HTMLElement) : refreshedSel.anchorNode?.parentElement)
          : null;
      const inQuote = Boolean(anchorEl && el.contains(anchorEl) && anchorEl.closest('blockquote'));
      document.execCommand('formatBlock', false, inQuote ? 'div' : 'blockquote');
      repairListDomAfterCommand(el, beforeCtx);
    });
  };

  const wrapCloze = (sameIndex = false) => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return;

    const existing = extractClozeIndices(el.innerHTML);
    const nextIdx = sameIndex && existing.length ? existing[existing.length - 1] : (existing.length ? Math.max(...existing) + 1 : 1);

    // Preserva formatação inline (negrito, itálico, sublinhado etc.) dentro do Cloze
    // mantendo {{cN:: e }} neutros e 1 única ação atômica desfazível via Ctrl+Z.
    runAtomicEdit(() => {
      const curSel = window.getSelection();
      if (!curSel || curSel.rangeCount === 0) return;
      const curRange = curSel.getRangeAt(0);
      const plan = buildClozeWrapPlan(el, curRange, nextIdx);
      if (plan.targetNode) {
        const replaceRange = document.createRange();
        replaceRange.selectNode(plan.targetNode);
        curSel.removeAllRanges();
        curSel.addRange(replaceRange);
      }
      document.execCommand('insertHTML', false, plan.html);
      finalizeClozeMarkers(el);
    });
  };

  const captureRange = (): Range | null => {
    const el = ref.current;
    const sel = window.getSelection();
    if (el && sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      return sel.getRangeAt(0).cloneRange();
    }
    return null;
  };

  const inspectLatexContext = (): LatexInspectResult => {
    const el = ref.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
      return { tex: '', mode: 'inline', isEdit: false, range: null };
    }
    const range = sel.getRangeAt(0);
    if (!range.collapsed) {
      const selected = range.toString().trim();
      const inlineMatch = /^\\\(([\s\S]*)\\\)$/.exec(selected);
      if (inlineMatch) {
        return { tex: inlineMatch[1].trim(), mode: 'inline', isEdit: true, range: range.cloneRange() };
      }
      const blockMatch = /^\\\[([\s\S]*)\\\]$/.exec(selected);
      if (blockMatch) {
        return { tex: blockMatch[1].trim(), mode: 'block', isEdit: true, range: range.cloneRange() };
      }
      return { tex: selected, mode: 'inline', isEdit: false, range: range.cloneRange() };
    }

    if (range.startContainer.nodeType === 3) {
      const textNode = range.startContainer as Text;
      const text = textNode.nodeValue || '';
      const offset = range.startOffset;
      const inlineStart = text.lastIndexOf('\\(', offset);
      const blockStart = text.lastIndexOf('\\[', offset);
      const start = Math.max(inlineStart, blockStart);
      if (start !== -1) {
        const mode: 'inline' | 'block' = start === blockStart ? 'block' : 'inline';
        const closeDelim = mode === 'block' ? '\\]' : '\\)';
        const afterOpen = start + 2;
        const closeBeforeCaret = text.indexOf(closeDelim, afterOpen);
        if (closeBeforeCaret !== -1 && closeBeforeCaret + 2 >= offset) {
          const formulaRange = document.createRange();
          formulaRange.setStart(textNode, start);
          formulaRange.setEnd(textNode, closeBeforeCaret + 2);
          return {
            tex: text.slice(afterOpen, closeBeforeCaret).trim(),
            mode,
            isEdit: true,
            range: formulaRange,
          };
        }
      }
    }

    return { tex: '', mode: 'inline', isEdit: false, range: range.cloneRange() };
  };

  const insertLatex = (tex: string, mode: 'inline' | 'block', replaceRange?: Range | null) => {
    const el = ref.current;
    const clean = tex.trim();
    if (!el || !clean) return;
    const wrapped = mode === 'block' ? `\\[${clean}\\]` : `\\(${clean}\\)`;
    el.focus();
    runAtomicEdit(() => {
      const sel = window.getSelection();
      if (sel) {
        if (replaceRange && el.contains(replaceRange.commonAncestorContainer)) {
          sel.removeAllRanges();
          sel.addRange(replaceRange);
        } else if (!el.contains(sel.anchorNode)) {
          const endRange = document.createRange();
          endRange.selectNodeContents(el);
          endRange.collapse(false);
          sel.removeAllRanges();
          sel.addRange(endRange);
        }
      }
      document.execCommand('insertText', false, wrapped);
    });
  };

  const insertTable = (rows: number, cols: number, withHeader: boolean, savedRange?: Range | null) => {
    const el = ref.current;
    if (!el) return;

    el.focus();
    runAtomicEdit(() => {
      const table = document.createElement('table');
      if (withHeader) {
        const thead = document.createElement('thead');
        const tr = document.createElement('tr');
        for (let c = 0; c < cols; c++) {
          const th = document.createElement('th');
          th.innerHTML = '<br>';
          tr.appendChild(th);
        }
        thead.appendChild(tr);
        table.appendChild(thead);
      }

      const bodyRows = withHeader ? Math.max(0, rows - 1) : rows;
      if (bodyRows > 0) {
        const tbody = document.createElement('tbody');
        for (let r = 0; r < bodyRows; r++) {
          const tr = document.createElement('tr');
          for (let c = 0; c < cols; c++) {
            const td = document.createElement('td');
            td.innerHTML = '<br>';
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        }
        table.appendChild(tbody);
      }

      let insertedAfterTable: HTMLTableElement | null = null;
      if (savedRange && el.contains(savedRange.commonAncestorContainer)) {
        const ancEl =
          savedRange.commonAncestorContainer.nodeType === 1
            ? (savedRange.commonAncestorContainer as HTMLElement)
            : savedRange.commonAncestorContainer.parentElement;
        const existingTable = ancEl?.closest('table') as HTMLTableElement | null;
        if (existingTable && el.contains(existingTable)) {
          insertedAfterTable = existingTable;
        }
      }

      if (insertedAfterTable) {
        insertedAfterTable.after(table);
      } else if (savedRange && el.contains(savedRange.commonAncestorContainer)) {
        savedRange.deleteContents();
        savedRange.insertNode(table);
      } else {
        el.appendChild(table);
      }

      // Garante um parágrafo logo após a tabela para continuar digitando abaixo dela
      if (!table.nextSibling) {
        const spacer = document.createElement('div');
        spacer.innerHTML = '<br>';
        table.after(spacer);
      }

      const firstCell = table.querySelector<HTMLTableCellElement>('th, td');
      focusCell(firstCell);
    });
  };

  const addTableRow = (where: 'above' | 'below' = 'below', focusFirstCol = false) => {
    const info = getActiveTableCell();
    if (!info) return;
    runAtomicEdit(() => {
      const { table, row, colIndex } = info;
      const colCount = Math.max(1, row.cells.length);
      const inThead = row.parentElement?.tagName === 'THEAD';

      const newRow = document.createElement('tr');
      const cellTag = inThead && where === 'above' ? 'th' : 'td';
      for (let c = 0; c < colCount; c++) {
        const cell = document.createElement(cellTag);
        cell.innerHTML = '<br>';
        newRow.appendChild(cell);
      }

      if (inThead && where === 'below') {
        let tbody = table.tBodies[0];
        if (!tbody) {
          tbody = document.createElement('tbody');
          table.appendChild(tbody);
        }
        tbody.insertBefore(newRow, tbody.firstChild);
      } else if (where === 'above') {
        row.before(newRow);
      } else {
        row.after(newRow);
      }

      const targetCol = focusFirstCol ? 0 : Math.min(colIndex, newRow.cells.length - 1);
      focusCell(newRow.cells[targetCol]);
    });
  };

  const removeTable = () => {
    const el = ref.current;
    const info = getActiveTableCell();
    if (!el || !info) return;
    runAtomicEdit(() => {
      const { table } = info;
      const nextFocus = table.nextSibling || table.previousSibling;
      table.remove();
      el.focus();
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        if (nextFocus && el.contains(nextFocus)) {
          range.selectNodeContents(nextFocus);
          range.collapse(true);
        } else {
          range.selectNodeContents(el);
          range.collapse(false);
        }
        sel.removeAllRanges();
        sel.addRange(range);
      }
    });
  };

  const removeTableRow = () => {
    const el = ref.current;
    const info = getActiveTableCell();
    if (!el || !info) return;
    const { table, row, colIndex } = info;
    const allRows = Array.from(table.rows);
    if (allRows.length <= 1) {
      removeTable();
      return;
    }
    runAtomicEdit(() => {
      const idx = allRows.indexOf(row);
      const parentSection = row.parentElement;
      row.remove();
      if (parentSection && (parentSection.tagName === 'THEAD' || parentSection.tagName === 'TBODY') && parentSection.children.length === 0) {
        parentSection.remove();
      }
      const remaining = Array.from(table.rows);
      const nextRow = remaining[Math.min(idx, remaining.length - 1)];
      if (nextRow) {
        focusCell(nextRow.cells[Math.min(colIndex, nextRow.cells.length - 1)]);
      }
    });
  };

  const addTableCol = () => {
    const info = getActiveTableCell();
    if (!info) return;
    runAtomicEdit(() => {
      const { table, row, colIndex } = info;
      const allRows = Array.from(table.rows);
      for (const r of allRows) {
        const isHeaderRow =
          r.parentElement?.tagName === 'THEAD' ||
          (r.cells.length > 0 && Array.from(r.cells).every((c) => c.tagName === 'TH'));
        const cell = document.createElement(isHeaderRow ? 'th' : 'td');
        cell.innerHTML = '<br>';
        const insertAt = Math.min(colIndex + 1, r.cells.length);
        if (insertAt >= r.cells.length) r.appendChild(cell);
        else r.insertBefore(cell, r.cells[insertAt]);
      }
      focusCell(row.cells[Math.min(colIndex + 1, row.cells.length - 1)]);
    });
  };

  const removeTableCol = () => {
    const info = getActiveTableCell();
    if (!info) return;
    const { table, row, colIndex } = info;
    if (row.cells.length <= 1) {
      removeTable();
      return;
    }
    runAtomicEdit(() => {
      for (const r of Array.from(table.rows)) {
        if (colIndex < r.cells.length) r.cells[colIndex].remove();
      }
      focusCell(row.cells[Math.min(colIndex, row.cells.length - 1)]);
    });
  };

  const toggleTableHeader = () => {
    const info = getActiveTableCell();
    if (!info) return;
    const { table, row, colIndex } = info;
    const allRows = Array.from(table.rows);
    const firstRow = allRows[0];
    if (!firstRow) return;
    runAtomicEdit(() => {
      const activeRowIdx = Math.max(0, allRows.indexOf(row));
      const hasHeader = tableHasHeaderRow(table);

      const convertRowCells = (tr: HTMLTableRowElement, targetTag: 'th' | 'td') => {
        const nextTr = document.createElement('tr');
        for (const oldCell of Array.from(tr.cells)) {
          const nextCell = document.createElement(targetTag);
          nextCell.innerHTML = oldCell.innerHTML || '<br>';
          nextTr.appendChild(nextCell);
        }
        return nextTr;
      };

      if (hasHeader) {
        const converted = convertRowCells(firstRow, 'td');
        let tbody = table.tBodies[0];
        if (!tbody) {
          tbody = document.createElement('tbody');
          table.appendChild(tbody);
        }
        const oldHead = firstRow.parentElement?.tagName === 'THEAD' ? firstRow.parentElement : null;
        firstRow.remove();
        if (oldHead && oldHead.children.length === 0) oldHead.remove();
        tbody.insertBefore(converted, tbody.firstChild);
      } else {
        const converted = convertRowCells(firstRow, 'th');
        const oldBody = firstRow.parentElement?.tagName === 'TBODY' ? firstRow.parentElement : null;
        firstRow.remove();
        if (oldBody && oldBody.children.length === 0) oldBody.remove();
        let thead = table.tHead;
        if (!thead) {
          thead = document.createElement('thead');
          table.insertBefore(thead, table.firstChild);
        }
        thead.appendChild(converted);
      }

      const updatedRows = Array.from(table.rows);
      const targetRow = updatedRows[Math.min(activeRowIdx, updatedRows.length - 1)];
      if (targetRow) {
        focusCell(targetRow.cells[Math.min(colIndex, targetRow.cells.length - 1)]);
      }
    });
  };

  const insertDivider = () => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    runAtomicEdit(() => {
      const beforeHrs = new Set(Array.from(el.querySelectorAll('hr')));
      const sel = window.getSelection();
      let insertedHr: HTMLHRElement | null = null;

      if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
        document.execCommand('insertHorizontalRule', false);
        insertedHr = Array.from(el.querySelectorAll('hr')).find((h) => !beforeHrs.has(h)) ?? null;
      }

      if (!insertedHr) {
        insertedHr = document.createElement('hr');
        el.appendChild(insertedHr);
      }

      const inTableCell = Boolean(insertedHr.closest('td, th'));
      let targetAfter = insertedHr.nextSibling;
      if (!targetAfter) {
        if (inTableCell) {
          const br = document.createElement('br');
          insertedHr.after(br);
          targetAfter = br;
        } else {
          const nextLine = document.createElement('div');
          nextLine.innerHTML = '<br>';
          insertedHr.after(nextLine);
          targetAfter = nextLine;
        }
      }

      const nextSel = window.getSelection();
      if (nextSel && targetAfter) {
        const range = document.createRange();
        if (targetAfter.nodeType === 3) {
          range.setStart(targetAfter, 0);
          range.collapse(true);
        } else if (targetAfter.nodeName === 'BR') {
          range.setStartBefore(targetAfter);
          range.collapse(true);
        } else {
          range.selectNodeContents(targetAfter);
          const onlyBr = targetAfter.childNodes.length === 1 && targetAfter.firstChild?.nodeName === 'BR';
          range.collapse(onlyBr);
        }
        nextSel.removeAllRanges();
        nextSel.addRange(range);
      }
    });
  };

  useImperativeHandle(forwardedRef, () => ({
    focus: () => ref.current?.focus(),
    applyCmd: (cmd) => applyCmd(cmd),
    toggleBlockquote,
    insertDivider,
    wrapCloze,
    captureRange,
    inspectLatexContext,
    insertLatex,
    insertTable,
    addTableRow: (where = 'below') => addTableRow(where),
    removeTableRow,
    addTableCol,
    removeTableCol,
    toggleTableHeader,
    removeTable,
    triggerImagePicker: () => fileInputRef.current?.click(),
    getFmtState: computeFmtState,
  }));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const kb = useStore.getState().data.settings.keybindings;
    const hasMod = Boolean(e.ctrlKey || e.metaKey || e.altKey);
    const isFn = /^F([1-9]|1[0-2])$/i.test(e.key);
    if ((hasMod || isFn) && matchesKeybinding('fc-ed:save', e, kb)) {
      e.preventDefault();
      onCtrlEnter?.();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) performRedo();
        else performUndo();
        return;
      }
      if (k === 'y' && !e.shiftKey) {
        e.preventDefault();
        performRedo();
        return;
      }
    }
    if (e.key === 'Tab') {
      const cellInfo = getActiveTableCell();
      if (cellInfo) {
        e.preventDefault();
        const allCells = Array.from(cellInfo.table.querySelectorAll<HTMLTableCellElement>('th, td'));
        const curIdx = allCells.indexOf(cellInfo.cell);
        if (curIdx !== -1) {
          if (e.shiftKey) {
            if (curIdx > 0) focusCell(allCells[curIdx - 1]);
          } else if (curIdx + 1 < allCells.length) {
            focusCell(allCells[curIdx + 1]);
          } else {
            addTableRow('below', true);
          }
        }
        return;
      }
      const sel = window.getSelection();
      const anchorEl =
        sel && sel.rangeCount > 0
          ? (sel.anchorNode?.nodeType === 1 ? (sel.anchorNode as HTMLElement) : sel.anchorNode?.parentElement)
          : null;
      if (anchorEl && ref.current?.contains(anchorEl) && anchorEl.closest('li')) {
        e.preventDefault();
        applyCmd(e.shiftKey ? 'outdent' : 'indent');
        return;
      }
    }
    if (hasMod || isFn) {
      if (matchesKeybinding('fc-ed:bold', e, kb)) {
        e.preventDefault();
        applyCmd('bold');
        return;
      }
      if (matchesKeybinding('fc-ed:italic', e, kb)) {
        e.preventDefault();
        applyCmd('italic');
        return;
      }
      if (matchesKeybinding('fc-ed:underline', e, kb)) {
        e.preventDefault();
        applyCmd('underline');
        return;
      }
      if (matchesKeybinding('fc-ed:latex', e, kb)) {
        e.preventDefault();
        onRequestLatex?.();
        return;
      }
      if (matchesKeybinding('fc-ed:ol', e, kb)) {
        e.preventDefault();
        applyCmd('insertOrderedList');
        return;
      }
      if (matchesKeybinding('fc-ed:ul', e, kb)) {
        e.preventDefault();
        applyCmd('insertUnorderedList');
        return;
      }
      const exactCloze = allowCloze && matchesKeybinding('fc-ed:cloze', e, kb);
      const altSameCloze =
        allowCloze &&
        !exactCloze &&
        e.altKey &&
        matchesKeybinding(
          'fc-ed:cloze',
          { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: false },
          kb,
        );
      if (exactCloze || altSameCloze) {
        e.preventDefault();
        wrapCloze(altSameCloze);
      }
    }
  };

  return (
    <div className="fc-field-wrap">
      <div className="fc-field-head">
        <label>{label}</label>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          const dataUrl = await compressImageBlobToDataUrl(file);
          if (dataUrl) insertImageDataUrl(dataUrl);
        }}
      />
      <div className={`fc-rich-box${resizingHeight ? ' resizing' : ''}`}>
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          className={`fc-rich fc-rich-input${compact ? ' compact' : ''}`}
          style={customHeight !== null ? { height: customHeight, maxHeight: 'none' } : undefined}
          data-placeholder={placeholder}
          onInput={(e) => {
            const el = ref.current;
            if (el) {
              const inputType = (e.nativeEvent as InputEvent | undefined)?.inputType || '';
              const forceNew =
                inputType === 'insertParagraph' ||
                inputType === 'insertLineBreak' ||
                inputType === 'deleteByCut' ||
                inputType === 'insertFromPaste' ||
                inputType === 'insertFromDrop';
              undoRef.current.recordTyping(el.innerHTML, captureSelectionOffsets(el), Date.now(), forceNew);
            }
            sync();
            refreshFmtState();
          }}
          onFocus={() => {
            onFocusField?.();
            const next = computeFmtState();
            lastFmtRef.current = next;
            onFmtChange?.(next);
          }}
          onBlur={() => {
            sync();
          }}
          onKeyUp={refreshFmtState}
          onMouseUp={refreshFmtState}
          onKeyDown={onKeyDown}
          onPaste={async (e) => {
            const items = Array.from(e.clipboardData?.items || []);
            const imgItem = items.find((it) => it.type.startsWith('image/'));
            if (imgItem) {
              e.preventDefault();
              const blob = imgItem.getAsFile();
              if (!blob) return;
              const dataUrl = await compressImageBlobToDataUrl(blob);
              if (dataUrl) insertImageDataUrl(dataUrl);
              return;
            }
            e.preventDefault();
            const html = e.clipboardData.getData('text/html');
            const text = e.clipboardData.getData('text/plain');
            runAtomicEdit(() => {
              if (html && /<(b|strong|i|em|u|code|ul|ol|li|sup|sub|blockquote|table|hr|img)\b/i.test(html)) {
                document.execCommand('insertHTML', false, sanitizeFlashcardHtml(html));
              } else {
                document.execCommand('insertText', false, text);
              }
            });
          }}
        />
        <div
          className="fc-rich-resizer"
          onMouseDown={startHeightResize}
          onDoubleClick={() => setCustomHeight(null)}
          title="Arraste para aumentar ou diminuir o campo (duplo clique para restaurar)"
          aria-hidden="true"
        />
      </div>
      <FlashcardImageResizer
        containerRef={ref}
        clipRef={ref}
        zIndex={47}
        onCommitSize={(img, widthPct) => {
          runAtomicEdit(() => {
            if (widthPct === null) {
              img.removeAttribute('style');
            } else {
              img.setAttribute('style', `width: ${clampFlashcardImageWidth(widthPct)}%`);
            }
          });
        }}
        onDeleteImage={(img) => {
          runAtomicEdit(() => {
            img.remove();
          });
        }}
      />
    </div>
  );
});

const LATEX_QUICK_SNIPPETS: { label: string; tex: string; title: string }[] = [
  { label: 'a/b', tex: '\\frac{}{}', title: 'Fração' },
  { label: 'xⁿ', tex: '^{}', title: 'Expoente' },
  { label: 'xₙ', tex: '_{}', title: 'Índice' },
  { label: '√x', tex: '\\sqrt{}', title: 'Raiz quadrada' },
  { label: '∑', tex: '\\sum_{}^{}', title: 'Somatório' },
  { label: '∫', tex: '\\int_{}^{}', title: 'Integral' },
  { label: 'Quím', tex: '\\ce{}', title: 'Fórmula química (mhchem)' },
  { label: '×', tex: '\\times ', title: 'Multiplicação' },
  { label: '·', tex: '\\cdot ', title: 'Produto' },
  { label: '≤', tex: '\\leq ', title: 'Menor ou igual' },
  { label: '≥', tex: '\\geq ', title: 'Maior ou igual' },
  { label: '≠', tex: '\\neq ', title: 'Diferente' },
  { label: '→', tex: '\\rightarrow ', title: 'Seta' },
  { label: 'α', tex: '\\alpha ', title: 'Alfa' },
  { label: 'Δ', tex: '\\Delta ', title: 'Delta' },
  { label: 'π', tex: '\\pi ', title: 'Pi' },
];

const FIELD_LABELS: Record<EditorFieldKey, string> = {
  front: 'Frente',
  back: 'Verso',
  extra: 'Observações',
};

// =============================================================================
// Painel Lateral Direito de Criação / Edição
// (altura total do app, largura ajustável, animação fluida e uso sobre qualquer aba)
// =============================================================================

const FC_DRAWER_WIDTH_KEY = 'vertice-fc-drawer-width-v1';
const FC_MIN_W = 360;
const FC_DEFAULT_W = 500;
const FC_MAX_W = 820;
const APP_SIDEBAR_W = 232;
const MIN_MAIN_STAGE_W = 340;

function clampFcDrawerWidth(w: number): number {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const avail = Math.max(320, vw - APP_SIDEBAR_W);
  const maxAllowed = avail > FC_MIN_W + MIN_MAIN_STAGE_W
    ? Math.min(FC_MAX_W, avail - MIN_MAIN_STAGE_W)
    : Math.max(320, Math.min(FC_MAX_W, Math.round(avail * 0.54)));
  const minAllowed = Math.min(FC_MIN_W, maxAllowed);
  return Math.round(Math.max(minAllowed, Math.min(w, maxAllowed)));
}

function loadFcDrawerWidth(): number {
  try {
    const raw = localStorage.getItem(FC_DRAWER_WIDTH_KEY);
    if (raw) {
      const n = Number(raw);
      if (Number.isFinite(n) && n > 200) return clampFcDrawerWidth(n);
    }
  } catch {}
  return clampFcDrawerWidth(FC_DEFAULT_W);
}

function saveFcDrawerWidth(w: number) {
  try {
    localStorage.setItem(FC_DRAWER_WIDTH_KEY, String(Math.round(w)));
  } catch {}
}

function resolveDefaultStudyTarget(draft: FlashcardDraft): { subjectId: string; topicId: string } {
  if (draft.editCard) {
    return {
      subjectId: draft.editCard.subjectId ?? '',
      topicId: draft.editCard.topicId ?? '',
    };
  }
  const st = useStore.getState();
  const subjects = st.data.subjects;
  const pickValidTopic = (sid: string, tid?: string): string => {
    if (!sid || !tid) return '';
    const subj = subjects.find((s) => s.id === sid);
    return subj?.topics.some((t) => t.id === tid) ? tid : '';
  };

  let sid = draft.subjectId && subjects.some((s) => s.id === draft.subjectId) ? draft.subjectId : '';
  let tid = pickValidTopic(sid, draft.topicId);
  if (sid && tid) return { subjectId: sid, topicId: tid };

  if (!sid) {
    if (st.view === 'edital' && st.subjectId && subjects.some((s) => s.id === st.subjectId)) {
      sid = st.subjectId;
      tid = pickValidTopic(sid, st.topicId ?? undefined);
    } else if (st.view === 'pdf') {
      if (st.materialsTab === 'resumos' && st.summaryOpen) {
        const sum = (st.data.summaries || []).find((s) => s.id === st.summaryOpen);
        const ctx = resolveSummaryStudyContext(sum, subjects);
        sid = ctx.subjectId || '';
        tid = pickValidTopic(sid, ctx.topicId);
      } else if (st.materialsTab === 'arquivos' && st.pdfOpen) {
        const doc = (st.data.pdfs || []).find((p) => p.id === st.pdfOpen);
        const ctx = resolvePdfStudyContext(doc, subjects);
        sid = ctx.subjectId || '';
        tid = pickValidTopic(sid, ctx.topicId);
      }
    } else if (st.view === 'web') {
      const webCtx = getWebStudyContext();
      if (webCtx.subjectId && subjects.some((s) => s.id === webCtx.subjectId)) {
        sid = webCtx.subjectId;
        tid = pickValidTopic(sid, webCtx.topicId);
      }
    } else if (st.view === 'redacoes') {
      const essaySubjId = resolveEssaySubjectId(subjects);
      if (essaySubjId) sid = essaySubjId;
    }
  }

  if ((!sid || !tid) && draft.source) {
    const srcCtx = detectStudyContextFromWebSignals(
      { title: draft.source.title, url: draft.source.url },
      subjects,
      sid || undefined,
    );
    if (!sid && srcCtx.subjectId && subjects.some((s) => s.id === srcCtx.subjectId)) {
      sid = srcCtx.subjectId;
    }
    if (sid && !tid && srcCtx.topicId) {
      tid = pickValidTopic(sid, srcCtx.topicId);
    }
  }

  if (!sid && st.timer.subjectId && st.timer.subjectId !== ANKI_SUBJECT_ID) {
    if (subjects.some((s) => s.id === st.timer.subjectId)) {
      sid = st.timer.subjectId;
    }
  }

  if (sid && !tid && st.view === 'web') {
    const webCtx = getWebStudyContext();
    if (webCtx.subjectId === sid && webCtx.topicId) {
      tid = pickValidTopic(sid, webCtx.topicId);
    }
  }

  return { subjectId: sid, topicId: pickValidTopic(sid, tid) };
}

export function FlashcardEditorModal({
  draft,
  closing = false,
  focusSeq = 0,
  onClose,
}: {
  draft: FlashcardDraft | ActiveFlashcardDraft;
  closing?: boolean;
  focusSeq?: number;
  onClose: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const allFlashcards = useStore((s) => s.data.flashcards);
  const theme = useStore((s) => s.data.settings.theme) || 'dark';
  const fcSettings = resolveFlashcardSettings(useStore((s) => s.data.settings.flashcards));
  const { addFlashcard, updateFlashcard, notify } = useStore.getState();
  const isMobile = useIsMobile();

  const draftId = 'id' in draft ? draft.id : 0;
  const editing = draft.editCard;
  const [kind, setKind] = useState<FlashcardKind>(editing?.kind ?? draft.kind ?? 'basic');
  const [front, setFront] = useState(editing?.front ?? draft.front ?? '');
  const [back, setBack] = useState(editing?.back ?? draft.back ?? '');
  const [extra, setExtra] = useState(editing?.extra ?? draft.extra ?? '');
  const [occlusion, setOcclusion] = useState<FlashcardOcclusion | null>(
    editing?.occlusion ?? draft.occlusion ?? null,
  );
  const initialTarget = useMemo(() => resolveDefaultStudyTarget(draft), // eslint-disable-next-line react-hooks/exhaustive-deps
    []);
  const initialAutoMeta = useMemo(() => {
    const rawTags = (editing?.tags ?? draft.tags ?? []).join('; ');
    const auto = buildAutoContextTag(initialTarget.subjectId, initialTarget.topicId, subjects);
    if (editing) {
      return {
        autoRef: hasMatchingAutoTag(rawTags, auto) ? auto : '',
        tags: rawTags,
      };
    }
    return {
      autoRef: auto,
      tags: syncTagTextWithStudyTarget(rawTags, '', auto, true),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [subjectId, setSubjectId] = useState(initialTarget.subjectId);
  const [topicId, setTopicId] = useState(initialTarget.topicId);
  const lastAutoTagRef = useRef<string>(initialAutoMeta.autoRef);
  const [tagsText, setTagsText] = useState(initialAutoMeta.tags);
  const [tagsFocused, setTagsFocused] = useState(false);
  const [tagsCaret, setTagsCaret] = useState(0);
  const [tagSugIdx, setTagSugIdx] = useState(0);
  const tagsInputRef = useRef<HTMLInputElement>(null);
  const [tagsPopRect, setTagsPopRect] = useState<{ left: number; top: number; width: number; openUp: boolean } | null>(null);
  const [keepOpen, setKeepOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [snipHidden, setSnipHidden] = useState(false);

  // Barra única de formatação aplicada ao campo em edição + editor LaTeX
  const [activeField, setActiveField] = useState<EditorFieldKey>('front');
  const [toolbarFmt, setToolbarFmt] = useState<RichFmtState>(EMPTY_FMT_STATE);
  const frontFieldRef = useRef<RichFieldHandle>(null);
  const backFieldRef = useRef<RichFieldHandle>(null);
  const extraFieldRef = useRef<RichFieldHandle>(null);
  const tableBtnRef = useRef<HTMLButtonElement>(null);
  const tablePopRef = useRef<HTMLDivElement>(null);
  const savedTableRangeRef = useRef<Range | null>(null);
  const [tablePicker, setTablePicker] = useState<{ left: number; top: number } | null>(null);
  const [tableHover, setTableHover] = useState<{ rows: number; cols: number }>({ rows: 2, cols: 2 });
  const [tableWithHeader, setTableWithHeader] = useState(true);

  const latexBtnRef = useRef<HTMLButtonElement>(null);
  const latexPopRef = useRef<HTMLDivElement>(null);
  const latexInputRef = useRef<HTMLTextAreaElement>(null);
  const savedLatexRangeRef = useRef<Range | null>(null);
  const [latexEditor, setLatexEditor] = useState<{
    left: number;
    top: number;
    target: EditorFieldKey;
    isEdit: boolean;
  } | null>(null);
  const [latexTex, setLatexTex] = useState('');
  const [latexMode, setLatexMode] = useState<'inline' | 'block'>('inline');

  // Estado do painel lateral direito (largura ajustável + expandir)
  const [drawerWidth, setDrawerWidth] = useState<number>(() => loadFcDrawerWidth());
  const [expanded, setExpanded] = useState(false);
  const [widthAnim, setWidthAnim] = useState(false);
  const [resizing, setResizing] = useState(false);

  const layout = useFcDrawerLayout();
  const widgetRef = useRef<HTMLDivElement>(null);
  const drawerBodyRef = useRef<HTMLDivElement>(null);
  const widthRef = useRef<number>(drawerWidth);
  const renderedWidthRef = useRef<number>(drawerWidth);
  const prevWidthRef = useRef<number | null>(null);
  const widthTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDraftIdRef = useRef<number>(draftId);
  const editorCtxMenu = useMenu();
  widthRef.current = drawerWidth;
  const effectiveWidth = layout.editorActive ? layout.editorWidth : renderedWidthRef.current;
  if (layout.editorActive) renderedWidthRef.current = layout.editorWidth;

  // Quando um novo rascunho/edição chega com o painel já aberto, atualiza os campos
  useEffect(() => {
    if (draftId === lastDraftIdRef.current) return;
    lastDraftIdRef.current = draftId;
    const latestSubjects = useStore.getState().data.subjects;
    const nextEdit = draft.editCard;
    const nextTarget = resolveDefaultStudyTarget(draft);
    const nextAuto = buildAutoContextTag(nextTarget.subjectId, nextTarget.topicId, latestSubjects);
    const nextRawTags = (nextEdit?.tags ?? draft.tags ?? []).join('; ');
    setKind(nextEdit?.kind ?? draft.kind ?? 'basic');
    setFront(nextEdit?.front ?? draft.front ?? '');
    setBack(nextEdit?.back ?? draft.back ?? '');
    setExtra(nextEdit?.extra ?? draft.extra ?? '');
    setOcclusion(nextEdit?.occlusion ?? draft.occlusion ?? null);
    setSubjectId(nextTarget.subjectId);
    setTopicId(nextTarget.topicId);
    if (nextEdit) {
      lastAutoTagRef.current = hasMatchingAutoTag(nextRawTags, nextAuto) ? nextAuto : '';
      setTagsText(nextRawTags);
    } else {
      lastAutoTagRef.current = nextAuto;
      setTagsText(syncTagTextWithStudyTarget(nextRawTags, '', nextAuto, true));
    }
    setTagsFocused(false);
    setTagSugIdx(0);
    setActiveField('front');
    setToolbarFmt(EMPTY_FMT_STATE);
    setTablePicker(null);
    setLatexEditor(null);
    setFormKey((k) => k + 1);
  }, [draftId, draft]);

  // Ao chamar openFlashcardModal() novamente: foca o campo frontal na criação,
  // e o contêiner da gaveta na edição para que a tecla E possa fechar sem digitar no texto
  useEffect(() => {
    if (focusSeq > 0) {
      requestAnimationFrame(() => {
        if (editing || kind === 'occlusion') widgetRef.current?.focus({ preventScroll: true });
        else frontFieldRef.current?.focus();
      });
    }
  }, [focusSeq, editing, kind]);

  const resolvedField: EditorFieldKey =
    (kind === 'cloze' || kind === 'occlusion') && activeField === 'back' ? 'front' : activeField;
  const getFieldHandle = (key: EditorFieldKey = resolvedField): RichFieldHandle | null => {
    if (key === 'front') return frontFieldRef.current;
    if (key === 'back') return backFieldRef.current;
    return extraFieldRef.current;
  };

  useEffect(() => {
    const h = getFieldHandle(resolvedField);
    if (h) setToolbarFmt(h.getFmtState());
    else setToolbarFmt(EMPTY_FMT_STATE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedField, kind]);

  // Fecha o seletor de grade de tabela ao clicar fora ou apertar Esc
  useEffect(() => {
    if (!tablePicker) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (tablePopRef.current?.contains(target) || tableBtnRef.current?.contains(target)) return;
      setTablePicker(null);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setTablePicker(null);
      }
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [tablePicker]);

  // Fecha o editor de LaTeX ao clicar fora ou apertar Esc e foca o campo de fórmula ao abrir
  useEffect(() => {
    if (!latexEditor) return;
    setTimeout(() => latexInputRef.current?.focus(), 20);
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (latexPopRef.current?.contains(target) || latexBtnRef.current?.contains(target)) return;
      setLatexEditor(null);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLatexEditor(null);
      }
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [latexEditor]);

  // Mantém a largura do painel dentro da janela ao redimensionar
  useEffect(() => {
    const onResize = () => setDrawerWidth((cur) => clampFcDrawerWidth(cur));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => () => {
    if (widthTimerRef.current) clearTimeout(widthTimerRef.current);
  }, []);

  // Evita conflito com regiões arrastáveis da janela do Electron durante resize
  useEffect(() => {
    document.documentElement.classList.toggle('tasks-dragging', resizing);
    return () => {
      document.documentElement.classList.remove('tasks-dragging');
    };
  }, [resizing]);

  // Ajusta o layout principal para que a barra lateral nunca fique por cima do card
  useLayoutEffect(() => {
    const active = !closing && !snipHidden;
    setFcDrawerLayout('editor', active, drawerWidth, resizing);
  }, [closing, snipHidden, drawerWidth, resizing]);

  useLayoutEffect(() => () => {
    clearFcDrawerLayout('editor');
  }, []);

  const selectedSubject = useMemo(() => subjects.find((s) => s.id === subjectId), [subjects, subjectId]);
  const colorVars = useMemo(() => flashcardColorVars(fcSettings, theme) as CSSProperties, [fcSettings, theme]);
  const clozeIndices = useMemo(() => (kind === 'cloze' ? extractClozeIndices(front) : []), [kind, front]);
  const occlusionGroups = useMemo(() => (kind === 'occlusion' ? extractOcclusionGroups(occlusion) : []), [kind, occlusion]);
  const confirmedRemovedClozesRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    confirmedRemovedClozesRef.current = new Set();
  }, [draftId, editing?.clozeIndex]);

  const switchKind = (nextKind: FlashcardKind) => {
    if (nextKind === 'occlusion' && !occlusion) {
      const m = front.match(/<img\b[^>]*\bsrc\s*=\s*(?:"(data:image\/[^"]+)"|'(data:image\/[^']+)')[^>]*>/i);
      const src = m?.[1] ?? m?.[2];
      const matchedTag = m?.[0];
      if (matchedTag && src) {
        setOcclusion({ image: src, mode: 'hide-all', masks: [] });
        setFront((prev) =>
          prev
            .replace(matchedTag, '')
            .replace(/^(?:<br\s*\/?>|\s)+|(?:<br\s*\/?>|\s)+$/gi, ''),
        );
      }
    }
    setKind(nextKind);
  };

  // Permite colar uma imagem direto da área de transferência (Ctrl+V) no modo Oclusão de imagem
  useEffect(() => {
    if (closing || snipHidden || kind !== 'occlusion') return;
    const onPaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        occlusion?.image &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((it) => it.kind === 'file' && it.type.startsWith('image/'));
      if (!imgItem) return;
      const blob = imgItem.getAsFile();
      if (!blob) return;
      e.preventDefault();
      e.stopPropagation();
      const dataUrl = await compressImageBlobToDataUrl(blob, 1600);
      if (!dataUrl) {
        notify('Não foi possível ler a imagem da área de transferência.');
        return;
      }
      setOcclusion((prev) => ({
        image: dataUrl,
        mode: prev?.mode ?? 'hide-all',
        masks: [],
      }));
    };
    window.addEventListener('paste', onPaste, true);
    return () => window.removeEventListener('paste', onPaste, true);
  }, [closing, snipHidden, kind, occlusion?.image, notify]);

  const stripClozeIndex = async (idx: number) => {
    const terms = extractClozeTerms(front, idx);
    const snippet = terms.length
      ? ` (“${terms.join(' · ').slice(0, 64)}${terms.join(' · ').length > 64 ? '…' : ''}”)`
      : '';
    const remaining = clozeIndices.filter((n) => n !== idx).length;
    const text = remaining > 0
      ? editing
        ? `O cartão c${idx}${snippet} será excluído ao salvar, mantendo o texto normal e ${remaining === 1 ? 'a outra omissão' : `as outras ${remaining} omissões`}.`
        : `A omissão c${idx}${snippet} será retirada, mantendo o texto normal e ${remaining === 1 ? 'a outra omissão' : `as outras ${remaining} omissões`}.`
      : `A omissão c${idx}${snippet} será retirada e o texto continuará normal.`;

    const ok = await ask(`Excluir apenas a omissão c${idx}?`, {
      text,
      action: `Excluir c${idx}`,
      danger: true,
    });
    if (!ok) return;
    confirmedRemovedClozesRef.current.add(idx);
    setFront((prev) => removeClozeIndexFromHtml(prev, idx));
  };

  const stripOcclusionGroup = async (grp: number) => {
    if (!occlusion) return;
    const remaining = occlusionGroups.filter((n) => n !== grp).length;
    const ok = await ask(`Excluir apenas o grupo #${grp}?`, {
      text: remaining > 0
        ? `As máscaras do grupo #${grp} serão removidas, mantendo ${remaining === 1 ? 'o outro grupo' : `os outros ${remaining} grupos`}.`
        : `As máscaras do grupo #${grp} serão removidas da imagem.`,
      action: `Excluir #${grp}`,
      danger: true,
    });
    if (!ok) return;
    confirmedRemovedClozesRef.current.add(grp);
    setOcclusion((prev) => (prev ? removeOcclusionGroupFromData(prev, grp) : prev));
  };

  const applyStudyTargetChange = (nextSubjectId: string, nextTopicId: string) => {
    const prevAuto = lastAutoTagRef.current;
    const nextAuto = buildAutoContextTag(nextSubjectId, nextTopicId, subjects);
    setSubjectId(nextSubjectId);
    setTopicId(nextTopicId);
    lastAutoTagRef.current = nextAuto;
    setTagsText((cur) => syncTagTextWithStudyTarget(cur, prevAuto, nextAuto, !editing));
  };

  const currentTags = useMemo(() => parseTagInput(tagsText), [tagsText]);
  const parsedTags = () => currentTags;

  const isEditorDirty = () =>
    editing
      ? front !== (editing.front || '') ||
        back !== (editing.back || '') ||
        extra !== (editing.extra || '') ||
        subjectId !== (editing.subjectId || '') ||
        topicId !== (editing.topicId || '') ||
        tagsText.trim() !== (editing.tags || []).join('; ').trim()
      : hasFlashcardContent(front) ||
        hasFlashcardContent(back) ||
        hasFlashcardContent(extra) ||
        Boolean(occlusion?.image);

  const confirmDiscardIfDirty = async (title: string, action: string) => {
    if (!isEditorDirty()) return true;
    return ask(title, {
      text: 'As alterações não salvas do card atual serão descartadas.',
      action,
      danger: true,
    });
  };

  const handleEditPeerCard = async (card: Flashcard) => {
    const ok = await confirmDiscardIfDirty('Abrir outro card para edição?', 'Abrir card');
    if (!ok) return;
    openFlashcardModal({ editCard: card });
  };

  const tagCatalog = useMemo(() => {
    const counts = new Map<string, number>();
    const subjectCounts = new Map<string, number>();
    const labels = new Map<string, string>();
    const fcList = allFlashcards || [];
    for (let i = 0; i < fcList.length; i++) {
      const c = fcList[i];
      for (const raw of c.tags || []) {
        const clean = raw.trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (!labels.has(key)) labels.set(key, clean);
        counts.set(key, (counts.get(key) || 0) + 1);
        if (subjectId && c.subjectId === subjectId) {
          subjectCounts.set(key, (subjectCounts.get(key) || 0) + 1);
        }
      }
    }
    return Array.from(labels.entries()).map(([key, tag]) => ({
      tag,
      norm: normDetect(tag),
      lower: key,
      count: counts.get(key) || 0,
      sameSubj: subjectCounts.get(key) || 0,
    }));
  }, [allFlashcards, subjectId]);

  const activeTagSegment = useMemo(() => {
    const pos = Math.max(0, Math.min(tagsText.length, tagsCaret));
    const before = tagsText.slice(0, pos);
    const after = tagsText.slice(pos);
    const prevSep = before.lastIndexOf(';');
    const start = prevSep + 1;
    const nextSemi = after.indexOf(';');
    const end = nextSemi === -1 ? tagsText.length : pos + nextSemi;
    const query = tagsText.slice(start, end).trim();

    const existingSet = new Set<string>();
    const otherText = `${tagsText.slice(0, start)};${tagsText.slice(end)}`;
    for (const part of otherText.split(/;+/)) {
      const p = part.trim().toLowerCase();
      if (p) existingSet.add(p);
    }
    return { start, end, query, existingSet };
  }, [tagsText, tagsCaret]);

  const tagSuggestions = useMemo(() => {
    if (!tagsFocused) return [];
    const qRaw = activeTagSegment.query;
    const qNorm = normDetect(qRaw);
    if (!qNorm) return [];
    const qLower = qRaw.toLowerCase();
    return tagCatalog
      .filter(
        (item) =>
          !activeTagSegment.existingSet.has(item.lower) &&
          item.tag !== qRaw &&
          (item.norm.includes(qNorm) || item.lower.includes(qLower)),
      )
      .sort((a, b) => {
        const aPref = a.norm.startsWith(qNorm) ? 0 : 1;
        const bPref = b.norm.startsWith(qNorm) ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;
        const aExactSub = a.sameSubj > 0 ? 0 : 1;
        const bExactSub = b.sameSubj > 0 ? 0 : 1;
        if (aExactSub !== bExactSub) return aExactSub - bExactSub;
        if (b.count !== a.count) return b.count - a.count;
        return a.tag.localeCompare(b.tag, 'pt-BR', { sensitivity: 'base' });
      })
      .slice(0, 8);
  }, [tagsFocused, activeTagSegment, tagCatalog]);

  useEffect(() => {
    setTagSugIdx((idx) => (tagSuggestions.length ? Math.min(idx, tagSuggestions.length - 1) : 0));
  }, [tagSuggestions.length]);

  useEffect(() => {
    if (!tagsFocused || tagSuggestions.length === 0) {
      setTagsPopRect(null);
      return;
    }
    const updatePos = () => {
      const inp = tagsInputRef.current;
      if (!inp) return;
      const r = inp.getBoundingClientRect();
      const bodyEl = drawerBodyRef.current;
      if (bodyEl) {
        const br = bodyEl.getBoundingClientRect();
        if (r.bottom < br.top + 8 || r.top > br.bottom - 8) {
          setTagsPopRect(null);
          return;
        }
      }
      const spaceBelow = window.innerHeight - r.bottom;
      const openUp = spaceBelow < 170 && r.top > spaceBelow;
      setTagsPopRect({
        left: r.left,
        top: openUp ? r.top - 4 : r.bottom + 4,
        width: r.width,
        openUp,
      });
    };
    updatePos();
    const bodyEl = drawerBodyRef.current;
    window.addEventListener('resize', updatePos);
    bodyEl?.addEventListener('scroll', updatePos, { passive: true });
    return () => {
      window.removeEventListener('resize', updatePos);
      bodyEl?.removeEventListener('scroll', updatePos);
    };
  }, [tagsFocused, tagSuggestions.length, tagsText, drawerWidth]);

  const applyTagSuggestion = (tag: string) => {
    const { start, end } = activeTagSegment;
    const before = tagsText.slice(0, start);
    const after = tagsText.slice(end);
    const leadSpace = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
    const hasAfterTags = after.replace(/^[;\s]+/, '').length > 0;
    const inserted = `${leadSpace}${tag}${hasAfterTags ? '' : '; '}`;
    const nextText = `${before}${inserted}${after}`;
    const nextCaret = before.length + inserted.length;
    setTagsText(nextText);
    setTagsCaret(nextCaret);
    setTagSugIdx(0);
    requestAnimationFrame(() => {
      const inp = tagsInputRef.current;
      if (inp) {
        inp.focus();
        inp.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const canSave = useMemo(() => {
    if (kind === 'occlusion') return Boolean(occlusion?.image && occlusionGroups.length > 0);
    const hasFront = hasFlashcardContent(front);
    if (!hasFront) return false;
    if (kind === 'cloze') return clozeIndices.length > 0;
    return hasFlashcardContent(back);
  }, [front, back, kind, clozeIndices.length, occlusion?.image, occlusionGroups.length]);

  const snipIntoOcclusion = () => {
    setSnipHidden(true);
    startScreenSnip({
      hint: 'Arraste para recortar a imagem de oclusão',
      onCaptured: (dataUrl) => {
        setOcclusion((prev) => ({
          image: dataUrl,
          mode: prev?.mode ?? 'hide-all',
          masks: [],
        }));
        setSnipHidden(false);
      },
      onCancel: () => setSnipHidden(false),
    });
  };

  const snipIntoField = (target: 'front' | 'back' | 'extra') => {
    setSnipHidden(true);
    const labelMap = { front: 'a Frente', back: 'o Verso', extra: 'a Observação' };
    startScreenSnip({
      hint: `Arraste para recortar a imagem para ${labelMap[target]} do flashcard`,
      onCaptured: (dataUrl) => {
        const imgHtml = flashcardImageHtml(dataUrl, 'Print');
        if (imgHtml) {
          const append = (prev: string) => (prev.trim() ? `${prev}<br>${imgHtml}` : imgHtml);
          if (target === 'front') setFront(append);
          else if (target === 'back') setBack(append);
          else setExtra(append);
        }
        setSnipHidden(false);
      },
      onCancel: () => setSnipHidden(false),
    });
  };

  const keybindings = useStore((s) => s.data.settings.keybindings);

  // Atalhos de teclado do editor (Esc, fechar, salvar, print, citação, tabela, alternar tipo)
  useEffect(() => {
    if (closing || snipHidden) return;
    const onWinKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.kb-row.recording, .kb-capture-pad.recording')) return;
      const targetEl = e.target as HTMLElement | null;
      const insideSearchDrawer = Boolean(targetEl?.closest?.('.fc-search-drawer'));
      if (e.key === 'Escape') {
        if (useStore.getState().flashcardSearch) return;
        if (tablePicker || latexEditor) return;
        if (tagsFocused && tagSuggestions.length > 0) return;
        if (hasOpenBlockingOverlay() || hasOpenBlockingPopup()) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (hasOpenBlockingOverlay() || hasOpenBlockingPopup()) return;
      const kb = useStore.getState().data.settings.keybindings;
      const typing = isTextInputTarget(e.target);
      const hasMod = Boolean(e.ctrlKey || e.metaKey || e.altKey);
      const isFn = /^F([1-9]|1[0-2])$/i.test(e.key);
      if (insideSearchDrawer && !hasMod && !isFn) return;

      if ((!typing || hasMod || isFn) && matchesKeybinding('fc-ed:save', e, kb)) {
        e.preventDefault();
        e.stopPropagation();
        void handleSave();
        return;
      }
      if (!typing || hasMod || isFn) {
        if (matchesKeybinding('fc-ed:snip', e, kb)) {
          e.preventDefault();
          e.stopPropagation();
          if (kind === 'occlusion') snipIntoOcclusion();
          else snipIntoField(resolvedField);
          return;
        }
        if (matchesKeybinding('fc-ed:quote', e, kb)) {
          e.preventDefault();
          e.stopPropagation();
          getFieldHandle()?.toggleBlockquote();
          return;
        }
        if (matchesKeybinding('fc-ed:hr', e, kb)) {
          e.preventDefault();
          e.stopPropagation();
          getFieldHandle()?.insertDivider();
          return;
        }
        if (matchesKeybinding('fc-ed:table', e, kb)) {
          e.preventDefault();
          e.stopPropagation();
          toggleTablePicker();
          return;
        }
        if (!editing && matchesKeybinding('fc-ed:toggle-kind', e, kb)) {
          e.preventDefault();
          e.stopPropagation();
          switchKind(kind === 'basic' ? 'cloze' : kind === 'cloze' ? 'occlusion' : 'basic');
          return;
        }
      }
      if (!typing && !insideSearchDrawer && !tablePicker && !latexEditor && matchesKeybinding('fc-ed:close', e, kb)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onWinKey);
    return () => window.removeEventListener('keydown', onWinKey);
  }, [closing, snipHidden, tablePicker, latexEditor, tagsFocused, tagSuggestions.length, onClose, resolvedField, editing, kind]);

  const latexPreviewHtml = useMemo(() => {
    const clean = latexTex.trim();
    if (!clean) return '';
    return renderFlashcardHtml(latexMode === 'block' ? `\\[${clean}\\]` : `\\(${clean}\\)`);
  }, [latexTex, latexMode]);

  if (snipHidden) return null;

  const startWidthResize = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const initW = renderedWidthRef.current || widthRef.current;
    let latestW = initW;
    setExpanded(false);
    setResizing(true);

    const onMove = (ev: MouseEvent) => {
      const dx = startX - ev.clientX;
      latestW = clampFcDrawerWidth(initW + dx);
      setDrawerWidth(latestW);
    };

    const onUp = () => {
      setResizing(false);
      saveFcDrawerWidth(renderedWidthRef.current || latestW);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  const toggleExpand = () => {
    const vw = window.innerWidth;
    const curW = widthRef.current;

    if (widthTimerRef.current) clearTimeout(widthTimerRef.current);
    setWidthAnim(true);
    widthTimerRef.current = setTimeout(() => {
      widthTimerRef.current = null;
      setWidthAnim(false);
    }, 260);

    if (!expanded) {
      prevWidthRef.current = curW;
      const targetW = clampFcDrawerWidth(Math.max(660, Math.round((vw - APP_SIDEBAR_W) * 0.58)));
      setDrawerWidth(targetW);
      setExpanded(true);
    } else {
      const restore = clampFcDrawerWidth(prevWidthRef.current || FC_DEFAULT_W);
      setDrawerWidth(restore);
      saveFcDrawerWidth(restore);
      setExpanded(false);
    }
  };

  const handleSave = async () => {
    if (!canSave) {
      if (kind === 'occlusion') {
        notify(
          !occlusion?.image
            ? 'Adicione uma imagem para criar a oclusão.'
            : 'Desenhe ao menos uma máscara sobre a imagem.',
        );
        return;
      }
      const clozeKey = getBindingLabel('fc-ed:cloze', keybindings);
      notify(
        kind === 'cloze'
          ? (clozeKey ? `Marque ao menos uma omissão Cloze (${clozeKey}).` : 'Marque ao menos uma omissão Cloze ({{c1::...}}).')
          : 'Preencha a frente e o verso do flashcard.',
      );
      return;
    }
    const tags = parsedTags();
    if (editing) {
      if (editing.kind === 'cloze' && kind === 'cloze') {
        const origIndices = extractClozeIndices(editing.front);
        const unconfirmedRemoved = origIndices.filter(
          (idx) => !clozeIndices.includes(idx) && !confirmedRemovedClozesRef.current.has(idx),
        );
        if (unconfirmedRemoved.length > 0 && origIndices.length > 1) {
          const listLabel = unconfirmedRemoved.map((n) => `c${n}`).join(', ');
          const single = unconfirmedRemoved.length === 1;
          const ok = await ask(
            single ? `Excluir a omissão ${listLabel} ao salvar?` : `Excluir as omissões ${listLabel} ao salvar?`,
            {
              text: single
                ? `O cartão ${listLabel} não está mais no texto e será removido permanentemente, mantendo os demais cartões.`
                : `Os cartões ${listLabel} não estão mais no texto e serão removidos permanentemente, mantendo os demais cartões.`,
              action: single ? `Excluir ${listLabel}` : 'Salvar e excluir',
              danger: true,
            },
          );
          if (!ok) return;
        }
      } else if (editing.kind === 'occlusion' && kind === 'occlusion') {
        const origGroups = extractOcclusionGroups(editing.occlusion);
        const unconfirmedRemoved = origGroups.filter(
          (grp) => !occlusionGroups.includes(grp) && !confirmedRemovedClozesRef.current.has(grp),
        );
        if (unconfirmedRemoved.length > 0 && origGroups.length > 1) {
          const listLabel = unconfirmedRemoved.map((n) => `#${n}`).join(', ');
          const single = unconfirmedRemoved.length === 1;
          const ok = await ask(
            single ? `Excluir o grupo ${listLabel} ao salvar?` : `Excluir os grupos ${listLabel} ao salvar?`,
            {
              text: single
                ? `O cartão do grupo ${listLabel} não está mais na imagem e será removido permanentemente, mantendo os demais.`
                : `Os cartões dos grupos ${listLabel} não estão mais na imagem e serão removidos permanentemente, mantendo os demais.`,
              action: single ? `Excluir ${listLabel}` : 'Salvar e excluir',
              danger: true,
            },
          );
          if (!ok) return;
        }
      }
      updateFlashcard(editing.id, {
        kind,
        front,
        back: kind === 'basic' ? back : '',
        extra: extra || undefined,
        occlusion: kind === 'occlusion' ? (occlusion ?? undefined) : undefined,
        subjectId: subjectId || undefined,
        topicId: topicId || undefined,
        tags,
      });
      notify('Flashcard atualizado.');
      onClose();
      return;
    }

    const ids = addFlashcard({
      kind,
      front,
      back: kind === 'basic' ? back : '',
      extra: extra || undefined,
      occlusion: kind === 'occlusion' ? (occlusion ?? undefined) : undefined,
      subjectId: subjectId || undefined,
      topicId: topicId || undefined,
      tags,
      source: draft.source,
    });
    notify(
      ids.length > 1
        ? kind === 'occlusion'
          ? `${ids.length} flashcards de imagem criados.`
          : `${ids.length} flashcards Cloze criados.`
        : 'Flashcard criado.',
    );
    if (keepOpen) {
      setFront('');
      setBack('');
      setExtra('');
      setOcclusion(null);
      setActiveField('front');
      setToolbarFmt(EMPTY_FMT_STATE);
      setFormKey((k) => k + 1);
    } else {
      onClose();
    }
  };

  const toggleTablePicker = () => {
    if (tablePicker) {
      setTablePicker(null);
      return;
    }
    setLatexEditor(null);
    const handle = getFieldHandle(resolvedField);
    savedTableRangeRef.current = handle?.captureRange() ?? null;
    const btn = tableBtnRef.current;
    if (!btn) return;
    const bRect = btn.getBoundingClientRect();
    const popW = 196;
    const popH = 224;
    const pad = 10;
    const left = Math.max(pad, Math.min(window.innerWidth - popW - pad, bRect.left));
    const below = bRect.bottom + 6;
    const top = below + popH <= window.innerHeight - pad ? below : Math.max(pad, bRect.top - popH - 6);
    setTableHover({ rows: 2, cols: 2 });
    setTablePicker({ left, top });
  };

  const openLatexEditor = (targetField: EditorFieldKey = resolvedField) => {
    setTablePicker(null);
    const handle = getFieldHandle(targetField);
    const ctx = handle?.inspectLatexContext() ?? { tex: '', mode: 'inline' as const, isEdit: false, range: null };
    savedLatexRangeRef.current = ctx.range;
    setLatexTex(ctx.tex);
    setLatexMode(ctx.mode);

    const anchorEl = latexBtnRef.current ?? widgetRef.current;
    const bRect = anchorEl?.getBoundingClientRect();
    const popW = Math.min(392, window.innerWidth - 20);
    const popH = 310;
    const pad = 10;
    const rawLeft = bRect ? bRect.left - 40 : (window.innerWidth - popW) / 2;
    const left = Math.max(pad, Math.min(window.innerWidth - popW - pad, rawLeft));
    const below = bRect ? bRect.bottom + 6 : (window.innerHeight - popH) / 2;
    const top = below + popH <= window.innerHeight - pad
      ? below
      : Math.max(pad, (bRect ? bRect.top - popH - 6 : (window.innerHeight - popH) / 2));

    setLatexEditor({ left, top, target: targetField, isEdit: ctx.isEdit });
  };

  const insertLatexSnippet = (snippet: string) => {
    const ta = latexInputRef.current;
    if (!ta) {
      setLatexTex((prev) => `${prev}${snippet}`);
      return;
    }
    const start = ta.selectionStart ?? latexTex.length;
    const end = ta.selectionEnd ?? latexTex.length;
    const next = latexTex.slice(0, start) + snippet + latexTex.slice(end);
    const bracePos = snippet.indexOf('{}');
    const caretPos = bracePos !== -1 ? start + bracePos + 1 : start + snippet.length;
    setLatexTex(next);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(caretPos, caretPos);
    });
  };

  const commitLatexEditor = () => {
    if (!latexEditor || !latexTex.trim()) return;
    const handle = getFieldHandle(latexEditor.target);
    handle?.insertLatex(latexTex, latexMode, savedLatexRangeRef.current);
    savedLatexRangeRef.current = null;
    setLatexEditor(null);
  };

  const handleEditorContextMenu = (e: ReactMouseEvent) => {
    const target = e.target as HTMLElement | null;
    e.preventDefault();
    e.stopPropagation();
    if (target?.closest('.fc-drawer-resizer, .fc-rich-resizer')) return;

    let rawSelected = '';
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;
      if (end > start) {
        rawSelected = target.value.slice(start, end);
      }
    }
    if (!rawSelected) {
      const sel = window.getSelection();
      const inEditor =
        sel &&
        !sel.isCollapsed &&
        ((widgetRef.current && (widgetRef.current.contains(sel.anchorNode) || widgetRef.current.contains(sel.focusNode))) ||
          (latexPopRef.current && (latexPopRef.current.contains(sel.anchorNode) || latexPopRef.current.contains(sel.focusNode))));
      if (inEditor) {
        rawSelected = sel.toString();
      }
    }

    const selectedText = rawSelected
      .replace(/\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/gi, '$1')
      .replace(/\s+/g, ' ')
      .trim();

    const selectedTopic = selectedSubject?.topics.find((t) => t.id === topicId);
    const ctxParts = [selectedSubject?.name, selectedTopic?.title].filter(Boolean);
    const fallbackTitle = editing ? 'Editar flashcard' : 'Novo flashcard';
    const ctxLabel = ctxParts.length ? `Flashcard · ${ctxParts.join(' · ')}` : fallbackTitle;
    const ctxTitle = selectedSubject?.name || fallbackTitle;

    editorCtxMenu.open(e, [
      {
        label: 'Perguntar à IA',
        icon: <Sparkles />,
        tone: 'fire',
        onClick: () => {
          openAiWidget({
            text: selectedText,
            title: ctxTitle,
            sourceLabel: ctxLabel,
          });
        },
      },
      {
        label: 'Recortar print para IA',
        icon: <Crop />,
        tone: 'fire',
        onClick: () => {
          startSnipToAi({
            hint: 'Arraste na tela para recortar o print para a IA',
            title: ctxTitle,
            sourceLabel: ctxLabel,
          });
        },
      },
      {
        label: 'Procurar em cards',
        icon: <ScanSearch />,
        tone: 'amber',
        onClick: () => useStore.getState().searchFlashcards(selectedText),
      },
      {
        label: 'Criar flashcard',
        icon: <Layers />,
        tone: 'amber',
        onClick: async () => {
          const ok = await confirmDiscardIfDirty('Criar novo flashcard?', 'Criar novo');
          if (!ok) return;
          if (selectedText) {
            openFlashcardModal({
              front: selectedText,
              aiSourceText: selectedText,
              subjectId: subjectId || undefined,
              topicId: topicId || undefined,
            });
          } else if (editing) {
            openFlashcardModal({
              subjectId: subjectId || undefined,
              topicId: topicId || undefined,
            });
          } else {
            openFlashcardModal();
          }
        },
      },
    ]);
  };

  const narrow = effectiveWidth < 430;

  return (
    <>
      {resizing && (
        <div
          className="fc-widget-shield"
          style={{ cursor: 'ew-resize' }}
          aria-hidden="true"
        />
      )}
      <aside
        ref={widgetRef}
        tabIndex={-1}
        className={`fc-drawer fc-editor-drawer${resizing ? ' dragging' : ''}${widthAnim && !resizing ? ' width-anim' : ''}${closing ? ' closing' : ''}`}
        style={{ width: effectiveWidth }}
        role="dialog"
        aria-modal="false"
        aria-label={editing ? 'Editar flashcard' : 'Novo flashcard'}
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={handleEditorContextMenu}
      >
        <div
          className="fc-drawer-resizer"
          onMouseDown={startWidthResize}
          title="Arraste para ajustar a largura do painel"
          aria-hidden="true"
        />

        <div className="fc-drawer-head fc-drawer-head-editor">
          {isMobile ? (
            <div className="fc-drawer-head-top">
              <div className="fc-drawer-title">
                <Layers size={14} className="web-ai-ico" />
                <b>{editing ? 'Editar flashcard' : 'Novo flashcard'}</b>
              </div>
              <button
                type="button"
                className="icon-btn sm fc-drawer-close"
                onClick={onClose}
                aria-label="Fechar editor"
                title="Fechar"
              >
                <X size={18} />
              </button>
            </div>
          ) : (
            <div className="fc-drawer-title">
              <Layers size={14} className="web-ai-ico" />
              <b>{editing ? 'Editar flashcard' : 'Novo flashcard'}</b>
            </div>
          )}

          <div className="fc-fmt-bar" role="toolbar" aria-label="Formatação geral dos campos">
            <button
              type="button"
              className={`fc-fmt-btn${toolbarFmt.ul ? ' on' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.applyCmd('insertUnorderedList'); }}
              title={(() => {
                const k = getBindingLabel('fc-ed:ul', keybindings);
                return k ? `Lista com marcadores (${k})` : 'Lista com marcadores';
              })()}
              aria-label="Lista com marcadores"
              aria-pressed={toolbarFmt.ul}
            >
              <List size={14} />
            </button>
            <button
              type="button"
              className={`fc-fmt-btn${toolbarFmt.ol ? ' on' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.applyCmd('insertOrderedList'); }}
              title={(() => {
                const k = getBindingLabel('fc-ed:ol', keybindings);
                return k ? `Lista ordenada / numerada (${k})` : 'Lista ordenada / numerada';
              })()}
              aria-label="Lista ordenada"
              aria-pressed={toolbarFmt.ol}
            >
              <ListOrdered size={14} />
            </button>
            <button
              type="button"
              className={`fc-fmt-btn${toolbarFmt.quote ? ' on' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.toggleBlockquote(); }}
              title={(() => {
                const k = getBindingLabel('fc-ed:quote', keybindings);
                return k ? `Citação ou destaque (${k})` : 'Citação ou destaque';
              })()}
              aria-label="Citação"
              aria-pressed={toolbarFmt.quote}
            >
              <Quote size={13} />
            </button>
            <button
              type="button"
              className="fc-fmt-btn"
              onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.insertDivider(); }}
              title={(() => {
                const k = getBindingLabel('fc-ed:hr', keybindings);
                return k ? `Inserir linha divisória (${k})` : 'Inserir linha divisória';
              })()}
              aria-label="Inserir linha divisória"
            >
              <Minus size={14} />
            </button>
            <button
              ref={tableBtnRef}
              type="button"
              className={`fc-fmt-btn${toolbarFmt.table || tablePicker ? ' on' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); toggleTablePicker(); }}
              title={(() => {
                const k = getBindingLabel('fc-ed:table', keybindings);
                return k ? `Inserir tabela (${k})` : 'Inserir tabela';
              })()}
              aria-label="Inserir tabela"
              aria-expanded={Boolean(tablePicker)}
              aria-haspopup="dialog"
            >
              <Table2 size={14} />
            </button>

            <span className="fc-fmt-sep" aria-hidden="true" />

            <button
              ref={latexBtnRef}
              type="button"
              className={`fc-fmt-btn latex${latexEditor ? ' on' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                if (latexEditor) setLatexEditor(null);
                else openLatexEditor(resolvedField);
              }}
              title={(() => {
                const k = getBindingLabel('fc-ed:latex', keybindings);
                return k ? `Inserir ou editar fórmula em LaTeX (${k})` : 'Inserir ou editar fórmula em LaTeX';
              })()}
              aria-label="Editor de LaTeX"
              aria-expanded={Boolean(latexEditor)}
              aria-haspopup="dialog"
            >
              <Sigma size={14} />
            </button>

            <span className="fc-fmt-sep" aria-hidden="true" />

            <button
              type="button"
              className="fc-fmt-btn"
              onMouseDown={(e) => {
                e.preventDefault();
                if (kind === 'occlusion') snipIntoOcclusion();
                else snipIntoField(resolvedField);
              }}
              title={(() => {
                const k = getBindingLabel('fc-ed:snip', keybindings);
                const dest = kind === 'occlusion' ? 'a Oclusão de imagem' : FIELD_LABELS[resolvedField];
                return k
                  ? `Tirar print da tela e inserir em ${dest} (${k})`
                  : `Tirar print da tela e inserir em ${dest}`;
              })()}
              aria-label="Tirar print da tela"
            >
              <Crop size={13} />
            </button>
            <button
              type="button"
              className="fc-fmt-btn"
              onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.triggerImagePicker(); }}
              title={`Inserir imagem em ${FIELD_LABELS[resolvedField]} (ou cole com Ctrl+V)`}
              aria-label="Inserir imagem"
            >
              <ImagePlus size={13} />
            </button>
          </div>
        </div>

        <div ref={drawerBodyRef} className="fc-drawer-body" style={colorVars}>
          <div className="fc-editor-form">
            {(!editing || (kind === 'basic' && (hasFlashcardContent(front) || hasFlashcardContent(back)))) && (
              <div className="fc-editor-subrow">
                {!editing && (
                  <div className="seg" role="tablist" aria-label="Tipo do flashcard">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={kind === 'basic'}
                      aria-pressed={kind === 'basic'}
                      onClick={() => switchKind('basic')}
                    >
                      Básico
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={kind === 'cloze'}
                      aria-pressed={kind === 'cloze'}
                      onClick={() => switchKind('cloze')}
                    >
                      Cloze
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={kind === 'occlusion'}
                      aria-pressed={kind === 'occlusion'}
                      onClick={() => switchKind('occlusion')}
                    >
                      Imagem
                    </button>
                  </div>
                )}

                <div className="fc-editor-toprow-end">
                  {kind === 'basic' && (hasFlashcardContent(front) || hasFlashcardContent(back)) && (
                    <button
                      type="button"
                      className="btn sm ghost"
                      onClick={() => {
                        const prevFront = front;
                        setFront(back);
                        setBack(prevFront);
                      }}
                      title="Inverter conteúdo entre Frente e Verso"
                    >
                      <ArrowUpDown size={13} />Trocar
                    </button>
                  )}
                  <span className="fc-fmt-target" title="Campo onde a barra será aplicada">
                    {kind === 'occlusion' && resolvedField === 'front' ? 'Título' : FIELD_LABELS[resolvedField]}
                  </span>
                </div>
              </div>
            )}

            {toolbarFmt.table && (
              <div className="fc-table-bar" role="toolbar" aria-label="Controles da tabela">
                <span className="fc-table-bar-lbl">Tabela</span>
                <button
                  type="button"
                  className="fc-table-bar-btn"
                  onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.addTableRow('below'); }}
                  title="Adicionar linha abaixo (ou pressione Tab na última célula)"
                >
                  + Linha
                </button>
                <button
                  type="button"
                  className="fc-table-bar-btn"
                  onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.removeTableRow(); }}
                  title="Remover linha atual"
                >
                  − Linha
                </button>
                <span className="fc-fmt-sep" aria-hidden="true" />
                <button
                  type="button"
                  className="fc-table-bar-btn"
                  onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.addTableCol(); }}
                  title="Adicionar coluna à direita"
                >
                  + Coluna
                </button>
                <button
                  type="button"
                  className="fc-table-bar-btn"
                  onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.removeTableCol(); }}
                  title="Remover coluna atual"
                >
                  − Coluna
                </button>
                <span className="fc-fmt-sep" aria-hidden="true" />
                <button
                  type="button"
                  className={`fc-table-bar-btn${toolbarFmt.tableHasHeader ? ' on' : ''}`}
                  onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.toggleTableHeader(); }}
                  title="Ativar ou desativar linha de cabeçalho"
                  aria-pressed={toolbarFmt.tableHasHeader}
                >
                  Cabeçalho
                </button>
                <button
                  type="button"
                  className="fc-table-bar-btn danger"
                  onMouseDown={(e) => { e.preventDefault(); getFieldHandle()?.removeTable(); }}
                  title="Excluir tabela"
                  aria-label="Excluir tabela"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )}

            <div key={formKey} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {kind === 'occlusion' && (
                <ImageOcclusionEditor
                  value={occlusion}
                  onChange={setOcclusion}
                  onRequestSnip={snipIntoOcclusion}
                  onNotify={notify}
                />
              )}

              <RichTextField
                ref={frontFieldRef}
                label={
                  kind === 'occlusion'
                    ? 'Pergunta / título (opcional)'
                    : kind === 'cloze'
                      ? 'Texto com omissões'
                      : 'Frente (pergunta)'
                }
                value={front}
                onChange={setFront}
                allowCloze={kind === 'cloze'}
                compact={kind === 'occlusion'}
                autoFocus={!editing && kind !== 'occlusion'}
                onCtrlEnter={handleSave}
                onRequestLatex={() => openLatexEditor('front')}
                onFocusField={() => setActiveField('front')}
                onFmtChange={setToolbarFmt}
                placeholder={
                  kind === 'occlusion'
                    ? 'Ex.: Classes de incêndio, anatomia do coração, valores da tabela…'
                    : kind === 'cloze'
                      ? (() => {
                          const k = getBindingLabel('fc-ed:cloze', keybindings);
                          return k
                            ? `Digite a frase, selecione a palavra-chave e aperte ${k} para criar a lacuna {{c1::...}}.`
                            : 'Digite a frase usando {{c1::palavra}} para criar uma omissão Cloze.';
                        })()
                      : 'Pergunta objetiva, trecho ou print (Ctrl+V para colar imagem)…'
                }
              />

              {kind === 'basic' && (
                <RichTextField
                  ref={backFieldRef}
                  label="Verso (resposta)"
                  value={back}
                  onChange={setBack}
                  onCtrlEnter={handleSave}
                  onRequestLatex={() => openLatexEditor('back')}
                  onFocusField={() => setActiveField('back')}
                  onFmtChange={setToolbarFmt}
                  placeholder="Resposta concisa, explicação ou print (Ctrl+V para colar imagem)."
                />
              )}

              <RichTextField
                ref={extraFieldRef}
                label="Observações"
                value={extra}
                onChange={setExtra}
                compact
                onCtrlEnter={handleSave}
                onRequestLatex={() => openLatexEditor('extra')}
                onFocusField={() => setActiveField('extra')}
                onFmtChange={setToolbarFmt}
                placeholder="Súmula, artigo de lei, exceção ou dica rápida…"
              />
            </div>

            <div className={`fc-meta-grid${narrow ? ' single' : ''}`}>
              <div className="fc-field-wrap">
                <div className="fc-field-head"><label>Matéria</label></div>
                <Select
                  value={subjectId}
                  onChange={(val) => applyStudyTargetChange(val, '')}
                  ariaLabel="Matéria"
                  options={[
                    { value: '', label: 'Sem matéria' },
                    ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
                  ]}
                />
              </div>
              <div className="fc-field-wrap">
                <div className="fc-field-head"><label>Assunto</label></div>
                <Select
                  value={topicId}
                  disabled={!selectedSubject}
                  onChange={(val) => applyStudyTargetChange(subjectId, val)}
                  ariaLabel="Assunto"
                  options={[
                    { value: '', label: 'Geral da matéria' },
                    ...(selectedSubject?.topics || []).map((t) => ({
                      value: t.id,
                      label: t.title,
                      depth: t.level,
                    })),
                  ]}
                />
              </div>
            </div>

            <div className="fc-field-wrap">
              <div className="fc-field-head">
                <label>Tags (opcional, separadas por ponto e vírgula)</label>
              </div>
              <input
                ref={tagsInputRef}
                className="field"
                value={tagsText}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={Boolean(tagsPopRect && tagSuggestions.length > 0)}
                onFocus={(e) => {
                  setTagsFocused(true);
                  setTagsCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
                }}
                onBlur={() => setTagsFocused(false)}
                onClick={(e) => setTagsCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
                onKeyUp={(e) => setTagsCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
                onChange={(e) => {
                  setTagsText(e.target.value);
                  setTagsCaret(e.target.selectionStart ?? e.target.value.length);
                  setTagSugIdx(0);
                }}
                onKeyDown={(e) => {
                  if (!tagSuggestions.length) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setTagSugIdx((i) => (i + 1) % tagSuggestions.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setTagSugIdx((i) => (i - 1 + tagSuggestions.length) % tagSuggestions.length);
                  } else if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    const chosen = tagSuggestions[Math.min(tagSugIdx, tagSuggestions.length - 1)];
                    if (chosen) applyTagSuggestion(chosen.tag);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setTagsFocused(false);
                  }
                }}
                placeholder="Ex.: Direito Administrativo::Atos::Anulação; lei-seca"
              />
            </div>

            {kind === 'cloze' && clozeIndices.length > 0 && (
              <div className="fc-cloze-bar">
                <span className="fc-cloze-bar-lbl">
                  {clozeIndices.length === 1 ? '1 omissão' : `${clozeIndices.length} omissões`}
                </span>
                <div className="fc-cloze-chips" role="group" aria-label="Omissões deste card">
                  {clozeIndices.map((idx) => (
                    <span key={idx} className="fc-cloze-chip num">
                      <span className="fc-cloze-chip-lbl">c{idx}</span>
                      <button
                        type="button"
                        className="fc-cloze-chip-rm"
                        onClick={() => stripClozeIndex(idx)}
                        title={`Excluir omissão c${idx} (mantém o texto)`}
                        aria-label={`Excluir omissão c${idx}`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {kind === 'occlusion' && occlusionGroups.length > 0 && (
              <div className="fc-cloze-bar">
                <span className="fc-cloze-bar-lbl">
                  {occlusionGroups.length === 1 ? '1 cartão' : `${occlusionGroups.length} cartões`}
                </span>
                <div className="fc-cloze-chips" role="group" aria-label="Grupos de máscaras deste card">
                  {occlusionGroups.map((grp) => (
                    <span key={grp} className="fc-cloze-chip num">
                      <span className="fc-cloze-chip-lbl">#{grp}</span>
                      <button
                        type="button"
                        className="fc-cloze-chip-rm"
                        onClick={() => stripOcclusionGroup(grp)}
                        title={`Excluir grupo #${grp}`}
                        aria-label={`Excluir grupo #${grp}`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <TagCardsPeek
              tags={currentTags}
              allCards={allFlashcards || []}
              editingCard={editing}
              onEditCard={handleEditPeerCard}
            />
          </div>
        </div>

        <div className="fc-drawer-foot">
          {!editing && (
            <label className="fc-drawer-keep">
              <CheckBox on={keepOpen} onChange={setKeepOpen} label="Criar em série" />
              <span>Criar em série</span>
            </label>
          )}
          <div className="fc-drawer-foot-acts">
            <button
              type="button"
              className="icon-btn sm"
              onClick={toggleExpand}
              aria-label={expanded ? 'Restaurar largura do painel' : 'Expandir largura do painel'}
              title={expanded ? 'Restaurar largura' : 'Expandir largura'}
            >
              {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <button type="button" className="btn sm ghost" onClick={onClose}>Cancelar</button>
            <button
              type="button"
              className="btn sm primary"
              disabled={!canSave}
              onClick={handleSave}
            >
              {editing ? 'Salvar alterações' : 'Salvar flashcard'}
            </button>
          </div>
        </div>
      </aside>

      {tablePicker && typeof document !== 'undefined' && createPortal(
        <div
          ref={tablePopRef}
          className="fc-table-pop"
          style={{ left: tablePicker.left, top: tablePicker.top }}
          role="dialog"
          aria-label="Escolher dimensões da tabela"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="fc-table-pop-head">
            <span>Inserir tabela</span>
            <b className="num">{tableHover.cols} × {tableHover.rows}</b>
          </div>
          <div className="fc-table-grid" role="grid" aria-label="Grade de colunas e linhas">
            {Array.from({ length: 6 }, (_, rIdx) => {
              const r = rIdx + 1;
              return Array.from({ length: 6 }, (_, cIdx) => {
                const c = cIdx + 1;
                const active = r <= tableHover.rows && c <= tableHover.cols;
                const isHead = tableWithHeader && r === 1 && active;
                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    className={`fc-table-cell${active ? ' on' : ''}${isHead ? ' head' : ''}`}
                    onMouseEnter={() => setTableHover({ rows: r, cols: c })}
                    onFocus={() => setTableHover({ rows: r, cols: c })}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const saved = savedTableRangeRef.current;
                      savedTableRangeRef.current = null;
                      setTablePicker(null);
                      getFieldHandle()?.insertTable(r, c, tableWithHeader, saved);
                    }}
                    aria-label={`Tabela de ${c} ${c === 1 ? 'coluna' : 'colunas'} por ${r} ${r === 1 ? 'linha' : 'linhas'}`}
                  />
                );
              });
            })}
          </div>
          <label
            className="fc-table-pop-opt"
            onMouseDown={(e) => {
              e.preventDefault();
              setTableWithHeader((v) => !v);
            }}
          >
            <input
              type="checkbox"
              checked={tableWithHeader}
              onChange={() => {}}
              tabIndex={-1}
            />
            <span>Linha de cabeçalho</span>
          </label>
        </div>,
        document.body,
      )}

      {latexEditor && typeof document !== 'undefined' && createPortal(
        <div
          ref={latexPopRef}
          className="fc-latex-pop"
          style={{ left: latexEditor.left, top: latexEditor.top }}
          role="dialog"
          aria-label="Editor de fórmula LaTeX"
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={handleEditorContextMenu}
        >
          <div className="fc-latex-pop-head">
            <div className="fc-latex-pop-title">
              <Sigma size={14} />
              <span>Editor LaTeX</span>
              <span className="fc-latex-target-lbl">· {FIELD_LABELS[latexEditor.target]}</span>
            </div>
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => setLatexEditor(null)}
              aria-label="Fechar editor LaTeX"
              title="Fechar (Esc)"
            >
              <X size={13} />
            </button>
          </div>

          <div className="seg fc-latex-mode" role="tablist" aria-label="Formato de exibição">
            <button
              type="button"
              role="tab"
              aria-selected={latexMode === 'inline'}
              aria-pressed={latexMode === 'inline'}
              onClick={() => setLatexMode('inline')}
            >
              Em linha \(…\)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={latexMode === 'block'}
              aria-pressed={latexMode === 'block'}
              onClick={() => setLatexMode('block')}
            >
              Em bloco \[…\]
            </button>
          </div>

          <div className="fc-latex-chips" aria-label="Atalhos de símbolos LaTeX">
            {LATEX_QUICK_SNIPPETS.map((item) => (
              <button
                key={item.title}
                type="button"
                className="fc-latex-chip"
                title={`${item.title}: ${item.tex.trim()}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertLatexSnippet(item.tex);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          <textarea
            ref={latexInputRef}
            className="field fc-latex-input"
            rows={3}
            value={latexTex}
            onChange={(e) => setLatexTex(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                commitLatexEditor();
              }
            }}
            spellCheck={false}
            placeholder="Ex.: \frac{-b \pm \sqrt{b^2 - 4ac}}{2a} ou \ce{H2SO4}"
          />

          <div className="fc-latex-preview" style={colorVars}>
            {latexPreviewHtml ? (
              <div
                className="fc-rich"
                dangerouslySetInnerHTML={{ __html: latexPreviewHtml }}
              />
            ) : (
              <span className="fc-latex-preview-empty">A prévia da fórmula aparecerá aqui</span>
            )}
          </div>

          <div className="fc-latex-pop-foot">
            <button type="button" className="btn sm ghost" onClick={() => setLatexEditor(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn sm primary"
              disabled={!latexTex.trim()}
              onClick={commitLatexEditor}
            >
              {latexEditor.isEdit ? 'Atualizar fórmula' : 'Inserir fórmula'}
            </button>
          </div>
        </div>,
        document.body,
      )}
      {tagsPopRect && tagSuggestions.length > 0 && typeof document !== 'undefined' && createPortal(
        <div
          className={`fc-tag-sugs${tagsPopRect.openUp ? ' up' : ''}`}
          style={{ left: tagsPopRect.left, top: tagsPopRect.top, width: tagsPopRect.width }}
          role="listbox"
          aria-label="Tags existentes"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {tagSuggestions.map((item, idx) => (
            <button
              key={item.tag}
              type="button"
              role="option"
              aria-selected={idx === tagSugIdx}
              className={`fc-tag-sug${idx === tagSugIdx ? ' on' : ''}`}
              onMouseEnter={() => setTagSugIdx(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                applyTagSuggestion(item.tag);
              }}
            >
              <span className="fc-tag-sug-name">{item.tag}</span>
              <span className="fc-tag-sug-cnt num">{item.count}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
      {editorCtxMenu.node}
    </>
  );
}

// Host global montado em App.tsx para abrir o painel lateral de flashcards sobre qualquer aba
export function FlashcardDraftHost() {
  const draft = useFlashcardDraft((s) => s.draft);
  const focusSeq = useFlashcardDraft((s) => s.focusSeq);
  const close = useFlashcardDraft((s) => s.close);

  const { rendered: activeDraft, closing } = useDelayedUnmount(draft, 210);
  if (!activeDraft) return null;
  return <FlashcardEditorModal draft={activeDraft} closing={closing} focusSeq={focusSeq} onClose={close} />;
}

// =============================================================================
// Modal de Importação e Exportação (Anki .txt/.tsv/.csv e Vértice .json)
// =============================================================================

const CREATE_PREFIX = '__create__:';

export function AnkiTransferModal({
  cards,
  defaultSubjectId,
  defaultTopicId,
  initialTab = 'import',
  initialExportScope,
  onClose,
}: {
  cards: Flashcard[];
  defaultSubjectId?: string;
  defaultTopicId?: string;
  initialTab?: 'import' | 'export';
  initialExportScope?: string;
  onClose: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const theme = useStore((s) => s.data.settings.theme) || 'dark';
  const fcSettings = resolveFlashcardSettings(useStore((s) => s.data.settings.flashcards));
  const colorVars = useMemo(() => flashcardColorVars(fcSettings, theme) as CSSProperties, [fcSettings, theme]);
  const { importFlashcardsBatch, addSubject, notify } = useStore.getState();

  const [tab, setTab] = useState<'import' | 'export'>(initialTab);
  const [rawText, setRawText] = useState('');
  const [apkgParsed, setApkgParsed] = useState<ParsedAnkiImport | null>(null);
  const [apkgFileName, setApkgFileName] = useState<string | null>(null);
  const [apkgLoading, setApkgLoading] = useState(false);
  const [subjectId, setSubjectId] = useState(defaultSubjectId || '');
  const [topicId, setTopicId] = useState(defaultTopicId || '');
  const [deckMap, setDeckMap] = useState<Record<string, string>>({});
  const [duplicateMode, setDuplicateMode] = useState<'update' | 'skip'>('update');
  const [importScheduling, setImportScheduling] = useState(true);
  const [exportScope, setExportScope] = useState(initialExportScope || defaultSubjectId || 'all');
  const [copiedCss, setCopiedCss] = useState(false);

  const selectedSubject = subjects.find((s) => s.id === subjectId);
  const textParsed = useMemo(() => parseAnkiImport(rawText), [rawText]);
  const parsed = apkgParsed ?? textParsed;
  const existingGuids = useMemo(() => {
    const set = new Set<string>();
    for (const c of cards) {
      const g = c.guid?.trim();
      if (g) set.add(g);
    }
    return set;
  }, [cards]);
  const duplicateCount = useMemo(() => {
    let count = 0;
    for (const p of parsed.cards) {
      const g = p.guid?.trim();
      if (g && existingGuids.has(g)) count++;
    }
    return count;
  }, [parsed.cards, existingGuids]);
  const cssSnippet = useMemo(() => buildAnkiSemanticCss(fcSettings), [fcSettings]);

  // Mapeamento automático de subbaralhos do Anki para matérias do Vértice
  const autoDeckMap = useMemo(() => {
    const map: Record<string, string> = {};
    if (!parsed.hasDeckColumn || !parsed.detectedDecks.length) return map;

    const subjectByNorm = new Map<string, string>();
    for (const s of subjects) {
      const key = normalizeDeckMatchKey(s.name);
      if (key && !subjectByNorm.has(key)) subjectByNorm.set(key, s.id);
    }

    for (const d of parsed.detectedDecks) {
      const targetKey = normalizeDeckMatchKey(d.suggestedSubject);
      const exact = targetKey ? subjectByNorm.get(targetKey) : undefined;
      if (exact) {
        map[d.deckPath] = exact;
        continue;
      }
      // Tentativa por inclusão parcial (ex.: "Direito Constitucional" vs "Dir. Constitucional" / "Noções de Direito Constitucional")
      const partial = targetKey
        ? subjects.find((s) => {
            const sk = normalizeDeckMatchKey(s.name);
            return sk && (sk.includes(targetKey) || targetKey.includes(sk));
          })
        : undefined;
      if (partial) {
        map[d.deckPath] = partial.id;
      } else {
        map[d.deckPath] = `${CREATE_PREFIX}${d.suggestedSubject}`;
      }
    }
    return map;
  }, [parsed.hasDeckColumn, parsed.detectedDecks, subjects]);

  const effectiveDeckMap = useMemo(
    () => ({ ...autoDeckMap, ...deckMap }),
    [autoDeckMap, deckMap],
  );

  const exportList = useMemo(() => {
    if (exportScope === 'all') return cards;
    if (exportScope === '_none') return cards.filter((c) => !c.subjectId);
    return cards.filter((c) => c.subjectId === exportScope);
  }, [cards, exportScope]);

  const pickImportFile = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.apkg,.colpkg,.txt,.tsv,.csv,.json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      setDeckMap({});
      const lower = f.name.toLowerCase();
      const buf = await f.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const isApkg = lower.endsWith('.apkg') || lower.endsWith('.colpkg') || isZipBuffer(bytes);

      if (isApkg) {
        setRawText('');
        setApkgFileName(f.name);
        setApkgLoading(true);
        setApkgParsed(null);
        try {
          const result = await parseApkgFile(bytes);
          setApkgParsed(result);
        } catch (err) {
          setApkgParsed({
            cards: [],
            format: 'apkg',
            detectedDecks: [],
            hasDeckColumn: false,
            skippedCount: 0,
            error: `Não foi possível ler o arquivo .apkg: ${err instanceof Error ? err.message : 'erro inesperado'}.`,
          });
        } finally {
          setApkgLoading(false);
        }
        return;
      }

      const content = new TextDecoder('utf-8').decode(bytes);
      setApkgParsed(null);
      setApkgFileName(null);
      setRawText(content);
    };
    input.click();
  };

  const handleImport = (closeModal: () => void) => {
    if (!parsed.cards.length) return;

    const usePerDeck = parsed.hasDeckColumn && parsed.detectedDecks.length > 0;
    const createdByName = new Map<string, string>();
    let createdSubjectsCount = 0;

    const resolveSubjectIdForDeck = (deckPath?: string): string | undefined => {
      if (!usePerDeck || !deckPath) return subjectId || undefined;
      const target = effectiveDeckMap[deckPath] ?? '';
      if (!target) return undefined;
      if (target.startsWith(CREATE_PREFIX)) {
        const name = target.slice(CREATE_PREFIX.length).trim();
        if (!name) return undefined;
        const norm = normalizeDeckMatchKey(name);
        const already = createdByName.get(norm);
        if (already) return already;
        const existingNow = useStore.getState().data.subjects.find((s) => normalizeDeckMatchKey(s.name) === norm);
        if (existingNow) {
          createdByName.set(norm, existingNow.id);
          return existingNow.id;
        }
        const newId = addSubject(name);
        createdByName.set(norm, newId);
        createdSubjectsCount++;
        return newId;
      }
      return target;
    };

    const currentSubjects = () => useStore.getState().data.subjects;
    const batch = parsed.cards.map((p) => {
      const sid = resolveSubjectIdForDeck(p.deckPath);
      let tid: string | undefined = usePerDeck ? undefined : (topicId || undefined);
      const topicCandidate = p.deckTopic || p.header;
      if (usePerDeck && sid && topicCandidate) {
        const subj = currentSubjects().find((s) => s.id === sid);
        const topicKey = normalizeDeckMatchKey(topicCandidate);
        const matchedTopic = subj?.topics.find((t) => normalizeDeckMatchKey(t.title) === topicKey);
        if (matchedTopic) tid = matchedTopic.id;
      }
      return {
        guid: p.guid,
        kind: p.kind,
        header: p.header,
        front: p.front,
        back: p.back,
        extra: p.extra,
        occlusion: p.occlusion,
        tags: p.tags,
        subjectId: sid,
        topicId: tid,
        scheduling: p.scheduling,
        schedulingByCloze: p.schedulingByCloze,
      };
    });

    const res = importFlashcardsBatch(batch, {
      duplicateMode,
      importScheduling: Boolean(parsed.hasScheduling && importScheduling),
    });
    const parts: string[] = [];
    if (res.created > 0) {
      parts.push(`${res.created} ${res.created === 1 ? 'card importado' : 'cards importados'}`);
    }
    if (res.updated > 0) {
      parts.push(`${res.updated} ${res.updated === 1 ? 'atualizado mantendo o progresso' : 'atualizados mantendo o progresso'}`);
    }
    if (res.skipped > 0) {
      parts.push(`${res.skipped} ${res.skipped === 1 ? 'pulado' : 'pulados'}`);
    }
    if (createdSubjectsCount > 0) {
      parts.push(`${createdSubjectsCount} ${createdSubjectsCount === 1 ? 'matéria criada' : 'matérias criadas'}`);
    }
    notify(parts.length > 0 ? `${parts.join(', ')}.` : 'Nenhum card novo para importar.');
    closeModal();
  };

  const handleExportAnki = () => {
    if (!exportList.length) {
      notify('Nenhum flashcard neste filtro para exportar.');
      return;
    }
    const content = exportFlashcardsToAnkiTxt(exportList, subjects);
    triggerFileDownload('vertice-anki.txt', content, 'text/plain;charset=utf-8');
    notify(`${exportList.length} flashcards exportados para o Anki.`);
  };

  const handleExportJson = () => {
    if (!exportList.length) {
      notify('Nenhum flashcard neste filtro para exportar.');
      return;
    }
    const content = exportFlashcardsToJson(exportList);
    triggerFileDownload('vertice-flashcards.json', content, 'application/json;charset=utf-8');
    notify(`${exportList.length} flashcards exportados em JSON.`);
  };

  const copyCss = async () => {
    try {
      await navigator.clipboard.writeText(cssSnippet);
      setCopiedCss(true);
      setTimeout(() => setCopiedCss(false), 1800);
      notify('CSS de cores do Anki copiado.');
    } catch {
      notify('Não foi possível copiar o CSS.');
    }
  };

  const previewCards = useMemo(() => parsed.cards.slice(0, 3), [parsed.cards]);

  return (
    <Modal
      title="Importar e exportar flashcards"
      wide
      onClose={onClose}
      footer={(closeModal) => (
        <>
          <button type="button" className="btn ghost" onClick={closeModal}>Fechar</button>
          {tab === 'import' && (
            <button
              type="button"
              className="btn primary"
              disabled={parsed.cards.length === 0}
              onClick={() => handleImport(closeModal)}
            >
              <Upload size={14} />Importar {parsed.cards.length} {parsed.cards.length === 1 ? 'card' : 'cards'}
            </button>
          )}
        </>
      )}
    >
      <div className="fc-editor-form" style={colorVars}>
        <div className="seg" role="tablist" style={{ alignSelf: 'flex-start' }}>
          <button type="button" role="tab" aria-pressed={tab === 'import'} onClick={() => setTab('import')}>
            <Upload size={13} />Importar (Anki / CSV / JSON)
          </button>
          <button type="button" role="tab" aria-pressed={tab === 'export'} onClick={() => setTab('export')}>
            <Download size={13} />Exportar para Anki
          </button>
        </div>

        {tab === 'import' ? (
          <>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn" disabled={apkgLoading} onClick={pickImportFile}>
                <Upload size={14} />{apkgLoading ? 'Lendo pacote do Anki…' : 'Escolher arquivo (.apkg, .txt, .csv, .json)'}
              </button>
              {apkgFileName && !apkgLoading && (
                <span style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                  {apkgFileName}
                  <button
                    type="button"
                    className="btn sm ghost"
                    style={{ marginLeft: 6, padding: '2px 6px' }}
                    onClick={() => {
                      setApkgParsed(null);
                      setApkgFileName(null);
                      setDeckMap({});
                    }}
                  >
                    Trocar
                  </button>
                </span>
              )}
              {parsed.cards.length > 0 && (
                <span style={{ fontSize: 12.5, color: 'var(--go)' }}>
                  <Layers size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  {parsed.cards.length} {parsed.cards.length === 1 ? 'card detectado' : 'cards detectados'}
                  {parsed.hasDeckColumn && ` em ${parsed.detectedDecks.length} ${parsed.detectedDecks.length === 1 ? 'baralho' : 'baralhos'}`}
                </span>
              )}
              {parsed.skippedCount > 0 && (
                <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                  ({parsed.skippedCount} {parsed.skippedCount === 1 ? 'item ignorado' : 'itens ignorados'})
                </span>
              )}
            </div>
            {parsed.error && (
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--red)' }}>{parsed.error}</p>
            )}
            {!apkgFileName && (
              <textarea
                className="field"
                rows={4}
                value={rawText}
                onChange={(e) => {
                  setDeckMap({});
                  setApkgParsed(null);
                  setRawText(e.target.value);
                }}
                placeholder={'Ou cole aqui texto exportado do Anki (.txt) ou linhas separadas por Tab / ponto e vírgula:\nPergunta 1;Resposta 1\nTexto com {{c1::omissão}};Observação opcional'}
              />
            )}

            {parsed.hasDeckColumn && parsed.detectedDecks.length > 0 ? (
              <div className="fc-import-map">
                <div className="fc-field-head">
                  <label>Baralhos encontrados no arquivo ({parsed.detectedDecks.length})</label>
                  <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>Cada subbaralho vai para sua matéria</span>
                </div>
                <div className="fc-import-map-list">
                  {parsed.detectedDecks.map((d) => {
                    const val = effectiveDeckMap[d.deckPath] ?? '';
                    const createVal = `${CREATE_PREFIX}${d.suggestedSubject}`;
                    return (
                      <div key={d.deckPath} className="fc-import-map-row">
                        <div className="fc-import-deck-info">
                          <span className="fc-import-deck-name" title={d.deckPath}>{d.suggestedSubject}</span>
                          <span className="fc-import-deck-cnt num">{d.count} {d.count === 1 ? 'card' : 'cards'}</span>
                        </div>
                        <Select
                          value={val}
                          onChange={(nextVal) => setDeckMap((prev) => ({ ...prev, [d.deckPath]: nextVal }))}
                          ariaLabel={`Destino para ${d.suggestedSubject}`}
                          options={[
                            { value: createVal, label: `Criar matéria “${d.suggestedSubject}”` },
                            { value: '', label: 'Sem matéria' },
                            ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
                          ]}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="fc-meta-grid">
                <div className="fc-field-wrap">
                  <div className="fc-field-head"><label>Salvar na matéria</label></div>
                  <Select
                    value={subjectId}
                    onChange={(val) => { setSubjectId(val); setTopicId(''); }}
                    ariaLabel="Salvar na matéria"
                    options={[
                      { value: '', label: 'Sem matéria' },
                      ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
                    ]}
                  />
                </div>
                <div className="fc-field-wrap">
                  <div className="fc-field-head"><label>Assunto</label></div>
                  <Select
                    value={topicId}
                    disabled={!selectedSubject}
                    onChange={setTopicId}
                    ariaLabel="Assunto"
                    options={[
                      { value: '', label: 'Geral da matéria' },
                      ...(selectedSubject?.topics || []).map((t) => ({
                        value: t.id,
                        label: t.title,
                        depth: t.level,
                      })),
                    ]}
                  />
                </div>
              </div>
            )}

            {(duplicateCount > 0 || parsed.hasScheduling) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '10px 12px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--bg-2)' }}>
                {duplicateCount > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>
                        {duplicateCount} {duplicateCount === 1 ? 'nota já existe na coleção' : 'notas já existem na coleção'}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-3)' }}>
                        Escolha se quer atualizar o texto preservando o histórico de revisões ou pular.
                      </div>
                    </div>
                    <div className="seg" role="group" aria-label="Notas já existentes">
                      <button type="button" aria-pressed={duplicateMode === 'update'} onClick={() => setDuplicateMode('update')}>
                        Atualizar texto mantendo progresso
                      </button>
                      <button type="button" aria-pressed={duplicateMode === 'skip'} onClick={() => setDuplicateMode('skip')}>
                        Pular
                      </button>
                    </div>
                  </div>
                )}
                {parsed.hasScheduling && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>
                        Importar agendamento do Anki
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-3)' }}>
                        Traz intervalo, vencimento, repetições e lapsos dos cartões já revisados.
                      </div>
                    </div>
                    <Toggle
                      label="Importar agendamento do Anki"
                      on={importScheduling}
                      onChange={setImportScheduling}
                    />
                  </div>
                )}
              </div>
            )}

            {previewCards.length > 0 && (
              <div className="fc-import-preview">
                <div className="fc-field-head">
                  <label>Prévia de como ficarão os cards ({previewCards.length} de {parsed.cards.length})</label>
                </div>
                <div className="fc-import-preview-list">
                  {previewCards.map((c, idx) => (
                    <div key={idx} className="fc-import-preview-item">
                      <div className="fc-import-preview-meta">
                        <span>
                          {c.kind === 'occlusion' ? 'Oclusão de imagem' : c.kind === 'cloze' ? 'Omissão (Cloze)' : 'Básico'}
                        </span>
                        {c.deckSubject && (
                          <>
                            <span>·</span>
                            <span>{c.deckSubject}</span>
                          </>
                        )}
                        {c.header && (
                          <>
                            <span>·</span>
                            <span>{c.header}</span>
                          </>
                        )}
                        {c.tags.length > 0 && (
                          <>
                            <span>·</span>
                            <span>{c.tags.map((t) => `#${t}`).join(' ')}</span>
                          </>
                        )}
                      </div>
                      {c.kind === 'occlusion' && c.occlusion ? (
                        <div className="fc-import-preview-occ">
                          {c.front && (
                            <div
                              className="fc-rich fc-import-preview-front"
                              dangerouslySetInnerHTML={{ __html: renderFlashcardHtml(c.front) }}
                            />
                          )}
                          <ImageOcclusionView occlusion={c.occlusion} variant="thumb" />
                        </div>
                      ) : (
                        <div
                          className="fc-rich fc-import-preview-front"
                          onCopy={handleFlashcardRichCopy}
                          dangerouslySetInnerHTML={{
                            __html:
                              c.kind === 'cloze'
                                ? renderClozeHtml(c.front, extractClozeIndices(c.front)[0] || 1, true)
                                : renderFlashcardHtml(c.front),
                          }}
                        />
                      )}
                      {c.kind === 'basic' && c.back && (
                        <div
                          className="fc-rich fc-import-preview-back"
                          dangerouslySetInnerHTML={{ __html: renderFlashcardHtml(c.back) }}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Exporte seus baralhos em formato nativo de importação do Anki (com separador Tab, HTML, tags e hierarquia de baralhos por matéria/assunto).
            </p>
            <div className="fc-field-wrap">
              <div className="fc-field-head"><label>Quais flashcards exportar</label></div>
              <Select
                value={exportScope}
                onChange={setExportScope}
                ariaLabel="Quais flashcards exportar"
                options={[
                  { value: 'all', label: `Todos os flashcards (${cards.length})` },
                  ...subjects
                    .filter((s) => exportScope === s.id || cards.some((c) => c.subjectId === s.id))
                    .map((s) => {
                      const n = cards.filter((c) => c.subjectId === s.id).length;
                      return { value: s.id, label: `${s.name} (${n})`, dotColor: inkHex(s.ink) };
                    }),
                  ...(exportScope === '_none' || cards.some((c) => !c.subjectId)
                    ? [{ value: '_none', label: `Sem matéria (${cards.filter((c) => !c.subjectId).length})` }]
                    : []),
                ]}
              />
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn primary" onClick={handleExportAnki} disabled={exportList.length === 0}>
                <Download size={14} />Exportar para Anki (.txt)
              </button>
              <button type="button" className="btn" onClick={handleExportJson} disabled={exportList.length === 0}>
                <Download size={14} />Exportar backup (.json)
              </button>
            </div>
            <div className="fc-field-wrap" style={{ marginTop: 4 }}>
              <div className="fc-field-head">
                <label>Manter as mesmas cores (negrito / itálico / sublinhado) dentro do Anki</label>
                <button type="button" className="btn sm" onClick={copyCss}>
                  {copiedCss ? <Check size={13} /> : <Copy size={13} />}
                  {copiedCss ? 'Copiado' : 'Copiar CSS'}
                </button>
              </div>
              <pre className="fc-code-box">{cssSnippet}</pre>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
