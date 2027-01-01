import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Crop,
  Eye,
  EyeOff,
  ImagePlus,
  Layers,
  Link2,
  Trash2,
  Undo2,
  Unlink2,
} from 'lucide-react';
import type { FlashcardOcclusion, OcclusionMask, OcclusionMode } from '../lib/types';
import { extractOcclusionGroups } from '../lib/fsrs';
import { compressImageBlobToDataUrl } from '../lib/snip';
import { uid } from '../lib/util';
import { getWebFcImageVersion, resolveFlashcardImageSrc, subscribeWebFcImages } from '../lib/fcImageCache';

type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLES: HandleDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const MIN_MASK_SIZE = 0.018;

const GROUP_ACCENTS = [
  '#ff6b2c',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#a855f7',
  '#ec4899',
  '#06b6d4',
  '#ef4444',
];

function groupAccent(group: number): string {
  return GROUP_ACCENTS[(Math.max(1, group) - 1) % GROUP_ACCENTS.length];
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function nextFreeGroup(masks: OcclusionMask[]): number {
  const used = new Set(masks.map((m) => m.group));
  let n = 1;
  while (used.has(n) && n < 50) n++;
  return n;
}

// =============================================================================
// Visualizador de Oclusão de Imagem (Revisão, Explorar e Busca)
// =============================================================================

export interface ImageOcclusionViewProps {
  occlusion: FlashcardOcclusion;
  /** Grupo sendo testado (1, 2, ...). Omitido no modo 'browse'/'thumb' para exibir todas as caixas. */
  activeGroup?: number;
  revealed?: boolean;
  variant?: 'review' | 'browse' | 'thumb';
  /** Se true no modo review, permite alternar visibilidade das demais máscaras após revelar */
  allowToggleOthers?: boolean;
}

export function ImageOcclusionView({
  occlusion,
  activeGroup,
  revealed = false,
  variant = 'review',
  allowToggleOthers = true,
}: ImageOcclusionViewProps) {
  const [peekAll, setPeekAll] = useState(false);
  const fcImgVer = useSyncExternalStore(subscribeWebFcImages, getWebFcImageVersion, getWebFcImageVersion);
  const resolvedSrc = useMemo(() => {
    void fcImgVer;
    return resolveFlashcardImageSrc(occlusion.image);
  }, [occlusion.image, fcImgVer]);

  // Reseta o botão "Mostrar outras" quando muda de card ou volta a ocultar
  useEffect(() => {
    setPeekAll(false);
  }, [activeGroup, revealed, occlusion.image]);

  const isReview = variant === 'review';
  const hasOtherMasks = useMemo(() => {
    if (!isReview || activeGroup == null) return false;
    return occlusion.masks.some((m) => m.group !== activeGroup);
  }, [isReview, activeGroup, occlusion.masks]);

  const showToggleBtn =
    isReview &&
    allowToggleOthers &&
    revealed &&
    occlusion.mode === 'hide-all' &&
    hasOtherMasks;

  return (
    <div className={`fc-occ-view ${variant}`}>
      <div className="fc-occ-frame">
        <img
          src={resolvedSrc}
          alt="Imagem do flashcard"
          className="fc-occ-img"
          data-no-resize="1"
          draggable={false}
        />
        <div className="fc-occ-layer" aria-hidden="true">
          {occlusion.masks.map((m) => {
            if (!isReview) {
              const color = groupAccent(m.group);
              return (
                <div
                  key={m.id}
                  className="fc-occ-box preview"
                  style={{
                    left: `${m.x * 100}%`,
                    top: `${m.y * 100}%`,
                    width: `${m.w * 100}%`,
                    height: `${m.h * 100}%`,
                    borderColor: color,
                    backgroundColor: variant === 'thumb' ? `${color}b8` : `${color}4d`,
                  }}
                >
                  {variant === 'browse' && (
                    <span className="fc-occ-badge num" style={{ backgroundColor: color }}>
                      {m.group}
                    </span>
                  )}
                </div>
              );
            }

            const isTarget = activeGroup != null && m.group === activeGroup;
            if (!isTarget && occlusion.mode === 'hide-one') {
              return null;
            }

            const cls = isTarget
              ? revealed
                ? 'fc-occ-box target revealed'
                : 'fc-occ-box target hidden'
              : peekAll
                ? 'fc-occ-box other peeked'
                : 'fc-occ-box other hidden';

            return (
              <div
                key={m.id}
                className={cls}
                style={{
                  left: `${m.x * 100}%`,
                  top: `${m.y * 100}%`,
                  width: `${m.w * 100}%`,
                  height: `${m.h * 100}%`,
                }}
              >
                {isTarget && !revealed && (
                  <span className="fc-occ-qmark" aria-hidden="true">?</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {showToggleBtn && (
        <div className="fc-occ-view-tools">
          <button
            type="button"
            className="fc-occ-peek-btn"
            onClick={(e) => {
              e.stopPropagation();
              setPeekAll((v) => !v);
            }}
            title={peekAll ? 'Voltar a ocultar as demais máscaras' : 'Revelar temporariamente as demais máscaras'}
          >
            {peekAll ? <EyeOff size={13} /> : <Eye size={13} />}
            <span>{peekAll ? 'Ocultar outras' : 'Ver todas as máscaras'}</span>
          </button>
        </div>
      )}
    </div>
  );
}

// =============================================================================
// Editor Interativo de Oclusão de Imagem (dentro do FlashcardModal)
// =============================================================================

export interface ImageOcclusionEditorProps {
  value: FlashcardOcclusion | null;
  onChange: (next: FlashcardOcclusion | null) => void;
  onRequestSnip: () => void;
  onNotify?: (msg: string) => void;
}

type InteractionState =
  | {
      type: 'draw';
      startX: number;
      startY: number;
      curX: number;
      curY: number;
      pointerId: number;
    }
  | {
      type: 'move';
      startX: number;
      startY: number;
      origins: Record<string, { x: number; y: number; w: number; h: number }>;
      pointerId: number;
      moved: boolean;
    }
  | {
      type: 'resize';
      maskId: string;
      dir: HandleDir;
      startX: number;
      startY: number;
      origin: { x: number; y: number; w: number; h: number };
      pointerId: number;
      moved: boolean;
    };

export function ImageOcclusionEditor({
  value,
  onChange,
  onRequestSnip,
  onNotify,
}: ImageOcclusionEditorProps) {
  const fcImgVer = useSyncExternalStore(subscribeWebFcImages, getWebFcImageVersion, getWebFcImageVersion);
  const resolvedEditorImage = useMemo(() => {
    void fcImgVer;
    return value ? resolveFlashcardImageSrc(value.image) : '';
  }, [value?.image, fcImgVer]);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef<FlashcardOcclusion | null>(value);
  valueRef.current = value;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [drawDraft, setDrawDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [history, setHistory] = useState<OcclusionMask[][]>([]);
  const interactionRef = useRef<InteractionState | null>(null);
  const preDragMasksRef = useRef<OcclusionMask[] | null>(null);

  // Limpa seleção órfã quando as máscaras mudam externamente (ex.: exclusão de chip)
  useEffect(() => {
    if (!value) {
      setSelectedIds([]);
      setHistory([]);
      return;
    }
    const valid = new Set(value.masks.map((m) => m.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [value]);

  const commitMasks = useCallback(
    (nextMasks: OcclusionMask[], pushHistory = true) => {
      const cur = valueRef.current;
      if (!cur) return;
      if (pushHistory) {
        setHistory((h) => [...h.slice(-24), cur.masks]);
      }
      onChange({ ...cur, masks: nextMasks });
    },
    [onChange],
  );

  const handleUndo = useCallback(() => {
    const cur = valueRef.current;
    if (!cur || history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    onChange({ ...cur, masks: prev });
  }, [history, onChange]);

  const loadImageBlob = useCallback(
    async (blob: Blob) => {
      const dataUrl = await compressImageBlobToDataUrl(blob, 1600);
      if (!dataUrl) {
        onNotify?.('Não foi possível ler esta imagem.');
        return;
      }
      const cur = valueRef.current;
      setHistory([]);
      setSelectedIds([]);
      onChange({
        image: dataUrl,
        mode: cur?.mode ?? 'hide-all',
        masks: [],
      });
    },
    [onChange, onNotify],
  );

  const handleFileChange = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    await loadImageBlob(file);
  };

  const handleDrop = async (e: ReactDragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const file = Array.from(e.dataTransfer.files || []).find((f) => f.type.startsWith('image/'));
    if (file) await loadImageBlob(file);
  };

  const setMode = (mode: OcclusionMode) => {
    if (!value || value.mode === mode) return;
    onChange({ ...value, mode });
  };

  const deleteSelected = useCallback(() => {
    const cur = valueRef.current;
    if (!cur || selectedIds.length === 0) return;
    const drop = new Set(selectedIds);
    commitMasks(cur.masks.filter((m) => !drop.has(m.id)));
    setSelectedIds([]);
  }, [commitMasks, selectedIds]);

  const assignGroupToSelected = useCallback(
    (group: number) => {
      const cur = valueRef.current;
      if (!cur || selectedIds.length === 0) return;
      const targetSet = new Set(selectedIds);
      const safeGroup = clamp(Math.round(group), 1, 50);
      commitMasks(
        cur.masks.map((m) => (targetSet.has(m.id) ? { ...m, group: safeGroup } : m)),
      );
    },
    [commitMasks, selectedIds],
  );

  const groupSelectedTogether = useCallback(() => {
    const cur = valueRef.current;
    if (!cur || selectedIds.length < 2) return;
    const targetSet = new Set(selectedIds);
    const selectedMasks = cur.masks.filter((m) => targetSet.has(m.id));
    if (selectedMasks.length < 2) return;
    const targetGroup = Math.min(...selectedMasks.map((m) => m.group));
    commitMasks(
      cur.masks.map((m) => (targetSet.has(m.id) ? { ...m, group: targetGroup } : m)),
    );
  }, [commitMasks, selectedIds]);

  const ungroupSelected = useCallback(() => {
    const cur = valueRef.current;
    if (!cur || selectedIds.length === 0) return;
    const targetSet = new Set(selectedIds);
    const working = cur.masks.map((m) => ({ ...m }));
    const used = new Set(working.map((m) => m.group));
    let firstKept = true;
    for (let i = 0; i < working.length; i++) {
      if (!targetSet.has(working[i].id)) continue;
      if (firstKept) {
        firstKept = false;
        continue;
      }
      let nextG = 1;
      while (used.has(nextG) && nextG < 50) nextG++;
      used.add(nextG);
      working[i].group = nextG;
    }
    commitMasks(working);
  }, [commitMasks, selectedIds]);

  const updateSelectedLabel = (label: string) => {
    const cur = valueRef.current;
    if (!cur || selectedIds.length !== 1) return;
    const targetId = selectedIds[0];
    const clean = label.slice(0, 80);
    onChange({
      ...cur,
      masks: cur.masks.map((m) =>
        m.id === targetId ? { ...m, label: clean || undefined } : m,
      ),
    });
  };

  // Atalhos dentro do editor de máscaras (Delete, G para agrupar, Ctrl+Z para desfazer, Esc para desmarcar)
  useEffect(() => {
    if (!value) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (document.querySelector('.overlay:not(.closing)')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z' && history.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        handleUndo();
        return;
      }
      if (selectedIds.length === 0) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        deleteSelected();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIds([]);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'g' && selectedIds.length >= 2) {
        e.preventDefault();
        e.stopPropagation();
        groupSelectedTogether();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [value, selectedIds.length, history.length, deleteSelected, groupSelectedTogether, handleUndo]);

  const pointFromEvent = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = stageRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 4 || r.height <= 4) return null;
    return {
      x: clamp((clientX - r.left) / r.width, 0, 1),
      y: clamp((clientY - r.top) / r.height, 0, 1),
    };
  };

  const onStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !value) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-occ-mask]')) return;
    const pt = pointFromEvent(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    setSelectedIds([]);
    stageRef.current?.setPointerCapture?.(e.pointerId);
    interactionRef.current = {
      type: 'draw',
      startX: pt.x,
      startY: pt.y,
      curX: pt.x,
      curY: pt.y,
      pointerId: e.pointerId,
    };
    setDrawDraft({ x: pt.x, y: pt.y, w: 0, h: 0 });
  };

  const onMaskPointerDown = (e: ReactPointerEvent<HTMLDivElement>, mask: OcclusionMask) => {
    if (e.button !== 0 || !value) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = pointFromEvent(e.clientX, e.clientY);
    if (!pt) return;

    let nextSelected: string[];
    if (e.shiftKey) {
      nextSelected = selectedIds.includes(mask.id)
        ? selectedIds.filter((id) => id !== mask.id)
        : [...selectedIds, mask.id];
      setSelectedIds(nextSelected);
      if (!nextSelected.includes(mask.id)) return;
    } else if (selectedIds.includes(mask.id)) {
      nextSelected = selectedIds;
    } else {
      nextSelected = [mask.id];
      setSelectedIds(nextSelected);
    }

    const origins: Record<string, { x: number; y: number; w: number; h: number }> = {};
    for (const m of value.masks) {
      if (nextSelected.includes(m.id)) {
        origins[m.id] = { x: m.x, y: m.y, w: m.w, h: m.h };
      }
    }
    preDragMasksRef.current = value.masks;
    stageRef.current?.setPointerCapture?.(e.pointerId);
    interactionRef.current = {
      type: 'move',
      startX: pt.x,
      startY: pt.y,
      origins,
      pointerId: e.pointerId,
      moved: false,
    };
  };

  const onHandlePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    mask: OcclusionMask,
    dir: HandleDir,
  ) => {
    if (e.button !== 0 || !value) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = pointFromEvent(e.clientX, e.clientY);
    if (!pt) return;
    preDragMasksRef.current = value.masks;
    stageRef.current?.setPointerCapture?.(e.pointerId);
    interactionRef.current = {
      type: 'resize',
      maskId: mask.id,
      dir,
      startX: pt.x,
      startY: pt.y,
      origin: { x: mask.x, y: mask.y, w: mask.w, h: mask.h },
      pointerId: e.pointerId,
      moved: false,
    };
  };

  const onStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const inter = interactionRef.current;
    const cur = valueRef.current;
    if (!inter || !cur) return;
    const pt = pointFromEvent(e.clientX, e.clientY);
    if (!pt) return;

    if (inter.type === 'draw') {
      inter.curX = pt.x;
      inter.curY = pt.y;
      const x = Math.min(inter.startX, pt.x);
      const y = Math.min(inter.startY, pt.y);
      const w = Math.abs(pt.x - inter.startX);
      const h = Math.abs(pt.y - inter.startY);
      setDrawDraft({ x, y, w, h });
      return;
    }

    if (inter.type === 'move') {
      const dx = pt.x - inter.startX;
      const dy = pt.y - inter.startY;
      if (!inter.moved && Math.abs(dx) < 0.003 && Math.abs(dy) < 0.003) return;
      inter.moved = true;
      const nextMasks = cur.masks.map((m) => {
        const orig = inter.origins[m.id];
        if (!orig) return m;
        return {
          ...m,
          x: Number(clamp(orig.x + dx, 0, 1 - orig.w).toFixed(4)),
          y: Number(clamp(orig.y + dy, 0, 1 - orig.h).toFixed(4)),
        };
      });
      onChange({ ...cur, masks: nextMasks });
      return;
    }

    if (inter.type === 'resize') {
      const dx = pt.x - inter.startX;
      const dy = pt.y - inter.startY;
      if (!inter.moved && Math.abs(dx) < 0.002 && Math.abs(dy) < 0.002) return;
      inter.moved = true;
      const { x: ox, y: oy, w: ow, h: oh } = inter.origin;
      let left = ox;
      let top = oy;
      let right = ox + ow;
      let bottom = oy + oh;

      if (inter.dir.includes('w')) left = clamp(ox + dx, 0, right - MIN_MASK_SIZE);
      if (inter.dir.includes('e')) right = clamp(ox + ow + dx, left + MIN_MASK_SIZE, 1);
      if (inter.dir.includes('n')) top = clamp(oy + dy, 0, bottom - MIN_MASK_SIZE);
      if (inter.dir.includes('s')) bottom = clamp(oy + oh + dy, top + MIN_MASK_SIZE, 1);

      const nextMasks = cur.masks.map((m) =>
        m.id === inter.maskId
          ? {
              ...m,
              x: Number(left.toFixed(4)),
              y: Number(top.toFixed(4)),
              w: Number((right - left).toFixed(4)),
              h: Number((bottom - top).toFixed(4)),
            }
          : m,
      );
      onChange({ ...cur, masks: nextMasks });
    }
  };

  const finishInteraction = () => {
    const inter = interactionRef.current;
    const cur = valueRef.current;
    interactionRef.current = null;

    if (!inter || !cur) {
      setDrawDraft(null);
      preDragMasksRef.current = null;
      return;
    }

    try {
      stageRef.current?.releasePointerCapture?.(inter.pointerId);
    } catch {
      // ignora se já solto
    }

    if (inter.type === 'draw') {
      const x = Math.min(inter.startX, inter.curX);
      const y = Math.min(inter.startY, inter.curY);
      const w = Math.abs(inter.curX - inter.startX);
      const h = Math.abs(inter.curY - inter.startY);
      setDrawDraft(null);
      if (w >= MIN_MASK_SIZE && h >= MIN_MASK_SIZE) {
        const newMask: OcclusionMask = {
          id: uid(),
          x: Number(x.toFixed(4)),
          y: Number(y.toFixed(4)),
          w: Number(Math.min(w, 1 - x).toFixed(4)),
          h: Number(Math.min(h, 1 - y).toFixed(4)),
          group: nextFreeGroup(cur.masks),
        };
        commitMasks([...cur.masks, newMask]);
        setSelectedIds([newMask.id]);
      }
      return;
    }

    if ((inter.type === 'move' || inter.type === 'resize') && inter.moved && preDragMasksRef.current) {
      const prevMasks = preDragMasksRef.current;
      setHistory((h) => [...h.slice(-24), prevMasks]);
    }
    preDragMasksRef.current = null;
  };

  const groups = useMemo(() => extractOcclusionGroups(value), [value]);
  const selectedMasks = useMemo(
    () => (value ? value.masks.filter((m) => selectedIds.includes(m.id)) : []),
    [value, selectedIds],
  );
  const singleSelected = selectedMasks.length === 1 ? selectedMasks[0] : null;
  const selectedSameGroup = useMemo(() => {
    if (selectedMasks.length < 2) return false;
    const first = selectedMasks[0].group;
    return selectedMasks.every((m) => m.group === first);
  }, [selectedMasks]);
  const singleGroupCount = useMemo(() => {
    if (!value || !singleSelected) return 0;
    return value.masks.filter((m) => m.group === singleSelected.group).length;
  }, [value, singleSelected]);

  return (
    <div
      className={`fc-occ-editor${dragOver ? ' drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleFileChange(e.target.files);
          e.target.value = '';
        }}
      />

      {!value?.image ? (
        <div className="fc-occ-empty">
          <div className="fc-occ-empty-title">Adicione uma imagem para criar as máscaras</div>
          <p className="fc-occ-empty-hint">
            Cole um print com <kbd>Ctrl+V</kbd>, arraste uma imagem para cá ou escolha uma opção abaixo.
          </p>
          <div className="fc-occ-empty-acts">
            <button type="button" className="btn sm primary" onClick={onRequestSnip}>
              <Crop size={14} />Recortar print
            </button>
            <button
              type="button"
              className="btn sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={14} />Escolher imagem
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="fc-occ-toolbar">
            <div className="seg sm" role="group" aria-label="Modo de oclusão">
              <button
                type="button"
                aria-pressed={value.mode === 'hide-all'}
                onClick={() => setMode('hide-all')}
                title="Oculta todas as caixas desenhadas e revela apenas a caixa testada"
              >
                Ocultar tudo
              </button>
              <button
                type="button"
                aria-pressed={value.mode === 'hide-one'}
                onClick={() => setMode('hide-one')}
                title="Oculta somente a caixa testada e deixa as demais visíveis"
              >
                Ocultar um
              </button>
            </div>

            <div className="fc-occ-toolbar-acts">
              <button
                type="button"
                className="icon-btn sm"
                disabled={history.length === 0}
                onClick={handleUndo}
                title="Desfazer última ação nas máscaras (Ctrl+Z)"
                aria-label="Desfazer"
              >
                <Undo2 size={13} />
              </button>
              <button
                type="button"
                className="icon-btn sm"
                onClick={onRequestSnip}
                title="Recortar novo print para substituir a imagem"
                aria-label="Recortar novo print"
              >
                <Crop size={13} />
              </button>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => fileInputRef.current?.click()}
                title="Escolher outra imagem do computador"
                aria-label="Trocar imagem"
              >
                <ImagePlus size={13} />
              </button>
              {value.masks.length > 0 && (
                <button
                  type="button"
                  className="icon-btn sm danger"
                  onClick={() => {
                    commitMasks([]);
                    setSelectedIds([]);
                  }}
                  title="Remover todas as máscaras desenhadas"
                  aria-label="Limpar máscaras"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          </div>

          <div className="fc-occ-canvas-wrap">
            <div
              ref={stageRef}
              className="fc-occ-stage"
              onPointerDown={onStagePointerDown}
              onPointerMove={onStagePointerMove}
              onPointerUp={finishInteraction}
              onPointerCancel={finishInteraction}
            >
              <img
                src={resolvedEditorImage}
                alt="Base de oclusão"
                className="fc-occ-img"
                data-no-resize="1"
                draggable={false}
              />

              <div className="fc-occ-layer">
                {value.masks.map((m) => {
                  const isSel = selectedIds.includes(m.id);
                  const color = groupAccent(m.group);
                  return (
                    <div
                      key={m.id}
                      data-occ-mask={m.id}
                      className={`fc-occ-box edit${isSel ? ' selected' : ''}`}
                      style={{
                        left: `${m.x * 100}%`,
                        top: `${m.y * 100}%`,
                        width: `${m.w * 100}%`,
                        height: `${m.h * 100}%`,
                        borderColor: color,
                        backgroundColor: isSel ? `${color}8c` : `${color}73`,
                      }}
                      onPointerDown={(e) => onMaskPointerDown(e, m)}
                    >
                      <span className="fc-occ-badge num" style={{ backgroundColor: color }}>
                        {m.group}
                      </span>
                      {m.label && <span className="fc-occ-mask-lbl">{m.label}</span>}

                      {isSel && selectedIds.length === 1 &&
                        HANDLES.map((dir) => (
                          <div
                            key={dir}
                            className={`fc-occ-handle ${dir}`}
                            onPointerDown={(e) => onHandlePointerDown(e, m, dir)}
                          />
                        ))}
                    </div>
                  );
                })}

                {drawDraft && drawDraft.w > 0 && drawDraft.h > 0 && (
                  <div
                    className="fc-occ-box drawing"
                    style={{
                      left: `${drawDraft.x * 100}%`,
                      top: `${drawDraft.y * 100}%`,
                      width: `${drawDraft.w * 100}%`,
                      height: `${drawDraft.h * 100}%`,
                    }}
                  />
                )}
              </div>
            </div>
          </div>

          {selectedMasks.length > 0 ? (
            <div className="fc-occ-selbar">
              {selectedMasks.length > 1 ? (
                <div className="fc-occ-selbar-row">
                  <span className="fc-occ-selbar-info num">
                    <Layers size={13} />
                    {selectedMasks.length} caixas selecionadas
                  </span>
                  <div className="fc-occ-selbar-acts">
                    {!selectedSameGroup && (
                      <button
                        type="button"
                        className="btn sm primary"
                        onClick={groupSelectedTogether}
                        title="Agrupar estas caixas para revelarem juntas no mesmo card (G)"
                      >
                        <Link2 size={13} />Agrupar
                      </button>
                    )}
                    {selectedSameGroup && (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={ungroupSelected}
                        title="Separar em cartões individuais"
                      >
                        <Unlink2 size={13} />Separar
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn sm danger"
                      onClick={deleteSelected}
                      title="Excluir caixas selecionadas (Del)"
                      aria-label="Excluir caixas selecionadas"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ) : singleSelected ? (
                <div className="fc-occ-selbar-col">
                  <div className="fc-occ-selbar-row">
                    <div className="fc-occ-group-pick" role="group" aria-label="Grupo da caixa">
                      <span className="fc-occ-selbar-lbl">Grupo</span>
                      {groups.map((g) => (
                        <button
                          key={g}
                          type="button"
                          className={`fc-occ-gbtn num${singleSelected.group === g ? ' on' : ''}`}
                          style={
                            singleSelected.group === g
                              ? { backgroundColor: groupAccent(g), borderColor: groupAccent(g), color: '#fff' }
                              : undefined
                          }
                          onClick={() => assignGroupToSelected(g)}
                          title={`Colocar caixa no grupo #${g}`}
                        >
                          {g}
                        </button>
                      ))}
                      {singleGroupCount > 1 && (
                        <button
                          type="button"
                          className="fc-occ-gbtn add"
                          onClick={() => assignGroupToSelected(nextFreeGroup(value.masks))}
                          title="Mover esta caixa para um novo grupo individual"
                        >
                          + Novo
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      className="icon-btn sm danger"
                      onClick={deleteSelected}
                      title="Excluir caixa selecionada (Del)"
                      aria-label="Excluir caixa selecionada"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <input
                    type="text"
                    className="field fc-occ-lbl-inp"
                    value={singleSelected.label || ''}
                    onChange={(e) => updateSelectedLabel(e.target.value)}
                    placeholder="Rótulo opcional para busca (ex.: Classe B, Ventrículo esquerdo)…"
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <div className="fc-occ-hint-line">
              {value.masks.length === 0
                ? 'Arraste sobre a imagem para desenhar retângulos sobre o que deseja ocultar.'
                : 'Arraste para desenhar mais caixas · clique para mover/redimensionar · Shift+clique para agrupar.'}
            </div>
          )}
        </>
      )}
    </div>
  );
}
