import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bold,
  ChevronDown,
  ChevronRight,
  Code,
  Copy,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  HelpCircle,
  Highlighter,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Minus,
  Pencil,
  Pilcrow,
  Plus,
  Quote,
  Table2,
  Trash2,
} from 'lucide-react';
import type { SummaryAssetFile } from '../lib/bridge';
import type { SummaryHighlight } from '../lib/types';
import {
  applyHighlightsToSegments,
  detectGabaritoTone,
  detectHiddenQuestionAnswers,
  hasMultipleChoiceAlternatives,
  htmlToInlineMarkdown,
  renderInlineMarkdown,
  renderSummaryMarkdown,
  resolveAssetUrl,
  type HighlightSegmentInput,
  type SummaryBlock,
  type SummaryListItem,
} from '../lib/summary';
import { uid } from '../lib/util';
import { useDelayedUnmount } from '../lib/motion';
import { Collapse, useMenu, type MenuItem } from './ui';

export type SummaryTool = 'select' | 'hl' | 'eraser';

type BlockKind =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'ul'
  | 'ol'
  | 'blockquote'
  | 'qa'
  | 'table'
  | 'code'
  | 'hr'
  | 'image';

const BLOCK_OPTIONS: { kind: BlockKind; label: string; hint: string; icon: any; keywords: string }[] = [
  { kind: 'paragraph', label: 'Parágrafo', hint: 'Texto simples', icon: Pilcrow, keywords: 'texto paragrafo p' },
  { kind: 'h1', label: 'Título 1', hint: 'Seção principal', icon: Heading1, keywords: 'titulo h1 cabecalho' },
  { kind: 'h2', label: 'Título 2', hint: 'Subseção', icon: Heading2, keywords: 'titulo h2 subtitulo' },
  { kind: 'h3', label: 'Título 3', hint: 'Subtítulo menor', icon: Heading3, keywords: 'titulo h3' },
  { kind: 'ul', label: 'Lista com marcadores', hint: 'Tópicos com bolinhas', icon: List, keywords: 'lista topicos bullets ul' },
  { kind: 'ol', label: 'Lista numerada', hint: 'Passos em ordem', icon: ListOrdered, keywords: 'lista numerada numeros ol' },
  { kind: 'blockquote', label: 'Citação / Destaque', hint: 'Súmula, regra ou atenção', icon: Quote, keywords: 'citacao destaque sumula quote' },
  { kind: 'qa', label: 'Pergunta com gabarito oculto', hint: 'Clique na pergunta para ver a resposta', icon: HelpCircle, keywords: 'pergunta questao gabarito resposta oculta qa toggle' },
  { kind: 'table', label: 'Tabela', hint: 'Quadro comparativo', icon: Table2, keywords: 'tabela quadro comparativo table' },
  { kind: 'code', label: 'Bloco de código', hint: 'Texto monoespaçado', icon: Code, keywords: 'codigo code' },
  { kind: 'hr', label: 'Divisor', hint: 'Linha horizontal', icon: Minus, keywords: 'divisor linha separador hr' },
  { kind: 'image', label: 'Imagem', hint: 'Inserir imagem do computador', icon: ImagePlus, keywords: 'imagem foto figura img' },
];

function createBlock(kind: Exclude<BlockKind, 'image'>, initialText = ''): SummaryBlock {
  const id = uid();
  switch (kind) {
    case 'h1':
      return { id, type: 'heading', depth: 1, text: initialText };
    case 'h2':
      return { id, type: 'heading', depth: 2, text: initialText };
    case 'h3':
      return { id, type: 'heading', depth: 3, text: initialText };
    case 'ul':
      return { id, type: 'list', items: [{ id: uid(), text: initialText, indent: 0, ordered: false }] };
    case 'ol':
      return { id, type: 'list', items: [{ id: uid(), text: initialText, indent: 0, ordered: true }] };
    case 'blockquote':
      return { id, type: 'blockquote', text: initialText };
    case 'qa':
      return { id, type: 'qa', question: initialText, answer: '' };
    case 'table':
      return {
        id,
        type: 'table',
        headers: ['Coluna 1', 'Coluna 2'],
        align: [null, null],
        rows: [['', '']],
      };
    case 'code':
      return { id, type: 'code', lang: '', code: initialText };
    case 'hr':
      return { id, type: 'hr' };
    default:
      return { id, type: 'paragraph', text: initialText };
  }
}

function escapeHtmlBasic(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function placeCaret(el: HTMLElement, where: 'start' | 'end' | { x: number; y: number }) {
  el.focus();
  const sel = window.getSelection();
  if (!sel) return;

  if (typeof where === 'object') {
    let range: Range | null = null;
    const docAny = document as any;
    if (typeof docAny.caretRangeFromPoint === 'function') {
      range = docAny.caretRangeFromPoint(where.x, where.y);
    } else if (typeof docAny.caretPositionFromPoint === 'function') {
      const pos = docAny.caretPositionFromPoint(where.x, where.y);
      if (pos) {
        range = document.createRange();
        range.setStart(pos.offsetNode, pos.offset);
        range.collapse(true);
      }
    }
    if (range && el.contains(range.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
  }

  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(where === 'start');
  sel.removeAllRanges();
  sel.addRange(range);
}

function toggleInlineCode() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const parentCode = (range.commonAncestorContainer.nodeType === 1
    ? (range.commonAncestorContainer as Element)
    : range.commonAncestorContainer.parentElement)?.closest('code');
  if (parentCode) {
    const text = document.createTextNode(parentCode.textContent || '');
    parentCode.parentNode?.replaceChild(text, parentCode);
    const nr = document.createRange();
    nr.selectNodeContents(text);
    sel.removeAllRanges();
    sel.addRange(nr);
    return;
  }
  const code = document.createElement('code');
  code.textContent = range.toString();
  range.deleteContents();
  range.insertNode(code);
  const nr = document.createRange();
  nr.setStartAfter(code);
  nr.collapse(true);
  sel.removeAllRanges();
  sel.addRange(nr);
}

interface ActiveEdit {
  blockId: string;
  subKey?: string;
  focusAt: 'start' | 'end' | { x: number; y: number };
}

interface SlashState {
  blockId: string;
  query: string;
  x: number;
  y: number;
  index: number;
}

interface FormatBarState {
  x: number;
  y: number;
}

export interface SummaryBlockEditorProps {
  blocks: SummaryBlock[];
  headingIds: Record<string, string>;
  assets: Record<string, string>;
  highlights: SummaryHighlight[];
  tool: SummaryTool;
  fontSize: number;
  onChangeBlocks: (next: SummaryBlock[], pushHistory?: boolean) => void;
  onPickImages: () => Promise<SummaryAssetFile[]>;
  onLinkClick: (e: React.MouseEvent, href: string, text: string) => void;
  onHighlightSelection: (range: Range) => void;
  onEraseHighlight: (hlId: string) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export default function SummaryBlockEditor({
  blocks,
  headingIds,
  assets,
  highlights,
  tool,
  fontSize,
  onChangeBlocks,
  onPickImages,
  onLinkClick,
  onHighlightSelection,
  onEraseHighlight,
  onContextMenu,
  containerRef,
}: SummaryBlockEditorProps) {
  const [activeEdit, setActiveEdit] = useState<ActiveEdit | null>(null);
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [formatBar, setFormatBar] = useState<FormatBarState | null>(null);
  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  const [expandedQa, setExpandedQa] = useState<Record<string, boolean>>({});
  const [showOriginalGabarito, setShowOriginalGabarito] = useState(false);
  const gutterMenu = useMenu();

  const qaAnalysis = useMemo(() => detectHiddenQuestionAnswers(blocks), [blocks]);
  const blockById = useMemo(() => {
    const m = new Map<string, SummaryBlock>();
    for (const b of blocks) m.set(b.id, b);
    return m;
  }, [blocks]);

  const toggleQa = (key: string) => {
    setExpandedQa((cur) => ({ ...cur, [key]: !cur[key] }));
  };

  // Sai da edição inline se trocar para marca-texto ou borracha
  useEffect(() => {
    if (tool !== 'select') {
      setActiveEdit(null);
      setSlash(null);
      setFormatBar(null);
    }
  }, [tool]);

  // Calcula HTML com marcações aplicadas em todos os segmentos de texto
  const highlightedHtml = useMemo(() => {
    const segments: HighlightSegmentInput[] = [];
    for (const b of blocks) {
      if (!showOriginalGabarito && qaAnalysis.hiddenBlockIds.has(b.id)) continue;
      if (b.type === 'heading' || b.type === 'paragraph' || b.type === 'blockquote') {
        segments.push({ key: b.id, html: renderInlineMarkdown(b.text) });
      } else if (b.type === 'qa') {
        segments.push({ key: `${b.id}:q`, html: renderInlineMarkdown(b.question) });
        segments.push({ key: `${b.id}:a`, html: renderInlineMarkdown(b.answer) });
      } else if (b.type === 'list') {
        for (const it of b.items) {
          const itemKey = `${b.id}:${it.id}`;
          if (!showOriginalGabarito && qaAnalysis.hiddenListItemKeys.has(itemKey)) continue;
          segments.push({ key: itemKey, html: renderInlineMarkdown(it.text) });
          const ans = !showOriginalGabarito ? qaAnalysis.listItemAnswers[itemKey] : undefined;
          if (ans) {
            segments.push({ key: `${itemKey}:ans`, html: renderInlineMarkdown(ans) });
          }
        }
      } else if (b.type === 'table') {
        b.headers.forEach((h, ci) => {
          segments.push({ key: `${b.id}:h:${ci}`, html: renderInlineMarkdown(h) });
        });
        b.rows.forEach((row, ri) => {
          row.forEach((cell, ci) => {
            segments.push({ key: `${b.id}:r:${ri}:${ci}`, html: renderInlineMarkdown(cell) });
          });
        });
      } else if (b.type === 'code') {
        segments.push({ key: b.id, html: escapeHtmlBasic(b.code) });
      } else if (b.type === 'raw') {
        segments.push({ key: b.id, html: renderSummaryMarkdown(b.raw, assets).html });
      }
      const grp = !showOriginalGabarito ? qaAnalysis.blockGroups[b.id] : undefined;
      if (grp) {
        segments.push({ key: `${b.id}:ans`, html: renderInlineMarkdown(grp.answerMd) });
      }
    }
    return applyHighlightsToSegments(segments, highlights);
  }, [blocks, highlights, assets, qaAnalysis, showOriginalGabarito]);

  // Atualiza barra flutuante de formatação quando há seleção dentro de um bloco em edição
  useEffect(() => {
    if (!activeEdit) {
      setFormatBar(null);
      return;
    }
    const checkSel = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        setFormatBar(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const anchorEl = range.commonAncestorContainer.nodeType === 1
        ? (range.commonAncestorContainer as Element)
        : range.commonAncestorContainer.parentElement;
      if (!anchorEl?.closest('.sum-editable')) {
        setFormatBar(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width < 2 && rect.height < 2) {
        setFormatBar(null);
        return;
      }
      setFormatBar({
        x: Math.max(120, Math.min(window.innerWidth - 120, rect.left + rect.width / 2)),
        y: Math.max(52, rect.top - 10),
      });
    };
    document.addEventListener('selectionchange', checkSel);
    return () => document.removeEventListener('selectionchange', checkSel);
  }, [activeEdit]);

  const updateBlock = (id: string, fn: (b: SummaryBlock) => SummaryBlock, pushHistory = true) => {
    const next = blocks.map((b) => (b.id === id ? fn(b) : b));
    onChangeBlocks(next, pushHistory);
  };

  const removeBlock = (id: string, focusPrev = false) => {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx < 0) return;
    const next = blocks.filter((b) => b.id !== id);
    onChangeBlocks(next, true);
    if (focusPrev && idx > 0) {
      const prev = next[idx - 1];
      if (prev && (prev.type === 'paragraph' || prev.type === 'heading' || prev.type === 'blockquote')) {
        setActiveEdit({ blockId: prev.id, focusAt: 'end' });
        return;
      }
      if (prev && prev.type === 'list' && prev.items.length) {
        setActiveEdit({ blockId: prev.id, subKey: prev.items[prev.items.length - 1].id, focusAt: 'end' });
        return;
      }
    }
    setActiveEdit(null);
  };

  const insertBlockAfter = async (afterId: string | null, kind: BlockKind) => {
    const idx = afterId ? blocks.findIndex((b) => b.id === afterId) : blocks.length - 1;
    const insertAt = idx >= 0 ? idx + 1 : blocks.length;

    if (kind === 'image') {
      const picked = await onPickImages();
      if (!picked.length) return;
      const imgBlocks: SummaryBlock[] = picked.map((a) => ({
        id: uid(),
        type: 'image',
        alt: a.relPath.split('/').pop()?.replace(/\.[^.]+$/, '') || 'imagem',
        src: a.relPath,
      }));
      const next = [...blocks];
      next.splice(insertAt, 0, ...imgBlocks);
      onChangeBlocks(next, true);
      setActiveEdit(null);
      return;
    }

    const nb = createBlock(kind);
    const next = [...blocks];
    next.splice(insertAt, 0, nb);
    onChangeBlocks(next, true);

    if (nb.type === 'paragraph' || nb.type === 'heading' || nb.type === 'blockquote' || nb.type === 'code') {
      setActiveEdit({ blockId: nb.id, focusAt: 'start' });
    } else if (nb.type === 'qa') {
      setExpandedQa((cur) => ({ ...cur, [nb.id]: true }));
      setActiveEdit({ blockId: nb.id, subKey: 'q', focusAt: 'start' });
    } else if (nb.type === 'list') {
      setActiveEdit({ blockId: nb.id, subKey: nb.items[0].id, focusAt: 'start' });
    } else if (nb.type === 'table') {
      setActiveEdit({ blockId: nb.id, subKey: 'h:0', focusAt: 'start' });
    } else {
      setActiveEdit(null);
    }
  };

  const transformBlock = async (id: string, kind: BlockKind, overrideText?: string) => {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx < 0) return;
    const cur = blocks[idx];

    if (kind === 'image') {
      const picked = await onPickImages();
      if (!picked.length) return;
      const imgBlocks: SummaryBlock[] = picked.map((a) => ({
        id: uid(),
        type: 'image',
        alt: a.relPath.split('/').pop()?.replace(/\.[^.]+$/, '') || 'imagem',
        src: a.relPath,
      }));
      const next = [...blocks];
      next.splice(idx, 1, ...imgBlocks);
      onChangeBlocks(next, true);
      setActiveEdit(null);
      return;
    }

    let text = overrideText ?? '';
    if (overrideText === undefined) {
      if (cur.type === 'paragraph' || cur.type === 'heading' || cur.type === 'blockquote') text = cur.text;
      else if (cur.type === 'qa') text = cur.question;
      else if (cur.type === 'list') text = cur.items.map((i) => i.text).join('\n');
      else if (cur.type === 'code') text = cur.code;
    }

    const nb = createBlock(kind, text);
    const next = [...blocks];
    if (kind === 'hr') {
      const afterPara = createBlock('paragraph', '');
      next.splice(idx, 1, nb, afterPara);
      onChangeBlocks(next, true);
      setActiveEdit({ blockId: afterPara.id, focusAt: 'start' });
      return;
    }

    next[idx] = nb;
    onChangeBlocks(next, true);
    if (nb.type === 'paragraph' || nb.type === 'heading' || nb.type === 'blockquote' || nb.type === 'code') {
      setActiveEdit({ blockId: nb.id, focusAt: 'end' });
    } else if (nb.type === 'qa') {
      setExpandedQa((cur) => ({ ...cur, [nb.id]: true }));
      setActiveEdit({ blockId: nb.id, subKey: 'q', focusAt: 'end' });
    } else if (nb.type === 'list') {
      setActiveEdit({ blockId: nb.id, subKey: nb.items[0].id, focusAt: 'end' });
    } else if (nb.type === 'table') {
      setActiveEdit({ blockId: nb.id, subKey: 'h:0', focusAt: 'start' });
    }
  };

  const moveBlock = (id: string, dir: -1 | 1) => {
    const idx = blocks.findIndex((b) => b.id === id);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= blocks.length) return;
    const next = [...blocks];
    const [item] = next.splice(idx, 1);
    next.splice(to, 0, item);
    onChangeBlocks(next, true);
  };

  const duplicateBlock = (id: string) => {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx < 0) return;
    const copy = JSON.parse(JSON.stringify(blocks[idx])) as SummaryBlock;
    copy.id = uid();
    if (copy.type === 'list') {
      copy.items = copy.items.map((it) => ({ ...it, id: uid() }));
    }
    const next = [...blocks];
    next.splice(idx + 1, 0, copy);
    onChangeBlocks(next, true);
  };

  const reorderBlock = (fromId: string, toId: string, after: boolean) => {
    if (fromId === toId) return;
    const from = blocks.findIndex((b) => b.id === fromId);
    const to = blocks.findIndex((b) => b.id === toId);
    if (from < 0 || to < 0) return;
    const next = [...blocks];
    const [item] = next.splice(from, 1);
    let insertAt = to + (after ? 1 : 0);
    if (from < insertAt) insertAt--;
    next.splice(insertAt, 0, item);
    onChangeBlocks(next, true);
  };

  const openInsertMenu = (e: React.MouseEvent, afterId: string | null) => {
    e.stopPropagation();
    gutterMenu.open(
      e,
      BLOCK_OPTIONS.map((opt) => ({
        label: opt.label,
        icon: <opt.icon />,
        onClick: () => { void insertBlockAfter(afterId, opt.kind); },
      })),
    );
  };

  const openBlockActionsMenu = (e: React.MouseEvent, block: SummaryBlock, idx: number) => {
    e.stopPropagation();
    const items: MenuItem[] = [];
    if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'blockquote') {
      items.push(
        { label: 'Parágrafo', icon: <Pilcrow />, onClick: () => { void transformBlock(block.id, 'paragraph'); } },
        { label: 'Título 2', icon: <Heading2 />, onClick: () => { void transformBlock(block.id, 'h2'); } },
        { label: 'Título 3', icon: <Heading3 />, onClick: () => { void transformBlock(block.id, 'h3'); } },
        { label: 'Lista com marcadores', icon: <List />, onClick: () => { void transformBlock(block.id, 'ul'); } },
        { label: 'Lista numerada', icon: <ListOrdered />, onClick: () => { void transformBlock(block.id, 'ol'); } },
        { label: 'Citação / Destaque', icon: <Quote />, onClick: () => { void transformBlock(block.id, 'blockquote'); } },
        'sep',
      );
    }
    if (idx > 0) items.push({ label: 'Mover para cima', icon: <ArrowUp />, onClick: () => moveBlock(block.id, -1) });
    if (idx < blocks.length - 1) items.push({ label: 'Mover para baixo', icon: <ArrowDown />, onClick: () => moveBlock(block.id, 1) });
    items.push({ label: 'Duplicar bloco', icon: <Copy />, onClick: () => duplicateBlock(block.id) });
    items.push('sep');
    items.push({ label: 'Apagar bloco', icon: <Trash2 />, danger: true, onClick: () => removeBlock(block.id) });
    gutterMenu.open(e, items);
  };

  const filteredSlashOptions = useMemo(() => {
    if (!slash) return [];
    const q = slash.query.trim().toLowerCase();
    if (!q) return BLOCK_OPTIONS;
    return BLOCK_OPTIONS.filter(
      (o) => o.label.toLowerCase().includes(q) || o.keywords.includes(q),
    );
  }, [slash]);

  const activeSlashPayload = useMemo(
    () => (slash && filteredSlashOptions.length > 0 ? { slash, options: filteredSlashOptions } : null),
    [slash, filteredSlashOptions],
  );
  const { rendered: renderedSlash, closing: slashClosing } = useDelayedUnmount(activeSlashPayload, 135);
  const { rendered: renderedFormatBar, closing: formatBarClosing } = useDelayedUnmount(formatBar, 135);

  const applySlashCommand = (kind: BlockKind) => {
    if (!slash) return;
    const targetId = slash.blockId;
    setSlash(null);
    void transformBlock(targetId, kind, '');
  };

  // Clique em segmento não-editando: abre links, apaga marcação (borracha) ou entra em edição (Notion)
  const handleReadClick = (e: React.MouseEvent, blockId: string, subKey?: string) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (tool === 'eraser') {
      const mark = target.closest<HTMLElement>('mark.sum-hl');
      if (mark?.dataset.hlId) {
        e.preventDefault();
        e.stopPropagation();
        onEraseHighlight(mark.dataset.hlId);
      }
      return;
    }

    if (tool === 'hl') return;

    // Link dentro do resumo
    const anchor = target.closest('a');
    if (anchor) {
      const href = anchor.getAttribute('href') || '';
      if (href) {
        onLinkClick(e, href, anchor.textContent?.trim() || href);
        return;
      }
    }

    // Se o usuário arrastou para selecionar texto, não entra em edição para permitir copiar/Google/destacar
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

    setActiveEdit({ blockId, subKey, focusAt: { x: e.clientX, y: e.clientY } });
  };

  // MouseUp com ferramenta Marca-texto ativa
  const handleContainerMouseUp = (e: React.MouseEvent) => {
    if (e.button !== 0 || tool !== 'hl') return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    if (!containerRef.current?.contains(sel.anchorNode)) return;
    onHighlightSelection(sel.getRangeAt(0));
    sel.removeAllRanges();
  };

  // Enter em parágrafo/título/citação: divide ou cria novo parágrafo abaixo
  const handleBlockEnter = (block: SummaryBlock, beforeMd: string, afterMd: string) => {
    const idx = blocks.findIndex((b) => b.id === block.id);
    if (idx < 0) return;
    const next = [...blocks];
    if (block.type === 'heading' || block.type === 'paragraph' || block.type === 'blockquote') {
      next[idx] = { ...block, text: beforeMd };
    }
    const newPara = createBlock('paragraph', afterMd);
    next.splice(idx + 1, 0, newPara);
    onChangeBlocks(next, true);
    setActiveEdit({ blockId: newPara.id, focusAt: 'start' });
  };

  // Lista: editar/inserir/remover/indentar item
  const handleListItemCommit = (blockId: string, itemId: string, md: string) => {
    updateBlock(blockId, (b) => {
      if (b.type !== 'list') return b;
      return { ...b, items: b.items.map((it) => (it.id === itemId ? { ...it, text: md } : it)) };
    });
  };

  const handleListItemEnter = (blockId: string, itemId: string, beforeMd: string, afterMd: string) => {
    const bIdx = blocks.findIndex((b) => b.id === blockId);
    if (bIdx < 0) return;
    const b = blocks[bIdx];
    if (b.type !== 'list') return;
    const iIdx = b.items.findIndex((it) => it.id === itemId);
    if (iIdx < 0) return;
    const cur = b.items[iIdx];

    // Enter em item vazio: sai da lista e cria um parágrafo abaixo
    if (!beforeMd.trim() && !afterMd.trim()) {
      const nextBlocks = [...blocks];
      const remaining = b.items.filter((it) => it.id !== itemId);
      const newPara = createBlock('paragraph', '');
      if (remaining.length === 0) {
        nextBlocks.splice(bIdx, 1, newPara);
      } else {
        const beforeItems = b.items.slice(0, iIdx);
        const afterItems = b.items.slice(iIdx + 1);
        const replacement: SummaryBlock[] = [];
        if (beforeItems.length) replacement.push({ ...b, items: beforeItems });
        replacement.push(newPara);
        if (afterItems.length) replacement.push({ id: uid(), type: 'list', items: afterItems });
        nextBlocks.splice(bIdx, 1, ...replacement);
      }
      onChangeBlocks(nextBlocks, true);
      setActiveEdit({ blockId: newPara.id, focusAt: 'start' });
      return;
    }

    const newItem: SummaryListItem = { id: uid(), text: afterMd, indent: cur.indent, ordered: cur.ordered };
    const nextItems = [...b.items];
    nextItems[iIdx] = { ...cur, text: beforeMd };
    nextItems.splice(iIdx + 1, 0, newItem);
    const nextBlocks = [...blocks];
    nextBlocks[bIdx] = { ...b, items: nextItems };
    onChangeBlocks(nextBlocks, true);
    setActiveEdit({ blockId, subKey: newItem.id, focusAt: 'start' });
  };

  const handleListItemEmptyBackspace = (blockId: string, itemId: string) => {
    const bIdx = blocks.findIndex((b) => b.id === blockId);
    if (bIdx < 0) return;
    const b = blocks[bIdx];
    if (b.type !== 'list') return;
    const iIdx = b.items.findIndex((it) => it.id === itemId);
    if (iIdx < 0) return;
    if (b.items[iIdx].indent > 0) {
      const nextItems = b.items.map((it, k) => (k === iIdx ? { ...it, indent: it.indent - 1 } : it));
      updateBlock(blockId, () => ({ ...b, items: nextItems }), true);
      return;
    }
    if (b.items.length === 1) {
      void transformBlock(blockId, 'paragraph', '');
      return;
    }
    const prevItem = b.items[iIdx - 1];
    const nextItems = b.items.filter((it) => it.id !== itemId);
    updateBlock(blockId, () => ({ ...b, items: nextItems }), true);
    if (prevItem) setActiveEdit({ blockId, subKey: prevItem.id, focusAt: 'end' });
    else setActiveEdit(null);
  };

  const handleListItemIndent = (blockId: string, itemId: string, delta: 1 | -1, currentMd: string) => {
    updateBlock(blockId, (b) => {
      if (b.type !== 'list') return b;
      return {
        ...b,
        items: b.items.map((it) =>
          it.id === itemId
            ? { ...it, text: currentMd, indent: Math.max(0, Math.min(3, it.indent + delta)) }
            : it,
        ),
      };
    });
  };

  // Tabela: editar células, adicionar/remover linhas e colunas
  const updateTableCell = (blockId: string, kind: 'h' | 'r', rowIdx: number, colIdx: number, md: string) => {
    updateBlock(blockId, (b) => {
      if (b.type !== 'table') return b;
      if (kind === 'h') {
        const headers = [...b.headers];
        headers[colIdx] = md;
        return { ...b, headers };
      }
      const rows = b.rows.map((r, ri) => (ri === rowIdx ? r.map((c, ci) => (ci === colIdx ? md : c)) : r));
      return { ...b, rows };
    });
  };

  const addTableRow = (blockId: string) => {
    updateBlock(blockId, (b) => {
      if (b.type !== 'table') return b;
      const newRow = Array.from({ length: b.headers.length }, () => '');
      return { ...b, rows: [...b.rows, newRow] };
    });
  };

  const removeTableRow = (blockId: string, rowIdx: number) => {
    updateBlock(blockId, (b) => {
      if (b.type !== 'table' || b.rows.length <= 1) return b;
      return { ...b, rows: b.rows.filter((_, ri) => ri !== rowIdx) };
    });
  };

  const addTableCol = (blockId: string) => {
    updateBlock(blockId, (b) => {
      if (b.type !== 'table') return b;
      return {
        ...b,
        headers: [...b.headers, `Coluna ${b.headers.length + 1}`],
        align: [...b.align, null],
        rows: b.rows.map((r) => [...r, '']),
      };
    });
  };

  const removeTableCol = (blockId: string, colIdx: number) => {
    updateBlock(blockId, (b) => {
      if (b.type !== 'table' || b.headers.length <= 1) return b;
      return {
        ...b,
        headers: b.headers.filter((_, ci) => ci !== colIdx),
        align: b.align.filter((_, ci) => ci !== colIdx),
        rows: b.rows.map((r) => r.filter((_, ci) => ci !== colIdx)),
      };
    });
  };

  // Numeração visual para itens de lista ordenados
  const computeListNumbers = (items: SummaryListItem[]) => {
    const counters = new Map<number, number>();
    return items.map((it) => {
      for (const k of [...counters.keys()]) {
        if (k > it.indent) counters.delete(k);
      }
      if (it.ordered) {
        const n = (counters.get(it.indent) || 0) + 1;
        counters.set(it.indent, n);
        return `${n}.`;
      }
      counters.delete(it.indent);
      return null;
    });
  };

  const handleBottomAdd = () => {
    if (tool !== 'select') return;
    const last = blocks[blocks.length - 1];
    if (last && last.type === 'paragraph' && !last.text.trim()) {
      setActiveEdit({ blockId: last.id, focusAt: 'start' });
      return;
    }
    void insertBlockAfter(last?.id || null, 'paragraph');
  };

  // Verifica se clique em card de pergunta deve alternar visibilidade do gabarito
  const handleQaCardClick = (e: React.MouseEvent, qaKey: string) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (tool === 'eraser') {
      const mark = target.closest<HTMLElement>('mark.sum-hl');
      if (mark?.dataset.hlId) {
        e.preventDefault();
        e.stopPropagation();
        onEraseHighlight(mark.dataset.hlId);
      }
      return;
    }

    if (tool === 'hl') return;
    if (target.closest('.sum-editable, button, input, textarea, select')) return;

    const anchor = target.closest('a');
    if (anchor) {
      const href = anchor.getAttribute('href') || '';
      if (href) {
        onLinkClick(e, href, anchor.textContent?.trim() || href);
        return;
      }
    }

    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

    toggleQa(qaKey);
  };

  // Renderiza o conteúdo interno de um bloco (reutilizado em blocos normais e em grupos de questão)
  const renderBlockBody = (block: SummaryBlock, insideQaCard = false) => {
    const isEditingThis = activeEdit?.blockId === block.id;
    const onSegmentClick = (e: React.MouseEvent, subKey?: string) => {
      if (insideQaCard) return; // clique no card alterna a resposta oculta; edição via botão lápis
      handleReadClick(e, block.id, subKey);
    };

    if (block.type === 'heading') {
      const Tag = `h${block.depth}` as 'h1' | 'h2' | 'h3' | 'h4';
      const hid = headingIds[block.id];
      if (isEditingThis) {
        return (
          <Tag id={hid}>
            <RichEditable
              initialMd={block.text}
              focusAt={activeEdit.focusAt}
              placeholder={`Título ${block.depth}`}
              allowSlash={false}
              onCommit={(md) => {
                if (md !== block.text) updateBlock(block.id, (b) => (b.type === 'heading' ? { ...b, text: md } : b));
                setActiveEdit(null);
              }}
              onEnter={(before, after) => handleBlockEnter(block, before, after)}
              onEmptyBackspace={() => void transformBlock(block.id, 'paragraph', '')}
              onCancel={() => setActiveEdit(null)}
            />
          </Tag>
        );
      }
      return (
        <Tag
          id={hid}
          data-hl-seg={block.id}
          onClick={(e) => onSegmentClick(e)}
          dangerouslySetInnerHTML={{ __html: highlightedHtml[block.id] || '<span class="sum-placeholder">Título vazio</span>' }}
        />
      );
    }

    if (block.type === 'paragraph') {
      return isEditingThis ? (
        <p>
          <RichEditable
            initialMd={block.text}
            focusAt={activeEdit.focusAt}
            placeholder="Escreva ou digite / para comandos…"
            allowSlash={!insideQaCard}
            onSlashChange={(s) => setSlash(s ? { ...s, blockId: block.id, index: 0 } : null)}
            onSlashKey={(e) => {
              if (!slash || slash.blockId !== block.id) return false;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSlash((cur) => cur ? { ...cur, index: (cur.index + 1) % Math.max(1, filteredSlashOptions.length) } : null);
                return true;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSlash((cur) => cur ? { ...cur, index: (cur.index - 1 + Math.max(1, filteredSlashOptions.length)) % Math.max(1, filteredSlashOptions.length) } : null);
                return true;
              }
              if (e.key === 'Enter' && filteredSlashOptions.length > 0) {
                e.preventDefault();
                applySlashCommand(filteredSlashOptions[Math.min(slash.index, filteredSlashOptions.length - 1)].kind);
                return true;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setSlash(null);
                return true;
              }
              return false;
            }}
            onMarkdownShortcut={(kind, rest) => {
              setSlash(null);
              void transformBlock(block.id, kind, rest);
            }}
            onCommit={(md) => {
              setSlash(null);
              if (md !== block.text) updateBlock(block.id, (b) => (b.type === 'paragraph' ? { ...b, text: md } : b));
              setActiveEdit(null);
            }}
            onEnter={(before, after) => {
              setSlash(null);
              handleBlockEnter(block, before, after);
            }}
            onEmptyBackspace={() => {
              setSlash(null);
              removeBlock(block.id, true);
            }}
            onCancel={() => {
              setSlash(null);
              setActiveEdit(null);
            }}
          />
        </p>
      ) : (
        <p
          data-hl-seg={block.id}
          onClick={(e) => onSegmentClick(e)}
          dangerouslySetInnerHTML={{
            __html: highlightedHtml[block.id] || '<span class="sum-placeholder">Clique para escrever…</span>',
          }}
        />
      );
    }

    if (block.type === 'blockquote') {
      return (
        <blockquote>
          {isEditingThis ? (
            <p>
              <RichEditable
                initialMd={block.text}
                focusAt={activeEdit.focusAt}
                placeholder="Citação ou destaque…"
                allowSlash={false}
                onCommit={(md) => {
                  if (md !== block.text) updateBlock(block.id, (b) => (b.type === 'blockquote' ? { ...b, text: md } : b));
                  setActiveEdit(null);
                }}
                onEnter={(before, after) => handleBlockEnter(block, before, after)}
                onEmptyBackspace={() => void transformBlock(block.id, 'paragraph', '')}
                onCancel={() => setActiveEdit(null)}
              />
            </p>
          ) : (
            <p
              data-hl-seg={block.id}
              onClick={(e) => onSegmentClick(e)}
              dangerouslySetInnerHTML={{
                __html: highlightedHtml[block.id] || '<span class="sum-placeholder">Citação vazia…</span>',
              }}
            />
          )}
        </blockquote>
      );
    }

    if (block.type === 'qa') {
      const open = Boolean(expandedQa[block.id]);
      const editingQ = isEditingThis && activeEdit.subKey === 'q';
      const editingA = isEditingThis && activeEdit.subKey === 'a';
      const wrong = detectGabaritoTone(block.answer, hasMultipleChoiceAlternatives(block.question)) === 'wrong';
      return (
        <div
          className={`sum-qa-card${open ? ' open' : ''}${wrong ? ' is-wrong' : ''}`}
          onClick={(e) => handleQaCardClick(e, block.id)}
        >
          <div className="sum-qa-head">
            <div className="sum-qa-question">
              {editingQ ? (
                <RichEditable
                  initialMd={block.question}
                  focusAt={activeEdit.focusAt}
                  placeholder="Escreva a pergunta…"
                  allowSlash={false}
                  onCommit={(md) => {
                    if (md !== block.question) updateBlock(block.id, (b) => (b.type === 'qa' ? { ...b, question: md } : b));
                    setActiveEdit(null);
                  }}
                  onEnter={(before) => {
                    if (before !== block.question) updateBlock(block.id, (b) => (b.type === 'qa' ? { ...b, question: before } : b));
                    setExpandedQa((cur) => ({ ...cur, [block.id]: true }));
                    setActiveEdit({ blockId: block.id, subKey: 'a', focusAt: 'start' });
                  }}
                  onCancel={() => setActiveEdit(null)}
                />
              ) : (
                <div
                  data-hl-seg={`${block.id}:q`}
                  dangerouslySetInnerHTML={{
                    __html: highlightedHtml[`${block.id}:q`] || '<span class="sum-placeholder">Pergunta vazia…</span>',
                  }}
                />
              )}
            </div>
            <div className="sum-qa-actions">
              {tool === 'select' && !editingQ && (
                <button
                  type="button"
                  className="sum-qa-edit-btn"
                  title="Editar pergunta"
                  aria-label="Editar pergunta"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveEdit({ blockId: block.id, subKey: 'q', focusAt: 'end' });
                  }}
                >
                  <Pencil size={12} />
                </button>
              )}
              <span className="sum-qa-toggle-hint">
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span>{open ? 'Ocultar resposta' : 'Ver resposta'}</span>
              </span>
            </div>
          </div>

          <Collapse open={open}>
            <div className="sum-qa-answer" onClick={(e) => e.stopPropagation()}>
              <div className="sum-qa-answer-head">
                <span className="sum-qa-answer-label">Gabarito</span>
                {tool === 'select' && !editingA && (
                  <button
                    type="button"
                    className="sum-qa-edit-btn"
                    title="Editar resposta"
                    aria-label="Editar resposta"
                    onClick={() => setActiveEdit({ blockId: block.id, subKey: 'a', focusAt: 'end' })}
                  >
                    <Pencil size={12} />
                  </button>
                )}
              </div>
              {editingA ? (
                <RichEditable
                  initialMd={block.answer}
                  focusAt={activeEdit.focusAt}
                  placeholder="Escreva o gabarito / explicação…"
                  allowSlash={false}
                  onCommit={(md) => {
                    if (md !== block.answer) updateBlock(block.id, (b) => (b.type === 'qa' ? { ...b, answer: md } : b));
                    setActiveEdit(null);
                  }}
                  onCancel={() => setActiveEdit(null)}
                />
              ) : (
                <div
                  className="sum-qa-answer-body"
                  data-hl-seg={`${block.id}:a`}
                  onClick={(e) => {
                    if (tool === 'eraser') {
                      const mark = (e.target as HTMLElement)?.closest<HTMLElement>('mark.sum-hl');
                      if (mark?.dataset.hlId) {
                        e.preventDefault();
                        onEraseHighlight(mark.dataset.hlId);
                      }
                    }
                  }}
                  dangerouslySetInnerHTML={{
                    __html: highlightedHtml[`${block.id}:a`] || '<span class="sum-placeholder">Clique no lápis para adicionar a resposta…</span>',
                  }}
                />
              )}
            </div>
          </Collapse>
        </div>
      );
    }

    if (block.type === 'list') {
      const nums = computeListNumbers(block.items);
      const hasAnyFoldedItem =
        !insideQaCard &&
        !showOriginalGabarito &&
        block.items.some((it) => Boolean(qaAnalysis.listItemAnswers[`${block.id}:${it.id}`]));

      if (hasAnyFoldedItem) {
        // Agrupa cada item de nível 0 com seus subitens (alternativas)
        const clusters: { root: SummaryListItem; rootIdx: number; children: { item: SummaryListItem; idx: number }[] }[] = [];
        for (let li = 0; li < block.items.length; li++) {
          const it = block.items[li];
          const itemKey = `${block.id}:${it.id}`;
          if (qaAnalysis.hiddenListItemKeys.has(itemKey)) continue;
          if (it.indent === 0 || clusters.length === 0) {
            clusters.push({ root: it, rootIdx: li, children: [] });
          } else {
            clusters[clusters.length - 1].children.push({ item: it, idx: li });
          }
        }

        return (
          <div className="sum-list-block sum-qa-list">
            {clusters.map(({ root, rootIdx, children }) => {
              const rootKey = `${block.id}:${root.id}`;
              const ans = qaAnalysis.listItemAnswers[rootKey];
              const open = Boolean(expandedQa[rootKey]);
              const editingRoot = isEditingThis && activeEdit.subKey === root.id;

              const renderItemRow = (it: SummaryListItem, li: number, inCard: boolean) => {
                const segKey = `${block.id}:${it.id}`;
                const editingItem = isEditingThis && activeEdit.subKey === it.id;
                return (
                  <div
                    key={it.id}
                    className="sum-list-item"
                    style={{ paddingLeft: it.indent * 22 }}
                  >
                    <span className={`sum-list-marker${it.ordered ? ' ord num' : ''}`}>
                      {nums[li] ?? '•'}
                    </span>
                    {editingItem ? (
                      <div className="sum-list-text">
                        <RichEditable
                          initialMd={it.text}
                          focusAt={activeEdit.focusAt}
                          placeholder="Item da lista…"
                          allowSlash={false}
                          onCommit={(md) => {
                            if (md !== it.text) handleListItemCommit(block.id, it.id, md);
                            setActiveEdit(null);
                          }}
                          onEnter={(before, after) => handleListItemEnter(block.id, it.id, before, after)}
                          onEmptyBackspace={() => handleListItemEmptyBackspace(block.id, it.id)}
                          onTab={(shift, md) => handleListItemIndent(block.id, it.id, shift ? -1 : 1, md)}
                          onCancel={() => setActiveEdit(null)}
                        />
                      </div>
                    ) : (
                      <div
                        className="sum-list-text"
                        data-hl-seg={segKey}
                        onClick={inCard ? undefined : (e) => handleReadClick(e, block.id, it.id)}
                        dangerouslySetInnerHTML={{
                          __html: highlightedHtml[segKey] || '<span class="sum-placeholder">Item vazio…</span>',
                        }}
                      />
                    )}
                  </div>
                );
              };

              if (!ans) {
                return (
                  <div key={root.id}>
                    {renderItemRow(root, rootIdx, false)}
                    {children.map((c) => renderItemRow(c.item, c.idx, false))}
                  </div>
                );
              }

              const isMc =
                children.length >= 2 ||
                hasMultipleChoiceAlternatives([root.text, ...children.map((c) => c.item.text)].join('\n'));
              const wrong = detectGabaritoTone(ans, isMc) === 'wrong';

              return (
                <div
                  key={root.id}
                  className={`sum-qa-card${open ? ' open' : ''}${wrong ? ' is-wrong' : ''}`}
                  onClick={(e) => handleQaCardClick(e, rootKey)}
                >
                  <div className="sum-qa-body">
                    {renderItemRow(root, rootIdx, true)}
                    {children.length > 0 && (
                      <div className="sum-qa-children">
                        {children.map((c) => renderItemRow(c.item, c.idx, true))}
                      </div>
                    )}
                  </div>
                  <div className="sum-qa-foot">
                    <span className="sum-qa-toggle-hint">
                      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <span>{open ? 'Ocultar gabarito' : 'Ver gabarito'}</span>
                    </span>
                    {tool === 'select' && !editingRoot && (
                      <button
                        type="button"
                        className="sum-qa-edit-btn"
                        title="Editar questão"
                        aria-label="Editar questão"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveEdit({ blockId: block.id, subKey: root.id, focusAt: 'end' });
                        }}
                      >
                        <Pencil size={12} />
                      </button>
                    )}
                  </div>
                  <Collapse open={open}>
                    <div className="sum-qa-answer" onClick={(e) => e.stopPropagation()}>
                      <div className="sum-qa-answer-head">
                        <span className="sum-qa-answer-label">Gabarito</span>
                      </div>
                      <div
                        className="sum-qa-answer-body"
                        data-hl-seg={`${rootKey}:ans`}
                        onClick={(e) => {
                          if (tool === 'eraser') {
                            const mark = (e.target as HTMLElement)?.closest<HTMLElement>('mark.sum-hl');
                            if (mark?.dataset.hlId) {
                              e.preventDefault();
                              onEraseHighlight(mark.dataset.hlId);
                            }
                          }
                        }}
                        dangerouslySetInnerHTML={{ __html: highlightedHtml[`${rootKey}:ans`] || '' }}
                      />
                    </div>
                  </Collapse>
                </div>
              );
            })}
          </div>
        );
      }

      return (
        <div className="sum-list-block">
          {block.items.map((it, li) => {
            const segKey = `${block.id}:${it.id}`;
            if (!showOriginalGabarito && qaAnalysis.hiddenListItemKeys.has(segKey)) return null;
            const editingItem = isEditingThis && activeEdit.subKey === it.id;
            return (
              <div
                key={it.id}
                className="sum-list-item"
                style={{ paddingLeft: it.indent * 22 }}
              >
                <span className={`sum-list-marker${it.ordered ? ' ord num' : ''}`}>
                  {nums[li] ?? '•'}
                </span>
                {editingItem ? (
                  <div className="sum-list-text">
                    <RichEditable
                      initialMd={it.text}
                      focusAt={activeEdit.focusAt}
                      placeholder="Item da lista…"
                      allowSlash={false}
                      onCommit={(md) => {
                        if (md !== it.text) handleListItemCommit(block.id, it.id, md);
                        setActiveEdit(null);
                      }}
                      onEnter={(before, after) => handleListItemEnter(block.id, it.id, before, after)}
                      onEmptyBackspace={() => handleListItemEmptyBackspace(block.id, it.id)}
                      onTab={(shift, md) => handleListItemIndent(block.id, it.id, shift ? -1 : 1, md)}
                      onCancel={() => setActiveEdit(null)}
                    />
                  </div>
                ) : (
                  <div
                    className="sum-list-text"
                    data-hl-seg={segKey}
                    onClick={(e) => onSegmentClick(e, it.id)}
                    dangerouslySetInnerHTML={{
                      __html: highlightedHtml[segKey] || '<span class="sum-placeholder">Item vazio…</span>',
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      );
    }

    if (block.type === 'table') {
      return (
        <div className="sum-table-block">
          <div className="sum-table-wrap">
            <table>
              <thead>
                <tr>
                  {block.headers.map((h, ci) => {
                    const segKey = `${block.id}:h:${ci}`;
                    const editingCell = isEditingThis && activeEdit.subKey === `h:${ci}`;
                    return (
                      <th key={ci} align={block.align[ci] || undefined}>
                        {editingCell ? (
                          <RichEditable
                            initialMd={h}
                            focusAt={activeEdit.focusAt}
                            placeholder="Cabeçalho"
                            allowSlash={false}
                            onCommit={(md) => {
                              if (md !== h) updateTableCell(block.id, 'h', 0, ci, md);
                              setActiveEdit(null);
                            }}
                            onEnter={(before) => {
                              if (before !== h) updateTableCell(block.id, 'h', 0, ci, before);
                              setActiveEdit({ blockId: block.id, subKey: `r:0:${ci}`, focusAt: 'start' });
                            }}
                            onCancel={() => setActiveEdit(null)}
                          />
                        ) : (
                          <div
                            className="sum-cell-read"
                            data-hl-seg={segKey}
                            onClick={(e) => onSegmentClick(e, `h:${ci}`)}
                            dangerouslySetInnerHTML={{ __html: highlightedHtml[segKey] || '&nbsp;' }}
                          />
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, ri) => (
                  <tr key={ri}>
                    {block.headers.map((_, ci) => {
                      const cell = row[ci] || '';
                      const segKey = `${block.id}:r:${ri}:${ci}`;
                      const editingCell = isEditingThis && activeEdit.subKey === `r:${ri}:${ci}`;
                      return (
                        <td key={ci} align={block.align[ci] || undefined}>
                          {editingCell ? (
                            <RichEditable
                              initialMd={cell}
                              focusAt={activeEdit.focusAt}
                              placeholder="…"
                              allowSlash={false}
                              onCommit={(md) => {
                                if (md !== cell) updateTableCell(block.id, 'r', ri, ci, md);
                                setActiveEdit(null);
                              }}
                              onEnter={(before) => {
                                if (before !== cell) updateTableCell(block.id, 'r', ri, ci, before);
                                if (ri + 1 < block.rows.length) {
                                  setActiveEdit({ blockId: block.id, subKey: `r:${ri + 1}:${ci}`, focusAt: 'start' });
                                } else {
                                  setActiveEdit(null);
                                }
                              }}
                              onCancel={() => setActiveEdit(null)}
                            />
                          ) : (
                            <div
                              className="sum-cell-read"
                              data-hl-seg={segKey}
                              onClick={(e) => onSegmentClick(e, `r:${ri}:${ci}`)}
                              dangerouslySetInnerHTML={{ __html: highlightedHtml[segKey] || '&nbsp;' }}
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {tool === 'select' && !insideQaCard && (
            <div className="sum-table-bar">
              <button type="button" className="btn ghost sm" onClick={() => addTableRow(block.id)}>
                <Plus size={12} />Linha
              </button>
              <button type="button" className="btn ghost sm" onClick={() => addTableCol(block.id)}>
                <Plus size={12} />Coluna
              </button>
              {block.rows.length > 1 && (
                <button type="button" className="btn ghost sm" onClick={() => removeTableRow(block.id, block.rows.length - 1)}>
                  <Minus size={12} />Última linha
                </button>
              )}
              {block.headers.length > 1 && (
                <button type="button" className="btn ghost sm" onClick={() => removeTableCol(block.id, block.headers.length - 1)}>
                  <Minus size={12} />Última coluna
                </button>
              )}
            </div>
          )}
        </div>
      );
    }

    if (block.type === 'code') {
      return isEditingThis ? (
        <div className="sum-code-edit">
          <textarea
            className="field sum-code-input"
            autoFocus
            rows={Math.max(3, block.code.split('\n').length)}
            defaultValue={block.code}
            onBlur={(e) => {
              const val = e.target.value;
              if (val !== block.code) updateBlock(block.id, (b) => (b.type === 'code' ? { ...b, code: val } : b));
              setActiveEdit(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                (e.target as HTMLTextAreaElement).blur();
              }
            }}
          />
        </div>
      ) : (
        <pre onClick={(e) => onSegmentClick(e)}>
          <code
            data-hl-seg={block.id}
            dangerouslySetInnerHTML={{ __html: highlightedHtml[block.id] || '' }}
          />
        </pre>
      );
    }

    if (block.type === 'image') {
      const resolved = resolveAssetUrl(block.src, assets);
      return (
        <figure className="sum-figure sum-figure-block">
          {resolved ? (
            <img src={resolved} alt={block.alt} title={block.title} loading="lazy" />
          ) : (
            <span className="sum-img-missing">Imagem não encontrada: {block.alt || block.src}</span>
          )}
          {tool === 'select' && !insideQaCard ? (
            <input
              className="sum-figcaption-input"
              value={block.alt}
              placeholder="Adicionar legenda…"
              onChange={(e) => {
                const val = e.target.value;
                updateBlock(block.id, (b) => (b.type === 'image' ? { ...b, alt: val } : b), false);
              }}
            />
          ) : (
            block.alt && <figcaption>{block.alt}</figcaption>
          )}
        </figure>
      );
    }

    if (block.type === 'hr') return <hr />;

    if (block.type === 'raw') {
      return isEditingThis ? (
        <textarea
          className="field sum-code-input"
          autoFocus
          rows={Math.max(3, block.raw.split('\n').length)}
          defaultValue={block.raw}
          onBlur={(e) => {
            const val = e.target.value;
            if (val !== block.raw) updateBlock(block.id, (b) => (b.type === 'raw' ? { ...b, raw: val } : b));
            setActiveEdit(null);
          }}
        />
      ) : (
        <div
          data-hl-seg={block.id}
          onClick={(e) => onSegmentClick(e)}
          dangerouslySetInnerHTML={{ __html: highlightedHtml[block.id] || '' }}
        />
      );
    }

    return null;
  };

  return (
    <div
      ref={containerRef}
      className={`sum-md sum-blocks tool-${tool}`}
      style={{ fontSize }}
      onMouseUp={handleContainerMouseUp}
      onContextMenu={onContextMenu}
    >
      {blocks.length === 0 ? (
        <button
          type="button"
          className="sum-empty-canvas"
          onClick={() => { void insertBlockAfter(null, 'paragraph'); }}
        >
          Clique para começar a escrever ou digite / para adicionar blocos…
        </button>
      ) : (
        blocks.map((block, idx) => {
          if (!showOriginalGabarito && (qaAnalysis.hiddenBlockIds.has(block.id) || qaAnalysis.groupedMemberIds.has(block.id))) {
            return null;
          }

          const foldedGroup = !showOriginalGabarito ? qaAnalysis.blockGroups[block.id] : undefined;
          const isEditingThis =
            activeEdit?.blockId === block.id ||
            Boolean(foldedGroup?.memberBlockIds.some((mid) => activeEdit?.blockId === mid));
          const isDropBefore = dropTarget?.id === block.id && !dropTarget.after && dragBlockId !== block.id;
          const isDropAfter = dropTarget?.id === block.id && dropTarget.after && dragBlockId !== block.id;

          return (
            <div
              key={block.id}
              data-block-id={block.id}
              className={`sum-block${isEditingThis ? ' editing' : ''}${dragBlockId === block.id ? ' dragging' : ''}${isDropBefore ? ' drop-before' : ''}${isDropAfter ? ' drop-after' : ''}`}
              onDragOver={(e) => {
                if (!dragBlockId || dragBlockId === block.id) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const after = e.clientY > rect.top + rect.height / 2;
                if (dropTarget?.id !== block.id || dropTarget.after !== after) {
                  setDropTarget({ id: block.id, after });
                }
              }}
              onDrop={(e) => {
                if (!dragBlockId) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const after = e.clientY > rect.top + rect.height / 2;
                reorderBlock(dragBlockId, block.id, after);
                setDragBlockId(null);
                setDropTarget(null);
              }}
            >
              {tool === 'select' && (
                <div className="sum-block-gutter" contentEditable={false}>
                  <button
                    type="button"
                    className="sum-gutter-btn"
                    onClick={(e) => openInsertMenu(e, block.id)}
                    title="Adicionar bloco abaixo"
                    aria-label="Adicionar bloco abaixo"
                  >
                    <Plus size={13} />
                  </button>
                  <button
                    type="button"
                    className="sum-gutter-btn drag"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', block.id);
                      setDragBlockId(block.id);
                    }}
                    onDragEnd={() => {
                      setDragBlockId(null);
                      setDropTarget(null);
                    }}
                    onClick={(e) => openBlockActionsMenu(e, block, idx)}
                    title="Opções do bloco (arraste para reordenar)"
                    aria-label="Opções do bloco"
                  >
                    <GripVertical size={13} />
                  </button>
                </div>
              )}

              <div className="sum-block-content">
                {foldedGroup ? (() => {
                  const open = Boolean(expandedQa[block.id]);
                  const members = foldedGroup.memberBlockIds
                    .map((mid) => blockById.get(mid))
                    .filter((b): b is SummaryBlock => Boolean(b));
                  const blockPlain = (b: SummaryBlock) =>
                    b.type === 'list' ? b.items.map((it) => it.text).join('\n')
                    : 'text' in b && typeof b.text === 'string' ? b.text
                    : '';
                  const isMc =
                    members.some((m) => m.type === 'list' && m.items.length >= 2) ||
                    hasMultipleChoiceAlternatives([blockPlain(block), ...members.map(blockPlain)].join('\n'));
                  const wrong = detectGabaritoTone(foldedGroup.answerMd, isMc) === 'wrong';
                  return (
                    <div
                      className={`sum-qa-card${open ? ' open' : ''}${wrong ? ' is-wrong' : ''}`}
                      onClick={(e) => handleQaCardClick(e, block.id)}
                    >
                      <div className="sum-qa-body">
                        {renderBlockBody(block, true)}
                        {members.map((mb) => (
                          <div key={mb.id} className="sum-qa-member">
                            {renderBlockBody(mb, true)}
                          </div>
                        ))}
                      </div>
                      <div className="sum-qa-foot">
                        <span className="sum-qa-toggle-hint">
                          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          <span>{open ? 'Ocultar gabarito' : 'Ver gabarito'}</span>
                        </span>
                        {tool === 'select' && !isEditingThis && (
                          <button
                            type="button"
                            className="sum-qa-edit-btn"
                            title="Editar questão"
                            aria-label="Editar questão"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (block.type === 'list' && block.items[0]) {
                                setActiveEdit({ blockId: block.id, subKey: block.items[0].id, focusAt: 'end' });
                              } else {
                                setActiveEdit({ blockId: block.id, focusAt: 'end' });
                              }
                            }}
                          >
                            <Pencil size={12} />
                          </button>
                        )}
                      </div>
                      <Collapse open={open}>
                        <div className="sum-qa-answer" onClick={(e) => e.stopPropagation()}>
                          <div className="sum-qa-answer-head">
                            <span className="sum-qa-answer-label">Gabarito</span>
                          </div>
                          <div
                            className="sum-qa-answer-body"
                            data-hl-seg={`${block.id}:ans`}
                            onClick={(e) => {
                              if (tool === 'eraser') {
                                const mark = (e.target as HTMLElement)?.closest<HTMLElement>('mark.sum-hl');
                                if (mark?.dataset.hlId) {
                                  e.preventDefault();
                                  onEraseHighlight(mark.dataset.hlId);
                                }
                              }
                            }}
                            dangerouslySetInnerHTML={{ __html: highlightedHtml[`${block.id}:ans`] || '' }}
                          />
                        </div>
                      </Collapse>
                    </div>
                  );
                })() : renderBlockBody(block, false)}
              </div>
            </div>
          );
        })
      )}

      {qaAnalysis.hiddenBlockIds.size > 0 && tool === 'select' && (
        <div className="sum-qa-folded-bar">
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => setShowOriginalGabarito((v) => !v)}
          >
            {showOriginalGabarito ? 'Ocultar gabarito dentro das perguntas' : 'Mostrar gabarito original para editar'}
          </button>
        </div>
      )}

      {tool === 'select' && blocks.length > 0 && (
        <div className="sum-add-bottom">
          <button type="button" className="sum-add-bottom-btn" onClick={handleBottomAdd}>
            <Plus size={14} />Adicionar parágrafo ou digite / para comandos…
          </button>
          <button
            type="button"
            className="btn ghost sm"
            onClick={(e) => openInsertMenu(e, blocks[blocks.length - 1]?.id || null)}
          >
            Inserir bloco
          </button>
        </div>
      )}

      {renderedSlash && (
        <div
          className={`sum-slash-menu${slashClosing ? ' closing' : ''}`}
          style={{ left: renderedSlash.slash.x, top: renderedSlash.slash.y }}
          role="listbox"
          aria-label="Inserir bloco"
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="sum-slash-head">Blocos</div>
          {renderedSlash.options.map((opt, idx) => (
            <button
              key={opt.kind}
              type="button"
              role="option"
              aria-selected={idx === renderedSlash.slash.index}
              className={`sum-slash-item${idx === renderedSlash.slash.index ? ' on' : ''}`}
              onClick={() => applySlashCommand(opt.kind)}
            >
              <span className="sum-slash-ico"><opt.icon size={15} /></span>
              <span className="sum-slash-txt">
                <b>{opt.label}</b>
                <span>{opt.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {renderedFormatBar && (
        <div
          className={`sum-inline-bar${formatBarClosing ? ' closing' : ''}`}
          style={{ left: renderedFormatBar.x, top: renderedFormatBar.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            title="Negrito (Ctrl+B)"
            aria-label="Negrito"
            onClick={() => document.execCommand('bold')}
          >
            <Bold size={13} />
          </button>
          <button
            type="button"
            title="Itálico (Ctrl+I)"
            aria-label="Itálico"
            onClick={() => document.execCommand('italic')}
          >
            <Italic size={13} />
          </button>
          <button
            type="button"
            title="Código inline (Ctrl+E)"
            aria-label="Código"
            onClick={toggleInlineCode}
          >
            <Code size={13} />
          </button>
          <span className="sum-inline-sep" />
          <button
            type="button"
            title="Destacar com marca-texto"
            aria-label="Destacar"
            onClick={() => {
              const sel = window.getSelection();
              if (!sel || sel.isCollapsed || !sel.rangeCount) return;
              const range = sel.getRangeAt(0).cloneRange();
              // Commita primeiro para voltar ao modo de leitura se necessário, ou extrai direto
              onHighlightSelection(range);
              sel.removeAllRanges();
              setFormatBar(null);
            }}
          >
            <Highlighter size={13} />
          </button>
        </div>
      )}

      {gutterMenu.node}
    </div>
  );
}

/* ==================== RichEditable (inline Notion cell/block) ==================== */

function RichEditable({
  initialMd,
  focusAt,
  placeholder,
  allowSlash,
  onSlashChange,
  onSlashKey,
  onMarkdownShortcut,
  onCommit,
  onEnter,
  onEmptyBackspace,
  onTab,
  onCancel,
}: {
  initialMd: string;
  focusAt: 'start' | 'end' | { x: number; y: number };
  placeholder?: string;
  allowSlash?: boolean;
  onSlashChange?: (pos: { query: string; x: number; y: number } | null) => void;
  onSlashKey?: (e: React.KeyboardEvent) => boolean;
  onMarkdownShortcut?: (kind: BlockKind, rest: string) => void;
  onCommit: (md: string) => void;
  onEnter?: (beforeMd: string, afterMd: string) => void;
  onEmptyBackspace?: () => void;
  onTab?: (shift: boolean, currentMd: string) => void;
  onCancel?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const doneRef = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    doneRef.current = false;
    el.innerHTML = initialMd ? renderInlineMarkdown(initialMd) : '';
    placeCaret(el, focusAt);
  }, []);

  const readMd = () => (ref.current ? htmlToInlineMarkdown(ref.current) : initialMd);

  const splitAtCaret = (): [string, string] => {
    const el = ref.current;
    if (!el) return [initialMd, ''];
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) {
      return [readMd(), ''];
    }
    const range = sel.getRangeAt(0);
    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(el);
    beforeRange.setEnd(range.startContainer, range.startOffset);

    const afterRange = document.createRange();
    afterRange.selectNodeContents(el);
    afterRange.setStart(range.endContainer, range.endOffset);

    const dBefore = document.createElement('div');
    dBefore.appendChild(beforeRange.cloneContents());
    const dAfter = document.createElement('div');
    dAfter.appendChild(afterRange.cloneContents());

    return [htmlToInlineMarkdown(dBefore), htmlToInlineMarkdown(dAfter)];
  };

  const handleInput = () => {
    const el = ref.current;
    if (!el) return;
    const text = (el.textContent || '').replace(/\u00A0/g, ' ');

    if (onMarkdownShortcut) {
      if (text === '---') {
        doneRef.current = true;
        onMarkdownShortcut('hr', '');
        return;
      }
      const m = text.match(/^(#{1,3}|[-*]|1\.|>)\s(.*)$/);
      if (m) {
        const prefix = m[1];
        const rest = m[2];
        const kindMap: Record<string, BlockKind> = {
          '#': 'h1',
          '##': 'h2',
          '###': 'h3',
          '-': 'ul',
          '*': 'ul',
          '1.': 'ol',
          '>': 'blockquote',
        };
        const kind = kindMap[prefix];
        if (kind) {
          doneRef.current = true;
          onMarkdownShortcut(kind, rest);
          return;
        }
      }
    }

    if (allowSlash && onSlashChange) {
      if (text.startsWith('/') && !/\s/.test(text)) {
        const rect = el.getBoundingClientRect();
        const menuW = 240;
        const menuH = 300;
        const x = Math.min(rect.left, window.innerWidth - menuW - 16);
        const y = rect.bottom + menuH > window.innerHeight ? Math.max(12, rect.top - menuH - 6) : rect.bottom + 6;
        onSlashChange({ query: text.slice(1), x, y });
      } else {
        onSlashChange(null);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (onSlashKey && onSlashKey(e)) return;

    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      document.execCommand('bold');
      return;
    }
    if (mod && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      document.execCommand('italic');
      return;
    }
    if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      toggleInlineCode();
      return;
    }

    if (e.key === 'Tab' && onTab) {
      e.preventDefault();
      onTab(e.shiftKey, readMd());
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && onEnter) {
      e.preventDefault();
      doneRef.current = true;
      const [before, after] = splitAtCaret();
      onEnter(before, after);
      return;
    }

    if (e.key === 'Backspace' && onEmptyBackspace) {
      const txt = (ref.current?.textContent || '').replace(/\u00A0/g, '').trim();
      if (!txt) {
        e.preventDefault();
        doneRef.current = true;
        onEmptyBackspace();
        return;
      }
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      doneRef.current = true;
      onCommit(readMd());
      onCancel?.();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    // Cola texto simples para evitar HTML externo quebrado
    const plain = e.clipboardData.getData('text/plain');
    if (plain) {
      e.preventDefault();
      document.execCommand('insertText', false, plain);
    }
  };

  return (
    <div
      ref={ref}
      className="sum-editable"
      contentEditable
      suppressContentEditableWarning
      data-placeholder={placeholder || ''}
      onInput={handleInput}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onBlur={() => {
        if (doneRef.current) return;
        doneRef.current = true;
        onCommit(readMd());
      }}
    />
  );
}
