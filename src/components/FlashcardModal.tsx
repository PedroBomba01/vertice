import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Crop,
  Download,
  GripHorizontal,
  ImagePlus,
  Layers,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Quote,
  Sparkles,
  Subscript,
  Superscript,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge, type AiGeneratedFlashcard } from '../lib/bridge';
import { useFlashcardDraft, type ActiveFlashcardDraft, type FlashcardDraft } from '../lib/flashcardDraft';
import { useDelayedUnmount } from '../lib/motion';
import { compressImageBlobToDataUrl, startScreenSnip } from '../lib/snip';
import type { Flashcard, FlashcardKind } from '../lib/types';
import {
  clampFlashcardImageWidth,
  extractClozeIndices,
  extractClozeTerms,
  flashcardColorVars,
  flashcardImageHtml,
  hasFlashcardContent,
  removeClozeIndexFromHtml,
  renderClozeHtml,
  renderFlashcardHtml,
  resolveFlashcardSettings,
  sanitizeFlashcardHtml,
  stripHtmlToText,
} from '../lib/fsrs';
import { FlashcardImageResizer } from './FlashcardImageResizer';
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
import { Check as CheckBox, Collapse, Modal } from './ui';

// =============================================================================
// Editor Rico contentEditable com formatação semântica (Ctrl+B/I/U + Cloze)
// =============================================================================

function RichTextField({
  label,
  value,
  onChange,
  placeholder,
  allowCloze = false,
  compact = false,
  autoFocus = false,
  onCtrlEnter,
  onRequestSnip,
}: {
  label: string;
  value: string;
  onChange: (html: string) => void;
  placeholder: string;
  allowCloze?: boolean;
  compact?: boolean;
  autoFocus?: boolean;
  onCtrlEnter?: () => void;
  onRequestSnip?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tableBtnRef = useRef<HTMLButtonElement>(null);
  const tablePopRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const lastHtmlRef = useRef<string>(value);
  const [tablePicker, setTablePicker] = useState<{ left: number; top: number } | null>(null);
  const [tableHover, setTableHover] = useState<{ rows: number; cols: number }>({ rows: 2, cols: 2 });
  const [tableWithHeader, setTableWithHeader] = useState(true);
  const [fmtActive, setFmtActive] = useState({
    bold: false,
    italic: false,
    underline: false,
    ul: false,
    ol: false,
    quote: false,
    sup: false,
    sub: false,
    table: false,
    tableHasHeader: false,
  });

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

  const refreshFmtState = () => {
    const el = ref.current;
    if (!el || document.activeElement !== el) {
      setFmtActive((cur) =>
        cur.bold || cur.italic || cur.underline || cur.ul || cur.ol || cur.quote || cur.sup || cur.sub || cur.table
          ? {
              bold: false,
              italic: false,
              underline: false,
              ul: false,
              ol: false,
              quote: false,
              sup: false,
              sub: false,
              table: false,
              tableHasHeader: false,
            }
          : cur,
      );
      return;
    }
    const sel = window.getSelection();
    const anchorEl =
      sel && sel.rangeCount > 0
        ? (sel.anchorNode?.nodeType === 1 ? (sel.anchorNode as HTMLElement) : sel.anchorNode?.parentElement)
        : null;
    const inQuote = Boolean(anchorEl && el.contains(anchorEl) && anchorEl.closest('blockquote'));
    const activeTable = getActiveTableCell();
    const next = {
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
      ul: document.queryCommandState('insertUnorderedList'),
      ol: document.queryCommandState('insertOrderedList'),
      quote: inQuote,
      sup: document.queryCommandState('superscript'),
      sub: document.queryCommandState('subscript'),
      table: Boolean(activeTable),
      tableHasHeader: activeTable ? tableHasHeaderRow(activeTable.table) : false,
    };
    setFmtActive((cur) =>
      cur.bold === next.bold &&
      cur.italic === next.italic &&
      cur.underline === next.underline &&
      cur.ul === next.ul &&
      cur.ol === next.ol &&
      cur.quote === next.quote &&
      cur.sup === next.sup &&
      cur.sub === next.sub &&
      cur.table === next.table &&
      cur.tableHasHeader === next.tableHasHeader
        ? cur
        : next,
    );
  };

  useEffect(() => {
    const onSelChange = () => refreshFmtState();
    document.addEventListener('selectionchange', onSelChange);
    return () => document.removeEventListener('selectionchange', onSelChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value !== lastHtmlRef.current) {
      el.innerHTML = sanitizeFlashcardHtml(value);
      lastHtmlRef.current = value;
    }
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = sanitizeFlashcardHtml(value);
    lastHtmlRef.current = value;
    if (autoFocus) {
      setTimeout(() => {
        el.focus();
      }, 30);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sync = () => {
    const el = ref.current;
    if (!el) return;
    const raw = el.innerHTML;
    const keep = hasFlashcardContent(raw) || /<table\b/i.test(raw);
    const clean = keep ? sanitizeFlashcardHtml(raw) : '';
    lastHtmlRef.current = clean;
    onChange(clean);
  };

  const insertImageDataUrl = (dataUrl: string) => {
    const el = ref.current;
    const html = flashcardImageHtml(dataUrl, 'Imagem');
    if (!el || !html) return;
    el.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      document.execCommand('insertHTML', false, html);
    } else {
      el.innerHTML = `${el.innerHTML}${el.innerHTML ? '<br>' : ''}${html}`;
    }
    sync();
  };

  const applyCmd = (
    cmd:
      | 'bold'
      | 'italic'
      | 'underline'
      | 'insertUnorderedList'
      | 'insertOrderedList'
      | 'superscript'
      | 'subscript'
      | 'indent'
      | 'outdent',
  ) => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    document.execCommand(cmd, false);
    sync();
    refreshFmtState();
  };

  const toggleBlockquote = () => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    const sel = window.getSelection();
    const anchorEl =
      sel && sel.rangeCount > 0
        ? (sel.anchorNode?.nodeType === 1 ? (sel.anchorNode as HTMLElement) : sel.anchorNode?.parentElement)
        : null;
    const inQuote = Boolean(anchorEl && el.contains(anchorEl) && anchorEl.closest('blockquote'));
    document.execCommand('formatBlock', false, inQuote ? 'div' : 'blockquote');
    sync();
    refreshFmtState();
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

    // Usa cloneContents() (sem mutar o DOM fora do histórico nativo) para que
    // document.execCommand('insertHTML') substitua a seleção em 1 única ação desfazível via Ctrl+Z
    const frag = range.cloneContents();
    const tmp = document.createElement('div');
    tmp.appendChild(frag);
    const rawSelected = tmp.innerHTML;
    const leadMatch = /^(\s|&nbsp;)+/.exec(rawSelected);
    const trailMatch = /(\s|&nbsp;)+$/.exec(rawSelected);
    const lead = leadMatch ? leadMatch[0] : '';
    const trail = trailMatch && (!leadMatch || trailMatch.index >= lead.length) ? trailMatch[0] : '';
    const core = rawSelected.slice(lead.length, rawSelected.length - trail.length);
    const wrapped = core ? `${lead}{{c${nextIdx}::${core}}}${trail}` : `{{c${nextIdx}::trecho}}`;
    document.execCommand('insertHTML', false, wrapped);
    sync();
    refreshFmtState();
  };

  const toggleTablePicker = () => {
    if (tablePicker) {
      setTablePicker(null);
      return;
    }
    const el = ref.current;
    const sel = window.getSelection();
    if (el && sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    } else {
      savedRangeRef.current = null;
    }
    const btn = tableBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const popW = 196;
    const popH = 224;
    const pad = 10;
    const left = Math.max(pad, Math.min(window.innerWidth - popW - pad, rect.right - popW));
    const below = rect.bottom + 6;
    const top = below + popH <= window.innerHeight - pad ? below : Math.max(pad, rect.top - popH - 6);
    setTableHover({ rows: 2, cols: 2 });
    setTablePicker({ left, top });
  };

  const insertTable = (rows: number, cols: number, withHeader: boolean) => {
    const el = ref.current;
    if (!el) return;
    setTablePicker(null);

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

    el.focus();
    const saved = savedRangeRef.current;
    savedRangeRef.current = null;

    let insertedAfterTable: HTMLTableElement | null = null;
    if (saved && el.contains(saved.commonAncestorContainer)) {
      const ancEl =
        saved.commonAncestorContainer.nodeType === 1
          ? (saved.commonAncestorContainer as HTMLElement)
          : saved.commonAncestorContainer.parentElement;
      const existingTable = ancEl?.closest('table') as HTMLTableElement | null;
      if (existingTable && el.contains(existingTable)) {
        insertedAfterTable = existingTable;
      }
    }

    if (insertedAfterTable) {
      insertedAfterTable.after(table);
    } else if (saved && el.contains(saved.commonAncestorContainer)) {
      saved.deleteContents();
      saved.insertNode(table);
    } else {
      el.appendChild(table);
    }

    // Garante um parágrafo logo após a tabela para o usuário conseguir continuar digitando abaixo dela
    if (!table.nextSibling) {
      const spacer = document.createElement('div');
      spacer.innerHTML = '<br>';
      table.after(spacer);
    }

    const firstCell = table.querySelector<HTMLTableCellElement>('th, td');
    focusCell(firstCell);
    sync();
    refreshFmtState();
  };

  const addTableRow = (where: 'above' | 'below' = 'below', focusFirstCol = false) => {
    const info = getActiveTableCell();
    if (!info) return;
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
    sync();
    refreshFmtState();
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
    sync();
    refreshFmtState();
  };

  const addTableCol = () => {
    const info = getActiveTableCell();
    if (!info) return;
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
    sync();
    refreshFmtState();
  };

  const removeTableCol = () => {
    const info = getActiveTableCell();
    if (!info) return;
    const { table, row, colIndex } = info;
    if (row.cells.length <= 1) {
      removeTable();
      return;
    }
    for (const r of Array.from(table.rows)) {
      if (colIndex < r.cells.length) r.cells[colIndex].remove();
    }
    focusCell(row.cells[Math.min(colIndex, row.cells.length - 1)]);
    sync();
    refreshFmtState();
  };

  const toggleTableHeader = () => {
    const info = getActiveTableCell();
    if (!info) return;
    const { table, row, colIndex } = info;
    const allRows = Array.from(table.rows);
    const firstRow = allRows[0];
    if (!firstRow) return;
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
    sync();
    refreshFmtState();
  };

  const removeTable = () => {
    const el = ref.current;
    const info = getActiveTableCell();
    if (!el || !info) return;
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
    sync();
    refreshFmtState();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      onCtrlEnter?.();
      return;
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
    if (mod && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        applyCmd('bold');
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        applyCmd('italic');
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        applyCmd('underline');
        return;
      }
    }
    if (mod && e.shiftKey && !e.altKey) {
      if (e.key === '7' || e.code === 'Digit7') {
        e.preventDefault();
        applyCmd('insertOrderedList');
        return;
      }
      if (e.key === '8' || e.code === 'Digit8') {
        e.preventDefault();
        applyCmd('insertUnorderedList');
        return;
      }
    }
    if (allowCloze && mod && e.shiftKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      wrapCloze(e.altKey);
    }
  };

  return (
    <div className="fc-field-wrap">
      <div className="fc-field-head">
        <label>{label}</label>
        <div className="fc-fmt-bar" role="toolbar" aria-label={`Formatação de ${label}`}>
          <button
            type="button"
            className={`fc-fmt-btn bold${fmtActive.bold ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); applyCmd('bold'); }}
            title="Negrito (Ctrl+B)"
            aria-label="Negrito"
            aria-pressed={fmtActive.bold}
          >
            B
          </button>
          <button
            type="button"
            className={`fc-fmt-btn italic${fmtActive.italic ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); applyCmd('italic'); }}
            title="Itálico (Ctrl+I)"
            aria-label="Itálico"
            aria-pressed={fmtActive.italic}
          >
            I
          </button>
          <button
            type="button"
            className={`fc-fmt-btn underline${fmtActive.underline ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); applyCmd('underline'); }}
            title="Sublinhado (Ctrl+U)"
            aria-label="Sublinhado"
            aria-pressed={fmtActive.underline}
          >
            U
          </button>

          <span className="fc-fmt-sep" aria-hidden="true" />

          <button
            type="button"
            className={`fc-fmt-btn${fmtActive.ul ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); applyCmd('insertUnorderedList'); }}
            title="Lista com marcadores (Ctrl+Shift+8)"
            aria-label="Lista com marcadores"
            aria-pressed={fmtActive.ul}
          >
            <List size={13} />
          </button>
          <button
            type="button"
            className={`fc-fmt-btn${fmtActive.ol ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); applyCmd('insertOrderedList'); }}
            title="Lista ordenada / numerada (Ctrl+Shift+7)"
            aria-label="Lista ordenada"
            aria-pressed={fmtActive.ol}
          >
            <ListOrdered size={13} />
          </button>
          <button
            type="button"
            className={`fc-fmt-btn${fmtActive.quote ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); toggleBlockquote(); }}
            title="Citação ou destaque"
            aria-label="Citação"
            aria-pressed={fmtActive.quote}
          >
            <Quote size={12} />
          </button>
          <button
            type="button"
            className={`fc-fmt-btn${fmtActive.sup ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); applyCmd('superscript'); }}
            title="Sobrescrito (ex.: m², 10³)"
            aria-label="Sobrescrito"
            aria-pressed={fmtActive.sup}
          >
            <Superscript size={13} />
          </button>
          <button
            type="button"
            className={`fc-fmt-btn${fmtActive.sub ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); applyCmd('subscript'); }}
            title="Subscrito (ex.: H₂O)"
            aria-label="Subscrito"
            aria-pressed={fmtActive.sub}
          >
            <Subscript size={13} />
          </button>
          <button
            ref={tableBtnRef}
            type="button"
            className={`fc-fmt-btn${fmtActive.table || tablePicker ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); toggleTablePicker(); }}
            title="Inserir tabela"
            aria-label="Inserir tabela"
            aria-expanded={Boolean(tablePicker)}
            aria-haspopup="dialog"
          >
            <Table2 size={13} />
          </button>

          {allowCloze && (
            <>
              <span className="fc-fmt-sep" aria-hidden="true" />
              <button
                type="button"
                className="fc-fmt-btn cloze"
                onMouseDown={(e) => { e.preventDefault(); wrapCloze(e.altKey); }}
                title="Criar omissão Cloze (Ctrl+Shift+C · Alt para mesmo índice)"
                aria-label="Criar omissão Cloze"
              >
                […]
              </button>
            </>
          )}

          <span className="fc-fmt-sep" aria-hidden="true" />

          {onRequestSnip && (
            <button
              type="button"
              className="fc-fmt-btn"
              onMouseDown={(e) => { e.preventDefault(); onRequestSnip(); }}
              title="Tirar print de uma área da tela e inserir neste campo"
              aria-label="Tirar print da tela"
            >
              <Crop size={12} />
            </button>
          )}
          <button
            type="button"
            className="fc-fmt-btn"
            onMouseDown={(e) => { e.preventDefault(); fileInputRef.current?.click(); }}
            title="Inserir imagem do computador (ou cole com Ctrl+V)"
            aria-label="Inserir imagem"
          >
            <ImagePlus size={12} />
          </button>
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
        </div>
      </div>
      {fmtActive.table && (
        <div className="fc-table-bar" role="toolbar" aria-label="Controles da tabela">
          <span className="fc-table-bar-lbl">Tabela</span>
          <button
            type="button"
            className="fc-table-bar-btn"
            onMouseDown={(e) => { e.preventDefault(); addTableRow('below'); }}
            title="Adicionar linha abaixo (ou pressione Tab na última célula)"
          >
            + Linha
          </button>
          <button
            type="button"
            className="fc-table-bar-btn"
            onMouseDown={(e) => { e.preventDefault(); removeTableRow(); }}
            title="Remover linha atual"
          >
            − Linha
          </button>
          <span className="fc-fmt-sep" aria-hidden="true" />
          <button
            type="button"
            className="fc-table-bar-btn"
            onMouseDown={(e) => { e.preventDefault(); addTableCol(); }}
            title="Adicionar coluna à direita"
          >
            + Coluna
          </button>
          <button
            type="button"
            className="fc-table-bar-btn"
            onMouseDown={(e) => { e.preventDefault(); removeTableCol(); }}
            title="Remover coluna atual"
          >
            − Coluna
          </button>
          <span className="fc-fmt-sep" aria-hidden="true" />
          <button
            type="button"
            className={`fc-table-bar-btn${fmtActive.tableHasHeader ? ' on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); toggleTableHeader(); }}
            title="Ativar ou desativar linha de cabeçalho"
            aria-pressed={fmtActive.tableHasHeader}
          >
            Cabeçalho
          </button>
          <button
            type="button"
            className="fc-table-bar-btn danger"
            onMouseDown={(e) => { e.preventDefault(); removeTable(); }}
            title="Excluir tabela"
            aria-label="Excluir tabela"
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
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
                      insertTable(r, c, tableWithHeader);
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
      <div
        ref={ref}
        contentEditable
        suppressContentEditableWarning
        className={`fc-rich fc-rich-input${compact ? ' compact' : ''}`}
        data-placeholder={placeholder}
        onInput={() => {
          sync();
          refreshFmtState();
        }}
        onFocus={refreshFmtState}
        onBlur={() => {
          sync();
          refreshFmtState();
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
          if (html && /<(b|strong|i|em|u|ul|ol|li|sup|sub|blockquote|table)\b/i.test(html)) {
            document.execCommand('insertHTML', false, sanitizeFlashcardHtml(html));
          } else {
            document.execCommand('insertText', false, text);
          }
          sync();
        }}
      />
      <FlashcardImageResizer
        containerRef={ref}
        clipRef={ref}
        zIndex={48}
        onCommitSize={(img, widthPct) => {
          if (widthPct === null) {
            img.removeAttribute('style');
          } else {
            img.setAttribute('style', `width: ${clampFlashcardImageWidth(widthPct)}%`);
          }
          sync();
        }}
        onDeleteImage={(img) => {
          img.remove();
          sync();
        }}
      />
    </div>
  );
}

// =============================================================================
// Widget Flutuante de Criação / Edição + Geração assistida por IA
// (móvel, redimensionável, minimizável e utilizável sobre qualquer aba)
// =============================================================================

type FcResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface FcWidgetRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const FC_WIDGET_STORAGE_KEY = 'vertice-fc-widget-rect-v1';
const FC_MIN_W = 360;
const FC_MIN_H = 320;
const FC_DEFAULT_W = 500;
const FC_DEFAULT_H = 620;
const FC_PAD = 12;
const FC_MIN_TOP = 42;
const FC_COLLAPSED_H = 44;

const FC_CURSOR_BY_DIR: Record<FcResizeDir, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};

function clampFcRect(r: FcWidgetRect, collapsed = false): FcWidgetRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxW = Math.max(FC_MIN_W, vw - FC_PAD * 2);
  const maxH = Math.max(FC_MIN_H, vh - FC_MIN_TOP - FC_PAD);
  const w = Math.max(Math.min(FC_MIN_W, maxW), Math.min(r.w, maxW));
  const h = Math.max(Math.min(FC_MIN_H, maxH), Math.min(r.h, maxH));
  const effH = collapsed ? FC_COLLAPSED_H : h;
  const maxX = Math.max(FC_PAD, vw - w - FC_PAD);
  const maxY = Math.max(FC_MIN_TOP, vh - effH - FC_PAD);
  const x = Math.max(FC_PAD, Math.min(r.x, maxX));
  const y = Math.max(FC_MIN_TOP, Math.min(r.y, maxY));
  return { x, y, w, h };
}

function loadFcWidgetRect(): FcWidgetRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const fallback = { x: vw - FC_DEFAULT_W - 24, y: 56, w: FC_DEFAULT_W, h: FC_DEFAULT_H };
  try {
    const raw = localStorage.getItem(FC_WIDGET_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (
        typeof p?.w === 'number' && typeof p?.h === 'number'
        && Number.isFinite(p.w) && Number.isFinite(p.h)
      ) {
        const x = typeof p.x === 'number' && Number.isFinite(p.x) ? p.x : vw - p.w - 24;
        const y = typeof p.y === 'number' && Number.isFinite(p.y) ? p.y : 56;
        return clampFcRect({ x, y, w: p.w, h: p.h });
      }
    }
  } catch {}
  return clampFcRect(fallback);
}

function saveFcWidgetRect(r: FcWidgetRect) {
  try {
    localStorage.setItem(
      FC_WIDGET_STORAGE_KEY,
      JSON.stringify({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }),
    );
  } catch {}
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
  const theme = useStore((s) => s.data.settings.theme) || 'dark';
  const fcSettings = resolveFlashcardSettings(useStore((s) => s.data.settings.flashcards));
  const { addFlashcard, addFlashcardsBatch, updateFlashcard, notify } = useStore.getState();

  const draftId = 'id' in draft ? draft.id : 0;
  const editing = draft.editCard;
  const [kind, setKind] = useState<FlashcardKind>(editing?.kind ?? draft.kind ?? 'basic');
  const [front, setFront] = useState(editing?.front ?? draft.front ?? '');
  const [back, setBack] = useState(editing?.back ?? draft.back ?? '');
  const [extra, setExtra] = useState(editing?.extra ?? draft.extra ?? '');
  const [subjectId, setSubjectId] = useState(editing?.subjectId ?? draft.subjectId ?? '');
  const [topicId, setTopicId] = useState(editing?.topicId ?? draft.topicId ?? '');
  const [tagsText, setTagsText] = useState((editing?.tags ?? draft.tags ?? []).join(', '));
  const [keepOpen, setKeepOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [snipHidden, setSnipHidden] = useState(false);

  // Estado do widget flutuante (posição, tamanho, expandir e minimizar)
  const [rect, setRect] = useState<FcWidgetRect>(() => loadFcWidgetRect());
  const [expanded, setExpanded] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [boundsAnim, setBoundsAnim] = useState(false);
  const [interaction, setInteraction] = useState<{ kind: 'drag' | 'resize'; cursor: string } | null>(null);

  const widgetRef = useRef<HTMLDivElement>(null);
  const rectRef = useRef<FcWidgetRect>(rect);
  const prevRectRef = useRef<FcWidgetRect | null>(null);
  const boundsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDraftIdRef = useRef<number>(draftId);
  rectRef.current = rect;

  // Assistente de geração com IA
  const [aiOpen, setAiOpen] = useState(Boolean(!editing && draft.aiSourceText));
  const [aiText, setAiText] = useState(draft.aiSourceText || '');
  const [aiMode, setAiMode] = useState<'mixed' | 'basic' | 'cloze'>('mixed');
  const [aiCount, setAiCount] = useState(3);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<(AiGeneratedFlashcard & { selected: boolean })[]>([]);

  // Quando um novo rascunho/edição chega com o widget já aberto, atualiza os campos
  useEffect(() => {
    if (draftId === lastDraftIdRef.current) return;
    lastDraftIdRef.current = draftId;
    const nextEdit = draft.editCard;
    setKind(nextEdit?.kind ?? draft.kind ?? 'basic');
    setFront(nextEdit?.front ?? draft.front ?? '');
    setBack(nextEdit?.back ?? draft.back ?? '');
    setExtra(nextEdit?.extra ?? draft.extra ?? '');
    setSubjectId(nextEdit?.subjectId ?? draft.subjectId ?? '');
    setTopicId(nextEdit?.topicId ?? draft.topicId ?? '');
    setTagsText((nextEdit?.tags ?? draft.tags ?? []).join(', '));
    setAiOpen(Boolean(!nextEdit && draft.aiSourceText));
    setAiText(draft.aiSourceText || '');
    setAiError(null);
    setAiSuggestions([]);
    setMinimized(false);
    setFormKey((k) => k + 1);
  }, [draftId, draft]);

  // Ao chamar openFlashcardModal() novamente com o widget minimizado, restaura
  useEffect(() => {
    if (focusSeq > 0) setMinimized(false);
  }, [focusSeq]);

  // Mantém o widget sempre dentro da janela quando ela mudar de tamanho
  useEffect(() => {
    const onResize = () => setRect((cur) => clampFcRect(cur, minimized));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [minimized]);

  useEffect(() => () => {
    if (boundsTimerRef.current) clearTimeout(boundsTimerRef.current);
  }, []);

  // Evita conflito com regiões arrastáveis da janela do Electron durante drag/resize
  useEffect(() => {
    const active = Boolean(interaction);
    document.documentElement.classList.toggle('tasks-dragging', active);
    return () => {
      document.documentElement.classList.remove('tasks-dragging');
    };
  }, [interaction]);

  const selectedSubject = useMemo(() => subjects.find((s) => s.id === subjectId), [subjects, subjectId]);
  const colorVars = useMemo(() => flashcardColorVars(fcSettings, theme) as CSSProperties, [fcSettings, theme]);
  const clozeIndices = useMemo(() => (kind === 'cloze' ? extractClozeIndices(front) : []), [kind, front]);
  const confirmedRemovedClozesRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    confirmedRemovedClozesRef.current = new Set();
  }, [draftId, editing?.clozeIndex]);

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

  const parsedTags = () =>
    tagsText
      .split(/[,;]+/)
      .map((t) => t.trim())
      .filter(Boolean);

  const canSave = useMemo(() => {
    const hasFront = hasFlashcardContent(front);
    if (!hasFront) return false;
    if (kind === 'cloze') return clozeIndices.length > 0;
    return hasFlashcardContent(back);
  }, [front, back, kind, clozeIndices.length]);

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

  if (snipHidden) return null;

  const currentRect = (): FcWidgetRect => {
    if (rectRef.current) return rectRef.current;
    const box = widgetRef.current;
    if (box) {
      const br = box.getBoundingClientRect();
      return { x: br.left, y: br.top, w: br.width, h: br.height };
    }
    return loadFcWidgetRect();
  };

  const startDrag = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const init = currentRect();
    let latest = init;
    setInteraction({ kind: 'drag', cursor: 'grabbing' });

    const onMove = (ev: MouseEvent) => {
      latest = clampFcRect(
        {
          ...init,
          x: init.x + (ev.clientX - startX),
          y: init.y + (ev.clientY - startY),
        },
        minimized,
      );
      setRect(latest);
    };
    const onUp = () => {
      setInteraction(null);
      saveFcWidgetRect(latest);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  const startResize = (dir: FcResizeDir, e: ReactMouseEvent) => {
    if (e.button !== 0 || minimized) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const init = currentRect();
    let latest = init;
    setExpanded(false);
    setInteraction({ kind: 'resize', cursor: FC_CURSOR_BY_DIR[dir] });

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let { x, y, w, h } = init;

      if (dir.includes('e')) {
        w = Math.max(FC_MIN_W, Math.min(vw - x - FC_PAD, init.w + dx));
      }
      if (dir.includes('s')) {
        h = Math.max(FC_MIN_H, Math.min(vh - y - FC_PAD, init.h + dy));
      }
      if (dir.includes('w')) {
        const maxLeft = init.x + init.w - FC_MIN_W;
        const newX = Math.max(FC_PAD, Math.min(maxLeft, init.x + dx));
        w = init.w + (init.x - newX);
        x = newX;
      }
      if (dir.includes('n')) {
        const maxTop = init.y + init.h - FC_MIN_H;
        const newY = Math.max(FC_MIN_TOP, Math.min(maxTop, init.y + dy));
        h = init.h + (init.y - newY);
        y = newY;
      }

      latest = clampFcRect({ x, y, w, h });
      setRect(latest);
    };

    const onUp = () => {
      setInteraction(null);
      saveFcWidgetRect(latest);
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
    const vh = window.innerHeight;
    const cur = currentRect();

    setMinimized(false);
    if (boundsTimerRef.current) clearTimeout(boundsTimerRef.current);
    setBoundsAnim(true);
    boundsTimerRef.current = setTimeout(() => {
      boundsTimerRef.current = null;
      setBoundsAnim(false);
    }, 260);

    if (!expanded) {
      prevRectRef.current = cur;
      const targetW = Math.min(Math.max(660, Math.round(vw * 0.54)), vw - FC_PAD * 2);
      const targetH = Math.min(Math.max(680, Math.round(vh * 0.86)), vh - FC_MIN_TOP - FC_PAD);
      const next = clampFcRect({ x: cur.x + cur.w - targetW, y: cur.y, w: targetW, h: targetH });
      setRect(next);
      setExpanded(true);
    } else {
      const restore = prevRectRef.current || { x: vw - FC_DEFAULT_W - 24, y: 56, w: FC_DEFAULT_W, h: FC_DEFAULT_H };
      const next = clampFcRect(restore);
      setRect(next);
      saveFcWidgetRect(next);
      setExpanded(false);
    }
  };

  const toggleMinimize = () => {
    setMinimized((prev) => {
      const next = !prev;
      setRect((cur) => clampFcRect(cur, next));
      return next;
    });
  };

  const handleSave = async () => {
    if (!canSave) {
      notify(kind === 'cloze' ? 'Marque ao menos uma omissão com […] Cloze.' : 'Preencha a frente e o verso do flashcard.');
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
      }
      updateFlashcard(editing.id, {
        kind,
        front,
        back: kind === 'cloze' ? '' : back,
        extra: extra || undefined,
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
      back: kind === 'cloze' ? '' : back,
      extra: extra || undefined,
      subjectId: subjectId || undefined,
      topicId: topicId || undefined,
      tags,
      source: draft.source,
    });
    notify(ids.length > 1 ? `${ids.length} flashcards Cloze criados.` : 'Flashcard criado.');
    if (keepOpen) {
      setFront('');
      setBack('');
      setExtra('');
      setFormKey((k) => k + 1);
    } else {
      onClose();
    }
  };

  const runAiGenerate = async () => {
    const clean = aiText.trim();
    if (!clean) {
      setAiError('Cole ou informe um trecho de estudo para gerar flashcards.');
      return;
    }
    setAiLoading(true);
    setAiError(null);
    const topicTitle = selectedSubject?.topics.find((t) => t.id === topicId)?.title;
    const res = await bridge.generateFlashcards({
      text: clean,
      subjectName: selectedSubject?.name,
      topicTitle,
      mode: aiMode,
      count: aiCount,
    });
    setAiLoading(false);
    if (!res.ok) {
      setAiError(res.error);
      return;
    }
    if (!res.cards.length) {
      setAiError('Nenhum card retornado. Tente enviar um trecho mais detalhado.');
      return;
    }
    setAiSuggestions(res.cards.map((c) => ({ ...c, selected: true })));
  };

  const saveSelectedAiCards = () => {
    const chosen = aiSuggestions.filter((c) => c.selected);
    if (!chosen.length) {
      notify('Selecione pelo menos um flashcard para salvar.');
      return;
    }
    const tags = parsedTags();
    const ids = addFlashcardsBatch(
      chosen.map((c) => ({
        kind: c.kind,
        front: c.front,
        back: c.back,
        extra: c.extra,
        subjectId: subjectId || undefined,
        topicId: topicId || undefined,
        tags,
        source: draft.source,
      })),
    );
    notify(ids.length === 1 ? '1 flashcard salvo.' : `${ids.length} flashcards salvos.`);
    onClose();
  };

  const selectedAiCount = aiSuggestions.filter((s) => s.selected).length;
  const interacting = Boolean(interaction);
  const narrow = rect.w < 430;
  const sourceLabel = draft.source?.title
    ? `${draft.source.title}${draft.source.page ? ` · p. ${draft.source.page}` : ''}`
    : '';

  return (
    <>
      {interacting && (
        <div
          className="fc-widget-shield"
          style={{ cursor: interaction?.cursor }}
          aria-hidden="true"
        />
      )}
      <aside
        ref={widgetRef}
        className={`fc-widget${interacting ? ' dragging' : ''}${boundsAnim && !interacting ? ' bounds-anim' : ''}${minimized ? ' minimized' : ''}${closing ? ' closing' : ''}`}
        style={{
          left: rect.x,
          top: rect.y,
          width: rect.w,
          height: minimized ? 'auto' : rect.h,
        }}
        role="dialog"
        aria-modal="false"
        aria-label={editing ? 'Editar flashcard' : 'Novo flashcard'}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        {!minimized && (
          <>
            <div className="ai-resizer n" onMouseDown={(e) => startResize('n', e)} />
            <div className="ai-resizer s" onMouseDown={(e) => startResize('s', e)} />
            <div className="ai-resizer e" onMouseDown={(e) => startResize('e', e)} />
            <div className="ai-resizer w" onMouseDown={(e) => startResize('w', e)} />
            <div className="ai-resizer ne" onMouseDown={(e) => startResize('ne', e)} />
            <div className="ai-resizer nw" onMouseDown={(e) => startResize('nw', e)} />
            <div className="ai-resizer sw" onMouseDown={(e) => startResize('sw', e)} />
            <div className="ai-resizer se" onMouseDown={(e) => startResize('se', e)} title="Arraste para ajustar o tamanho" />
          </>
        )}

        <div
          className="fc-widget-head"
          onMouseDown={startDrag}
          onDragStart={(e) => e.preventDefault()}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            if (minimized) toggleMinimize();
            else toggleExpand();
          }}
          title="Arraste para mover o widget"
        >
          <div className="fc-widget-title">
            <Layers size={14} className="web-ai-ico" />
            <b>{editing ? 'Editar flashcard' : 'Novo flashcard'}</b>
            {sourceLabel && <span className="fc-widget-source" title={sourceLabel}>{sourceLabel}</span>}
          </div>
          <div className="fc-widget-head-acts">
            <GripHorizontal size={14} className="web-ai-grip" aria-hidden="true" />
            <button
              type="button"
              className="icon-btn sm"
              onClick={toggleMinimize}
              aria-label={minimized ? 'Restaurar widget de flashcard' : 'Recolher widget de flashcard'}
              title={minimized ? 'Restaurar' : 'Recolher'}
            >
              {minimized ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            <button
              type="button"
              className="icon-btn sm"
              onClick={toggleExpand}
              aria-label={expanded ? 'Restaurar tamanho do widget' : 'Expandir widget'}
              title={expanded ? 'Restaurar tamanho' : 'Expandir'}
            >
              {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
            <button
              type="button"
              className="icon-btn sm"
              onClick={onClose}
              aria-label="Fechar widget de flashcard"
              title="Fechar (Esc)"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {!minimized && (
          <>
            <div className="fc-widget-body" style={colorVars}>
              <div className="fc-editor-form">
                {(!editing || (kind === 'basic' && (hasFlashcardContent(front) || hasFlashcardContent(back)))) && (
                  <div className="fc-editor-toprow">
                    {!editing && (
                      <div className="seg" role="tablist" aria-label="Tipo do flashcard">
                        <button
                          type="button"
                          role="tab"
                          aria-pressed={kind === 'basic'}
                          onClick={() => setKind('basic')}
                        >
                          Básico
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-pressed={kind === 'cloze'}
                          onClick={() => setKind('cloze')}
                        >
                          Omissão (Cloze)
                        </button>
                      </div>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginLeft: editing ? 'auto' : undefined }}>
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
                      {!editing && (
                        <button
                          type="button"
                          className={`btn sm${aiOpen ? ' primary' : ''}`}
                          onClick={() => setAiOpen((v) => !v)}
                        >
                          <Sparkles size={13} />
                          {aiOpen ? 'Ocultar IA' : 'Gerar com IA'}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {!editing && (
                  <Collapse open={aiOpen}>
                    <div className="fc-ai-panel">
                      <div className="fc-field-head">
                        <label>Trecho de estudo para a IA transformar em flashcards</label>
                        <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>Você escolhe quais cards aprovar</span>
                      </div>
                      <textarea
                        className="field"
                        rows={3}
                        value={aiText}
                        onChange={(e) => setAiText(e.target.value)}
                        placeholder="Cole um artigo de lei, trecho de PDF, resumo ou explicação de questão…"
                      />
                      <div className="fc-ai-controls">
                        <select className="field" style={{ width: 'auto' }} value={aiMode} onChange={(e) => setAiMode(e.target.value as any)}>
                          <option value="mixed">Misto (Básico + Cloze)</option>
                          <option value="basic">Apenas Frente / Verso</option>
                          <option value="cloze">Apenas Omissão (Cloze)</option>
                        </select>
                        <select className="field" style={{ width: 'auto' }} value={aiCount} onChange={(e) => setAiCount(Number(e.target.value))}>
                          {[1, 2, 3, 4, 5, 6].map((n) => (
                            <option key={n} value={n}>{n} {n === 1 ? 'card' : 'cards'}</option>
                          ))}
                        </select>
                        <button type="button" className="btn sm primary" disabled={aiLoading} onClick={runAiGenerate}>
                          <Sparkles size={13} />
                          {aiLoading ? 'Gerando…' : 'Sugerir flashcards'}
                        </button>
                        {aiSuggestions.length > 0 && (
                          <button type="button" className="btn sm ghost" onClick={() => setAiSuggestions([])}>
                            Voltar ao editor manual
                          </button>
                        )}
                      </div>
                      {aiError && <p style={{ margin: 0, fontSize: 12.5, color: 'var(--red)' }}>{aiError}</p>}
                      {aiSuggestions.length > 0 && (
                        <div className="fc-ai-list">
                          {aiSuggestions.map((item, idx) => (
                            <div key={idx} className={`fc-ai-item${item.selected ? '' : ' off'}`}>
                              <CheckBox
                                on={item.selected}
                                onChange={(on) => setAiSuggestions((prev) => prev.map((x, i) => (i === idx ? { ...x, selected: on } : x)))}
                                label={`Selecionar sugestão ${idx + 1}`}
                              />
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                                <div style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                                  {item.kind === 'cloze' ? 'Omissão (Cloze)' : 'Básico'}
                                </div>
                                <div
                                  className="fc-rich"
                                  style={{ fontSize: 13.5 }}
                                  dangerouslySetInnerHTML={{
                                    __html: item.kind === 'cloze'
                                      ? renderClozeHtml(item.front, extractClozeIndices(item.front)[0] || 1, true)
                                      : renderFlashcardHtml(item.front),
                                  }}
                                />
                                {item.kind === 'basic' && item.back && (
                                  <div
                                    className="fc-rich"
                                    style={{ fontSize: 13, color: 'var(--text-2)', paddingTop: 4, borderTop: '1px solid var(--line)' }}
                                    dangerouslySetInnerHTML={{ __html: renderFlashcardHtml(item.back) }}
                                  />
                                )}
                                {item.extra && (
                                  <div
                                    className="fc-rich"
                                    style={{ fontSize: 12, color: 'var(--text-3)' }}
                                    dangerouslySetInnerHTML={{ __html: renderFlashcardHtml(item.extra) }}
                                  />
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </Collapse>
                )}

                {aiSuggestions.length === 0 && (
                  <div key={formKey} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <RichTextField
                      label={kind === 'cloze' ? 'Texto com omissões' : 'Frente (pergunta)'}
                      value={front}
                      onChange={setFront}
                      allowCloze={kind === 'cloze'}
                      autoFocus={!aiOpen}
                      onCtrlEnter={handleSave}
                      onRequestSnip={() => snipIntoField('front')}
                      placeholder={
                        kind === 'cloze'
                          ? 'Digite a frase, selecione a palavra-chave e aperte Ctrl+Shift+C para criar a lacuna {{c1::...}}.'
                          : 'Pergunta objetiva, trecho ou print (Ctrl+V para colar imagem)…'
                      }
                    />

                    {kind === 'cloze' ? (
                      clozeIndices.length > 0 && (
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
                      )
                    ) : (
                      <RichTextField
                        label="Verso (resposta)"
                        value={back}
                        onChange={setBack}
                        onCtrlEnter={handleSave}
                        onRequestSnip={() => snipIntoField('back')}
                        placeholder="Resposta concisa, explicação ou print (Ctrl+V para colar imagem)."
                      />
                    )}

                    <RichTextField
                      label="Observações"
                      value={extra}
                      onChange={setExtra}
                      compact
                      onCtrlEnter={handleSave}
                      onRequestSnip={() => snipIntoField('extra')}
                      placeholder="Súmula, artigo de lei, exceção ou dica rápida…"
                    />
                  </div>
                )}

                <div className={`fc-meta-grid${narrow ? ' single' : ''}`}>
                  <div className="fc-field-wrap">
                    <div className="fc-field-head"><label>Matéria</label></div>
                    <select
                      className="field"
                      value={subjectId}
                      onChange={(e) => {
                        setSubjectId(e.target.value);
                        setTopicId('');
                      }}
                    >
                      <option value="">Sem matéria</option>
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="fc-field-wrap">
                    <div className="fc-field-head"><label>Assunto</label></div>
                    <select
                      className="field"
                      value={topicId}
                      disabled={!selectedSubject}
                      onChange={(e) => setTopicId(e.target.value)}
                    >
                      <option value="">Geral da matéria</option>
                      {(selectedSubject?.topics || []).map((t) => (
                        <option key={t.id} value={t.id}>{t.title}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="fc-field-wrap">
                  <div className="fc-field-head">
                    <label>Tags (opcional, separadas por vírgula)</label>
                  </div>
                  <input
                    className="field"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="Ex.: lei-seca, prazo, sumula"
                  />
                </div>
              </div>
            </div>

            <div className="fc-widget-foot">
              {!editing && !aiSuggestions.length && (
                <label className="fc-widget-keep">
                  <CheckBox on={keepOpen} onChange={setKeepOpen} label="Criar outro em seguida" />
                  <span>Criar outro</span>
                </label>
              )}
              <div className="fc-widget-foot-acts">
                <button type="button" className="btn sm ghost" onClick={onClose}>Cancelar</button>
                {aiSuggestions.length > 0 ? (
                  <button
                    type="button"
                    className="btn sm primary"
                    disabled={selectedAiCount === 0}
                    onClick={saveSelectedAiCards}
                  >
                    Salvar {selectedAiCount} {selectedAiCount === 1 ? 'card' : 'cards'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn sm primary"
                    disabled={!canSave}
                    onClick={handleSave}
                  >
                    {editing ? 'Salvar alterações' : 'Salvar flashcard'}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </aside>
    </>
  );
}

// Host global montado em App.tsx para capturar flashcards em widget flutuante sobre qualquer aba
export function FlashcardDraftHost() {
  const draft = useFlashcardDraft((s) => s.draft);
  const focusSeq = useFlashcardDraft((s) => s.focusSeq);
  const close = useFlashcardDraft((s) => s.close);
  const { rendered: activeDraft, closing } = useDelayedUnmount(draft, 185);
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
  const { addFlashcardsBatch, addSubject, notify } = useStore.getState();

  const [tab, setTab] = useState<'import' | 'export'>(initialTab);
  const [rawText, setRawText] = useState('');
  const [apkgParsed, setApkgParsed] = useState<ParsedAnkiImport | null>(null);
  const [apkgFileName, setApkgFileName] = useState<string | null>(null);
  const [apkgLoading, setApkgLoading] = useState(false);
  const [subjectId, setSubjectId] = useState(defaultSubjectId || '');
  const [topicId, setTopicId] = useState(defaultTopicId || '');
  const [deckMap, setDeckMap] = useState<Record<string, string>>({});
  const [exportScope, setExportScope] = useState(initialExportScope || defaultSubjectId || 'all');
  const [copiedCss, setCopiedCss] = useState(false);

  const selectedSubject = subjects.find((s) => s.id === subjectId);
  const textParsed = useMemo(() => parseAnkiImport(rawText), [rawText]);
  const parsed = apkgParsed ?? textParsed;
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
        kind: p.kind,
        header: p.header,
        front: p.front,
        back: p.back,
        extra: p.extra,
        tags: p.tags,
        subjectId: sid,
        topicId: tid,
      };
    });

    const ids = addFlashcardsBatch(batch);
    const createdNote = createdSubjectsCount > 0
      ? ` e ${createdSubjectsCount} ${createdSubjectsCount === 1 ? 'matéria criada' : 'matérias criadas'}`
      : '';
    notify(`${ids.length} ${ids.length === 1 ? 'flashcard importado' : 'flashcards importados'}${createdNote}.`);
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
                        <select
                          className="field"
                          value={val}
                          onChange={(e) => setDeckMap((prev) => ({ ...prev, [d.deckPath]: e.target.value }))}
                        >
                          <option value={createVal}>Criar matéria “{d.suggestedSubject}”</option>
                          <option value="">Sem matéria</option>
                          {subjects.map((s) => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="fc-meta-grid">
                <div className="fc-field-wrap">
                  <div className="fc-field-head"><label>Salvar na matéria</label></div>
                  <select className="field" value={subjectId} onChange={(e) => { setSubjectId(e.target.value); setTopicId(''); }}>
                    <option value="">Sem matéria</option>
                    {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div className="fc-field-wrap">
                  <div className="fc-field-head"><label>Assunto</label></div>
                  <select className="field" value={topicId} disabled={!selectedSubject} onChange={(e) => setTopicId(e.target.value)}>
                    <option value="">Geral da matéria</option>
                    {(selectedSubject?.topics || []).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                  </select>
                </div>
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
                        <span>{c.kind === 'cloze' ? 'Omissão (Cloze)' : 'Básico'}</span>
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
                      <div
                        className="fc-rich fc-import-preview-front"
                        dangerouslySetInnerHTML={{
                          __html:
                            c.kind === 'cloze'
                              ? renderClozeHtml(c.front, extractClozeIndices(c.front)[0] || 1, true)
                              : renderFlashcardHtml(c.front),
                        }}
                      />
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
              <select className="field" value={exportScope} onChange={(e) => setExportScope(e.target.value)}>
                <option value="all">Todos os flashcards ({cards.length})</option>
                {subjects.map((s) => {
                  const n = cards.filter((c) => c.subjectId === s.id).length;
                  if (n === 0 && exportScope !== s.id) return null;
                  return <option key={s.id} value={s.id}>{s.name} ({n})</option>;
                })}
                {(exportScope === '_none' || cards.some((c) => !c.subjectId)) && (
                  <option value="_none">Sem matéria ({cards.filter((c) => !c.subjectId).length})</option>
                )}
              </select>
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
