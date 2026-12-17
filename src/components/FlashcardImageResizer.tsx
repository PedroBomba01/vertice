import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Minus, Plus, RotateCcw, Scaling, Trash2 } from 'lucide-react';
import {
  FC_IMG_MAX_WIDTH,
  FC_IMG_MIN_WIDTH,
  clampFlashcardImageWidth,
  parseFlashcardImageWidth,
} from '../lib/fsrs';

type ImgResizeDir = 'nw' | 'ne' | 'sw' | 'se' | 'e' | 'w';

const PRESET_WIDTHS = [25, 50, 75, 100] as const;

const CURSOR_BY_DIR: Record<ImgResizeDir, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  e: 'ew-resize',
  w: 'ew-resize',
};

interface BoxRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface SelectedImageTarget {
  img: HTMLImageElement;
  field?: string;
  fcIdx?: string;
  domIdx: number;
}

export interface FlashcardImageResizerProps {
  /** Elemento container onde ficam as `<img class="fc-img">` editáveis */
  containerRef: RefObject<HTMLElement | null>;
  /** Elemento opcional de rolagem/recorte (ex.: `.fc-rich-input`); padrão: viewport */
  clipRef?: RefObject<HTMLElement | null>;
  /** Callback disparado ao aplicar um novo tamanho (10..100%) ou restaurar automático (null) */
  onCommitSize: (img: HTMLImageElement, widthPct: number | null) => void;
  /** Opcional (usado no editor de card): permite remover a imagem selecionada */
  onDeleteImage?: (img: HTMLImageElement) => void;
  /** Camada z-index do portal (44 na revisão, 48 no widget editor) */
  zIndex?: number;
  /** Chave que limpa a seleção ao mudar de card ou virar o card na revisão */
  resetKey?: string | number;
  /** Notifica o pai quando há uma imagem selecionada (para coordenar atalhos) */
  onSelectionChange?: (selected: boolean) => void;
}

function getContainingBlockWidth(img: HTMLImageElement): number {
  let el: HTMLElement | null = img.parentElement;
  while (el && getComputedStyle(el).display === 'inline') {
    el = el.parentElement;
  }
  if (!el) return Math.max(80, img.getBoundingClientRect().width || 300);
  const cs = getComputedStyle(el);
  const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  return Math.max(80, el.clientWidth - pad);
}

function getVisibleRect(img: HTMLImageElement, clipEl: HTMLElement | null): BoxRect | null {
  const r = img.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let minX = 0;
  let minY = 0;
  let maxX = vw;
  let maxY = vh;

  if (clipEl) {
    const cr = clipEl.getBoundingClientRect();
    minX = Math.max(minX, cr.left);
    minY = Math.max(minY, cr.top);
    maxX = Math.min(maxX, cr.right);
    maxY = Math.min(maxY, cr.bottom);
  }

  const visLeft = Math.max(r.left, minX);
  const visTop = Math.max(r.top, minY);
  const visRight = Math.min(r.right, maxX);
  const visBottom = Math.min(r.bottom, maxY);

  if (visRight - visLeft < 10 || visBottom - visTop < 10) return null;

  return {
    left: visLeft,
    top: visTop,
    width: visRight - visLeft,
    height: visBottom - visTop,
  };
}

function readTargetMeta(container: HTMLElement, img: HTMLImageElement): SelectedImageTarget {
  const fieldEl = img.closest('[data-fc-field]') as HTMLElement | null;
  const field = fieldEl?.dataset.fcField;
  const fcIdx = img.dataset.fcIdx;
  const imgs = Array.from(container.querySelectorAll('img'));
  const domIdx = Math.max(0, imgs.indexOf(img));
  return { img, field, fcIdx, domIdx };
}

function resolveTargetImg(container: HTMLElement, target: SelectedImageTarget): HTMLImageElement | null {
  if (target.img.isConnected && container.contains(target.img)) {
    return target.img;
  }
  if (target.field && target.fcIdx !== undefined) {
    const found = container.querySelector<HTMLImageElement>(
      `[data-fc-field="${target.field}"] img[data-fc-idx="${target.fcIdx}"]`,
    );
    if (found) return found;
  }
  if (target.fcIdx !== undefined) {
    const found = container.querySelector<HTMLImageElement>(`img[data-fc-idx="${target.fcIdx}"]`);
    if (found) return found;
  }
  const imgs = container.querySelectorAll<HTMLImageElement>('img');
  return imgs[target.domIdx] ?? null;
}

export function FlashcardImageResizer({
  containerRef,
  clipRef,
  onCommitSize,
  onDeleteImage,
  zIndex = 44,
  resetKey,
  onSelectionChange,
}: FlashcardImageResizerProps) {
  const [selected, setSelected] = useState<SelectedImageTarget | null>(null);
  const [box, setBox] = useState<BoxRect | null>(null);
  const [currentPct, setCurrentPct] = useState<number | null>(null);
  const [renderedPct, setRenderedPct] = useState<number>(100);
  const [dragging, setDragging] = useState<{ cursor: string; pct: number } | null>(null);
  const [hovered, setHovered] = useState<{ img: HTMLImageElement; rect: BoxRect } | null>(null);

  const toolbarRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<SelectedImageTarget | null>(null);
  const draggingRef = useRef(false);
  const onCommitRef = useRef(onCommitSize);
  const onDeleteRef = useRef(onDeleteImage);
  const onSelChangeRef = useRef(onSelectionChange);

  selectedRef.current = selected;
  draggingRef.current = Boolean(dragging);
  onCommitRef.current = onCommitSize;
  onDeleteRef.current = onDeleteImage;
  onSelChangeRef.current = onSelectionChange;

  useEffect(() => {
    onSelChangeRef.current?.(Boolean(selected));
  }, [selected]);

  useEffect(() => () => {
    onSelChangeRef.current?.(false);
  }, []);

  // Limpa seleção ao trocar de card ou virar resposta
  useEffect(() => {
    setSelected(null);
    setBox(null);
    setHovered(null);
  }, [resetKey]);

  const measureSelected = useCallback(() => {
    const container = containerRef.current;
    const cur = selectedRef.current;
    if (!container || !cur) {
      setBox(null);
      return;
    }
    const img = resolveTargetImg(container, cur);
    if (!img) {
      setSelected(null);
      setBox(null);
      return;
    }
    if (img !== cur.img) {
      const next = { ...cur, img };
      selectedRef.current = next;
      setSelected(next);
    }
    const vis = getVisibleRect(img, clipRef?.current ?? null);
    setBox(vis);
    const parsed = parseFlashcardImageWidth(img.getAttribute('style'));
    setCurrentPct(parsed);
    const cw = getContainingBlockWidth(img);
    const iw = img.getBoundingClientRect().width;
    if (cw > 0 && iw > 0) {
      setRenderedPct(clampFlashcardImageWidth(Math.round((iw / cw) * 100)));
    }
  }, [containerRef, clipRef]);

  // Listeners no container: clique para selecionar imagem, hover para dica discreta
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      const img = target?.closest('img') as HTMLImageElement | null;
      if (img && img.dataset.noResize !== '1' && container.contains(img)) {
        // Evita cursor de edição estranho ou seleção nativa do navegador sobre a imagem
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable) {
          document.activeElement.blur();
        }
        const meta = readTargetMeta(container, img);
        selectedRef.current = meta;
        setSelected(meta);
        setHovered(null);
        requestAnimationFrame(measureSelected);
      }
    };

    const onMouseOver = (e: MouseEvent) => {
      if (draggingRef.current) return;
      const target = e.target as HTMLElement | null;
      const img = target?.closest('img') as HTMLImageElement | null;
      if (!img || img.dataset.noResize === '1' || !container.contains(img)) return;
      if (selectedRef.current?.img === img) {
        setHovered(null);
        return;
      }
      const vis = getVisibleRect(img, clipRef?.current ?? null);
      if (vis && vis.width >= 72 && vis.height >= 36) {
        setHovered({ img, rect: vis });
      }
    };

    const onMouseOut = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const img = target?.closest('img') as HTMLImageElement | null;
      if (!img) return;
      const rel = e.relatedTarget as Node | null;
      if (rel && img.contains(rel)) return;
      setHovered((cur) => (cur && cur.img === img ? null : cur));
    };

    const onInput = () => {
      if (selectedRef.current) {
        setSelected(null);
        setBox(null);
      }
    };

    container.addEventListener('mousedown', onMouseDown);
    container.addEventListener('mouseover', onMouseOver);
    container.addEventListener('mouseout', onMouseOut);
    container.addEventListener('input', onInput);

    return () => {
      container.removeEventListener('mousedown', onMouseDown);
      container.removeEventListener('mouseover', onMouseOver);
      container.removeEventListener('mouseout', onMouseOut);
      container.removeEventListener('input', onInput);
    };
  }, [containerRef, clipRef, measureSelected]);

  // Atualiza posição do overlay em scroll, resize, mutações DOM e carregamento de imagem
  useLayoutEffect(() => {
    if (!selected) return;
    measureSelected();

    const container = containerRef.current;
    if (!container) return;

    let rafId: number | null = null;
    const schedule = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        measureSelected();
      });
    };

    const onScrollOrResize = () => schedule();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    if (ro) {
      ro.observe(container);
      if (selected.img.isConnected) ro.observe(selected.img);
      if (clipRef?.current && clipRef.current !== container) ro.observe(clipRef.current);
    }

    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(schedule) : null;
    if (mo) {
      mo.observe(container, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'src', 'class'],
      });
    }

    const imgEl = selected.img;
    imgEl.addEventListener('load', schedule);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      ro?.disconnect();
      mo?.disconnect();
      imgEl.removeEventListener('load', schedule);
    };
  }, [selected, containerRef, clipRef, measureSelected]);

  // Clique fora fecha a seleção (em fase capture para funcionar mesmo dentro de widgets que usam stopPropagation)
  useEffect(() => {
    if (!selected) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (draggingRef.current) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (toolbarRef.current?.contains(target)) return;
      if (overlayRef.current?.contains(target)) return;
      const container = containerRef.current;
      if (container && target instanceof HTMLElement) {
        const clickedImg = target.closest('img');
        if (clickedImg && container.contains(clickedImg)) return;
      }
      setSelected(null);
      setBox(null);
    };
    window.addEventListener('mousedown', onDocMouseDown, true);
    return () => window.removeEventListener('mousedown', onDocMouseDown, true);
  }, [selected, containerRef]);

  const applySize = useCallback(
    (nextPct: number | null) => {
      const container = containerRef.current;
      const cur = selectedRef.current;
      if (!container || !cur) return;
      const img = resolveTargetImg(container, cur);
      if (!img) {
        setSelected(null);
        setBox(null);
        return;
      }
      const normalized = nextPct === null ? null : clampFlashcardImageWidth(nextPct);
      if (normalized === null) {
        img.removeAttribute('style');
      } else {
        img.setAttribute('style', `width: ${normalized}%`);
      }
      onCommitRef.current(img, normalized);
      requestAnimationFrame(measureSelected);
    },
    [containerRef, measureSelected],
  );

  const stepSize = useCallback(
    (delta: number) => {
      const container = containerRef.current;
      const cur = selectedRef.current;
      if (!container || !cur) return;
      const img = resolveTargetImg(container, cur);
      if (!img) return;
      const explicit = parseFlashcardImageWidth(img.getAttribute('style'));
      const base =
        explicit ??
        clampFlashcardImageWidth(
          Math.round((img.getBoundingClientRect().width / getContainingBlockWidth(img)) * 100),
        );
      applySize(clampFlashcardImageWidth(base + delta));
    },
    [containerRef, applySize],
  );

  const handleDelete = useCallback(() => {
    const container = containerRef.current;
    const cur = selectedRef.current;
    const del = onDeleteRef.current;
    if (!container || !cur || !del) return;
    const img = resolveTargetImg(container, cur);
    if (!img) return;
    setSelected(null);
    setBox(null);
    del(img);
  }, [containerRef]);

  // Atalhos enquanto a imagem está selecionada: Esc fecha, +/- redimensiona, 0 restaura, Delete remove (no editor)
  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('.overlay:not(.closing)')) return;
      const t = e.target as HTMLElement | null;
      if (t && (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable)) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSelected(null);
        setBox(null);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        e.stopPropagation();
        stepSize(10);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        e.stopPropagation();
        stepSize(-10);
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        applySize(null);
        return;
      }
      if ((e.key === 'Backspace' || e.key === 'Delete') && onDeleteRef.current) {
        e.preventDefault();
        e.stopPropagation();
        handleDelete();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [selected, stepSize, applySize, handleDelete]);

  // Arrastar alças para redimensionar ao vivo
  const startDrag = (dir: ImgResizeDir, e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const container = containerRef.current;
    const cur = selectedRef.current;
    if (!container || !cur) return;
    const img = resolveTargetImg(container, cur);
    if (!img) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const rect = img.getBoundingClientRect();
    const startW = Math.max(24, rect.width);
    const startH = Math.max(24, rect.height);
    const aspect = startW / startH;
    const containerW = getContainingBlockWidth(img);
    const initialPct = clampFlashcardImageWidth(Math.round((startW / containerW) * 100));

    let latestPct = initialPct;
    let moved = false;

    setDragging({ cursor: CURSOR_BY_DIR[dir], pct: initialPct });

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      moved = true;

      let deltaW = 0;
      if (dir === 'e') {
        deltaW = dx;
      } else if (dir === 'w') {
        deltaW = -dx;
      } else if (dir === 'se') {
        deltaW = Math.abs(dx) >= Math.abs(dy * aspect) ? dx : dy * aspect;
      } else if (dir === 'ne') {
        deltaW = Math.abs(dx) >= Math.abs(-dy * aspect) ? dx : -dy * aspect;
      } else if (dir === 'sw') {
        deltaW = Math.abs(-dx) >= Math.abs(dy * aspect) ? -dx : dy * aspect;
      } else {
        // nw
        deltaW = Math.abs(-dx) >= Math.abs(-dy * aspect) ? -dx : -dy * aspect;
      }

      const nextPx = Math.max(containerW * (FC_IMG_MIN_WIDTH / 100), Math.min(containerW, startW + deltaW));
      const pct = clampFlashcardImageWidth(Math.round((nextPx / containerW) * 100));
      latestPct = pct;

      img.setAttribute('style', `width: ${pct}%`);
      setDragging({ cursor: CURSOR_BY_DIR[dir], pct });
      setCurrentPct(pct);
      setRenderedPct(pct);
      const vis = getVisibleRect(img, clipRef?.current ?? null);
      setBox(vis);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
      setDragging(null);
      if (moved) {
        onCommitRef.current(img, latestPct);
        requestAnimationFrame(measureSelected);
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  if (typeof document === 'undefined') return null;

  // Cálculo da posição da barra flutuante (sempre visível dentro da janela)
  const toolbarStyle = (() => {
    if (!box) return undefined;
    const estW = onDeleteImage ? 336 : 302;
    const estH = 34;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 10;

    let left = box.left + box.width / 2 - estW / 2;
    left = Math.max(margin, Math.min(vw - estW - margin, left));

    let top = box.top - estH - 8;
    if (top < 46) {
      const below = box.top + box.height + 8;
      if (below + estH <= vh - margin) {
        top = below;
      } else {
        top = Math.max(46, Math.min(vh - estH - margin, box.top + 8));
      }
    }

    return { left, top, zIndex: zIndex + 1 };
  })();

  const displayPct = dragging ? dragging.pct : currentPct;

  return createPortal(
    <>
      {/* Dica discreta ao passar o mouse sobre uma imagem não selecionada */}
      {hovered && !selected && !dragging && (
        <div
          className="fc-img-hover-hint"
          style={{
            left: hovered.rect.left + hovered.rect.width - 8,
            top: hovered.rect.top + 8,
            zIndex,
          }}
          aria-hidden="true"
        >
          <Scaling size={11} />
          <span>Ajustar tamanho</span>
        </div>
      )}

      {/* Escudo de cursor durante o arraste */}
      {dragging && (
        <div
          className="fc-img-drag-shield"
          style={{ cursor: dragging.cursor, zIndex: zIndex + 2 }}
          aria-hidden="true"
        />
      )}

      {/* Moldura ativa com alças de redimensionamento */}
      {selected && box && (
        <div
          ref={overlayRef}
          className={`fc-img-sel-frame${dragging ? ' dragging' : ''}`}
          style={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
            zIndex,
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div
            className="fc-img-handle corner nw"
            onMouseDown={(e) => startDrag('nw', e)}
            title="Arraste para redimensionar"
          />
          <div
            className="fc-img-handle corner ne"
            onMouseDown={(e) => startDrag('ne', e)}
            title="Arraste para redimensionar"
          />
          <div
            className="fc-img-handle corner sw"
            onMouseDown={(e) => startDrag('sw', e)}
            title="Arraste para redimensionar"
          />
          <div
            className="fc-img-handle corner se"
            onMouseDown={(e) => startDrag('se', e)}
            title="Arraste para redimensionar"
          />
          {box.height >= 44 && (
            <>
              <div
                className="fc-img-handle edge e"
                onMouseDown={(e) => startDrag('e', e)}
                title="Arraste para ajustar a largura"
              />
              <div
                className="fc-img-handle edge w"
                onMouseDown={(e) => startDrag('w', e)}
                title="Arraste para ajustar a largura"
              />
            </>
          )}
          {dragging && (
            <div className="fc-img-live-badge num" aria-hidden="true">
              {dragging.pct}%
            </div>
          )}
        </div>
      )}

      {/* Barra flutuante compacta de controle de tamanho */}
      {selected && box && toolbarStyle && (
        <div
          ref={toolbarRef}
          className="fc-img-toolbar"
          style={toolbarStyle}
          role="toolbar"
          aria-label="Tamanho da imagem"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            className="fc-img-tb-btn"
            disabled={(displayPct ?? renderedPct) <= FC_IMG_MIN_WIDTH}
            onClick={() => stepSize(-10)}
            title="Diminuir imagem (-)"
            aria-label="Diminuir imagem"
          >
            <Minus size={12} />
          </button>
          <span className="fc-img-tb-val num" title="Largura atual da imagem">
            {displayPct !== null ? `${displayPct}%` : 'Auto'}
          </span>
          <button
            type="button"
            className="fc-img-tb-btn"
            disabled={(displayPct ?? renderedPct) >= FC_IMG_MAX_WIDTH}
            onClick={() => stepSize(10)}
            title="Aumentar imagem (+)"
            aria-label="Aumentar imagem"
          >
            <Plus size={12} />
          </button>

          <span className="fc-img-tb-sep" aria-hidden="true" />

          {PRESET_WIDTHS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`fc-img-tb-btn preset num${displayPct === preset ? ' on' : ''}`}
              onClick={() => applySize(preset)}
              title={`Definir largura para ${preset}%`}
            >
              {preset}%
            </button>
          ))}

          <span className="fc-img-tb-sep" aria-hidden="true" />

          <button
            type="button"
            className="fc-img-tb-btn"
            disabled={displayPct === null}
            onClick={() => applySize(null)}
            title="Restaurar tamanho original (0)"
            aria-label="Restaurar tamanho original"
          >
            <RotateCcw size={12} />
          </button>

          {onDeleteImage && (
            <>
              <span className="fc-img-tb-sep" aria-hidden="true" />
              <button
                type="button"
                className="fc-img-tb-btn danger"
                onClick={handleDelete}
                title="Remover imagem (Delete)"
                aria-label="Remover imagem"
              >
                <Trash2 size={12} />
              </button>
            </>
          )}
        </div>
      )}
    </>,
    document.body,
  );
}
