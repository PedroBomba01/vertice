import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check as CheckIcon, ChevronDown, Search, X } from 'lucide-react';
import type { Ink, Shortcut } from '../lib/types';
import { inkHex } from '../lib/util';
import {
  filterSelectOptions,
  findEdgeEnabledIndex,
  findNextEnabledIndex,
  type SelectOptionItem,
} from '../lib/selectUtils';
import { isTopModalOverlay } from '../lib/uiGuards';

export const inkVar = (ink?: Ink) => ({ '--ink': inkHex(ink) } as CSSProperties);

/** Texto com marca-texto: a tinta cobre `progress` (0–1) da largura. */
export function Mark({ children, ink, progress = 1, soft = false, title }: { children: string; ink?: Ink; progress?: number; soft?: boolean; title?: string }) {
  const p = Math.max(0, Math.min(1, progress));
  return (
    <span className={`mark${soft ? ' soft' : ''}`} style={inkVar(ink)} title={title ?? children}>
      <span className="base">{children}</span>
      <span className="ink" style={{ width: p === 0 ? 0 : `calc(${p * 100}% + ${p >= 1 ? 10 : 5}px)` }} aria-hidden>
        <span>{children}</span>
      </span>
    </span>
  );
}

export function Check({ on, onChange, ink, round, label }: { on: boolean; onChange: (v: boolean) => void; ink?: Ink; round?: boolean; label: string }) {
  return (
    <button
      role="checkbox" aria-checked={on} aria-label={label}
      className={`check${on ? ' on' : ''}${round ? ' round' : ''}`}
      style={ink ? inkVar(ink) : undefined}
      onClick={(e) => { e.stopPropagation(); onChange(!on); }}
    >
      <CheckIcon />
    </button>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button role="switch" aria-checked={on} aria-label={label} className="toggle" onClick={() => onChange(!on)} />;
}

export function Range({ value, onChange, label, min = 0, max = 1, step = 0.01 }: { value: number; onChange: (v: number) => void; label: string; min?: number; max?: number; step?: number }) {
  const pctv = ((value - min) / (max - min)) * 100;
  return (
    <input
      type="range" aria-label={label} min={min} max={max} step={step} value={value}
      style={{ '--v': `${pctv}%` } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

const ModalCloseContext = createContext<(() => void) | null>(null);
export function useModalClose() {
  return useContext(ModalCloseContext);
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  xl,
  closing: externalClosing,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode | ((close: () => void) => ReactNode);
  footer?: ReactNode | ((close: () => void) => ReactNode);
  wide?: boolean;
  xl?: boolean;
  closing?: boolean;
}) {
  const [internalClosing, setInternalClosing] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);
  const closingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const requestClose = useCallback(() => {
    if (closingRef.current || externalClosing) return;
    closingRef.current = true;
    setInternalClosing(true);
    closingTimerRef.current = setTimeout(() => {
      onCloseRef.current();
    }, 155);
  }, [externalClosing]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (!isTopModalOverlay(overlayRef.current)) return;
      e.preventDefault();
      e.stopPropagation();
      requestClose();
    };
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('keydown', k);
      if (closingTimerRef.current) clearTimeout(closingTimerRef.current);
    };
  }, [requestClose]);

  const isClosing = Boolean(internalClosing || externalClosing);
  const bodyContent = typeof children === 'function' ? children(requestClose) : children;
  const footerContent = typeof footer === 'function' ? footer(requestClose) : footer;

  return createPortal(
    <ModalCloseContext.Provider value={requestClose}>
      <div
        ref={overlayRef}
        className={`overlay${isClosing ? ' closing' : ''}`}
        onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}
      >
        <div className={`modal${wide ? ' wide' : ''}${xl ? ' xl' : ''}${isClosing ? ' closing' : ''}`} role="dialog" aria-modal aria-label={title}>
          <header>
            <h3>{title}</h3>
            <button className="icon-btn" onClick={requestClose} aria-label="Fechar"><X /></button>
          </header>
          <div className="body">{bodyContent}</div>
          {footerContent && <footer>{footerContent}</footer>}
        </div>
      </div>
    </ModalCloseContext.Provider>,
    document.body,
  );
}

/**
 * Container expansível com animação fluida de altura + opacidade tanto ao abrir quanto ao fechar.
 */
export function Collapse({
  open,
  children,
  className = '',
  durationMs = 220,
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
  durationMs?: number;
}) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastChildrenRef = useRef<ReactNode>(children);

  if (open) {
    lastChildrenRef.current = children;
  }

  useEffect(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }

    if (open) {
      setMounted(true);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          setShown(true);
        });
      });
    } else if (mounted) {
      setShown(false);
      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setMounted(false);
      }, reduced ? 0 : durationMs);
    }
  }, [open, durationMs, mounted]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  if (!mounted) return null;

  return (
    <div className={`collapse-box${shown ? ' open' : ''}${className ? ' ' + className : ''}`} aria-hidden={!shown}>
      <div className="collapse-inner">
        {open ? children : lastChildrenRef.current}
      </div>
    </div>
  );
}

let menuSeq = 0;
export type MenuTone = 'fire' | 'amber' | 'water' | 'go';
export type MenuItem =
  | {
      label: string;
      icon?: ReactNode;
      onClick: () => void;
      danger?: boolean;
      tone?: MenuTone;
      shortcut?: string;
      disabled?: boolean;
    }
  | 'sep';
export function useMenu() {
  const [menu, setMenu] = useState<{ id: number; x: number; y: number; items: MenuItem[]; closing?: boolean } | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
  }, []);

  const open = (e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: MenuItem[]) => {
    e.preventDefault?.(); e.stopPropagation?.();
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setMenu({ id: ++menuSeq, x: e.clientX, y: e.clientY, items, closing: false });
  };

  const close = () => {
    setMenu((cur) => {
      if (!cur || cur.closing) return cur;
      const closingId = cur.id;
      closeTimerRef.current = setTimeout(() => {
        setMenu((latest) => (latest && latest.id === closingId ? null : latest));
      }, 135);
      return { ...cur, closing: true };
    });
  };

  const node = menu ? <Menu key={menu.id} x={menu.x} y={menu.y} items={menu.items} closing={menu.closing} onClose={close} /> : null;
  return { open, close, node };
}
function Menu({ x, y, items, closing, onClose }: { x: number; y: number; items: MenuItem[]; closing?: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({ left: 0, top: 0, ready: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, innerHeight - r.height - 8)),
      ready: true,
    });
  }, [x, y, items.length]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onCloseRef.current(); };
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current();
    };
    const blur = () => onCloseRef.current();
    const t = setTimeout(() => window.addEventListener('mousedown', close));
    window.addEventListener('keydown', k, true);
    window.addEventListener('blur', blur);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', k, true);
      window.removeEventListener('blur', blur);
    };
  }, []);
  return createPortal(
    <>
      {!closing && (
        <div
          className="menu-backdrop"
          aria-hidden="true"
          onMouseDown={(e) => {
            e.preventDefault();
            onClose();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onClose();
          }}
        />
      )}
      <div
        className={`menu${pos.ready ? ' ready' : ''}${closing ? ' closing' : ''}`}
        ref={ref}
        style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}
        role="menu"
      >
        {items.map((it, i) =>
          it === 'sep' ? <hr key={i} /> : (
            <button
              key={i}
              type="button"
              role="menuitem"
              title={it.label}
              disabled={it.disabled}
              className={`${it.danger ? 'danger' : ''}${it.tone ? ` tone-${it.tone}` : ''}`.trim()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (it.disabled) return;
                onClose();
                it.onClick();
              }}
            >
              {it.icon && <span className="menu-ico" aria-hidden="true">{it.icon}</span>}
              <span className="menu-lbl">{it.label}</span>
              {it.shortcut && <span className="menu-kbd">{it.shortcut}</span>}
            </button>
          ),
        )}
      </div>
    </>,
    document.body,
  );
}

export function AppIcon({ s, size }: { s: Pick<Shortcut, 'name' | 'icon' | 'kind'>; size?: 'sm' | 'lg' }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [s.icon]);
  const full = !!s.icon && s.icon.startsWith('data:image/') && s.kind !== 'app' && !s.icon.includes('svg');
  return (
    <span className={`app-icon${size ? ' ' + size : ''}${full && s.kind === 'file' ? ' full' : ''}`}>
      {s.icon && !broken
        ? <img src={s.icon} alt="" draggable={false} onError={() => setBroken(true)} />
        : <span className="letter">{(s.name || '?').trim().charAt(0).toUpperCase()}</span>}
    </span>
  );
}

export function Logo({ size = 20 }: { size?: number }) {
  // Vértice: dois traços que se encontram num ponto, com a marca-texto embaixo
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="2" y="14.5" width="20" height="6.5" rx="1.6" fill="#FF6A1F" transform="skewX(-8)" style={{ transformOrigin: '12px 18px' }} />
      <path d="M4 3.5 12 19 20 3.5" stroke="var(--white)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Empty({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="glyph">{icon}</div>
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  );
}

export type SelectOption = SelectOptionItem;

export interface SelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  title?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  align?: 'left' | 'right';
  emptyText?: string;
}

export function Select({
  id,
  value,
  onChange,
  options,
  placeholder = 'Selecionar…',
  disabled = false,
  className = '',
  ariaLabel,
  title,
  searchable,
  searchPlaceholder = 'Buscar…',
  align = 'left',
  emptyText = 'Nenhuma opção encontrada',
}: SelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const menuOpenRef = useRef(false);
  const closingRef = useRef(false);
  menuOpenRef.current = menuOpen;
  closingRef.current = closing;
  const [search, setSearch] = useState('');
  const [hiIndex, setHiIndex] = useState(0);
  const [pos, setPos] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    minWidth: number;
    maxWidth: number;
    maxHeight: number;
    up: boolean;
    ready: boolean;
  }>({
    left: 0,
    top: 0,
    minWidth: 180,
    maxWidth: 360,
    maxHeight: 320,
    up: false,
    ready: false,
  });

  const selected = useMemo(
    () => options.find((o) => o.value === value),
    [options, value],
  );

  const showSearch = searchable ?? options.length > 9;

  const visibleOptions = useMemo(
    () => filterSelectOptions(options, search),
    [options, search],
  );

  const closeMenu = useCallback((restoreFocus = false) => {
    if (!menuOpenRef.current || closingRef.current) return;
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      menuOpenRef.current = false;
      closingRef.current = false;
      setMenuOpen(false);
      setClosing(false);
    } else {
      closingRef.current = true;
      setClosing(true);
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        menuOpenRef.current = false;
        closingRef.current = false;
        setMenuOpen(false);
        setClosing(false);
      }, 120);
    }
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  const openMenu = useCallback(() => {
    if (disabled) return;
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    closingRef.current = false;
    menuOpenRef.current = true;
    setClosing(false);
    setSearch('');
    const selIdx = options.findIndex((o) => o.value === value && !o.disabled);
    const firstEnabled = selIdx >= 0 ? selIdx : options.findIndex((o) => !o.disabled);
    setHiIndex(Math.max(0, firstEnabled));
    setMenuOpen(true);
  }, [disabled, options, value]);

  useEffect(() => () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
  }, []);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const r = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const maxWidth = Math.min(400, Math.max(180, vw - 16));
    const hasLongLabels = options.some((o) => o.label.length > 16);
    const minWidth = Math.min(
      maxWidth,
      Math.max(Math.round(r.width), hasLongLabels ? 220 : 152),
    );
    const measuredW = menuRef.current ? Math.min(maxWidth, Math.max(minWidth, menuRef.current.offsetWidth)) : minWidth;

    const spaceBelow = vh - r.bottom - 10;
    const spaceAbove = r.top - 10;
    const estimatedRowsHeight = Math.min(340, (showSearch ? 42 : 0) + visibleOptions.length * 34 + 14);
    const openUp = spaceBelow < Math.min(220, estimatedRowsHeight) && spaceAbove > spaceBelow;

    const availH = openUp ? spaceAbove - 6 : spaceBelow - 6;
    const maxHeight = Math.max(120, Math.min(340, availH));
    const leftRaw = align === 'right' ? r.right - measuredW : r.left;
    const left = Math.max(8, Math.min(leftRaw, vw - measuredW - 8));

    setPos({
      left,
      top: openUp ? undefined : Math.max(8, r.bottom + 6),
      bottom: openUp ? Math.max(8, vh - r.top + 6) : undefined,
      minWidth,
      maxWidth,
      maxHeight,
      up: openUp,
      ready: true,
    });
  }, [align, options, showSearch, visibleOptions.length]);

  useLayoutEffect(() => {
    if (!menuOpen) {
      setPos((p) => (p.ready ? { ...p, ready: false } : p));
      return;
    }
    updatePosition();
    if (showSearch) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [menuOpen, showSearch, updatePosition]);

  useEffect(() => {
    if (!menuOpen) return;
    if (visibleOptions.length === 0) {
      setHiIndex(-1);
      return;
    }
    setHiIndex((cur) => {
      if (cur >= 0 && cur < visibleOptions.length && !visibleOptions[cur].disabled) return cur;
      const selIdx = visibleOptions.findIndex((o) => o.value === value && !o.disabled);
      if (selIdx >= 0) return selIdx;
      const first = visibleOptions.findIndex((o) => !o.disabled);
      return first >= 0 ? first : -1;
    });
  }, [menuOpen, visibleOptions, value]);

  const scrollOptionIntoView = useCallback((idx: number) => {
    requestAnimationFrame(() => {
      const btn = listRef.current?.querySelector<HTMLElement>(`[data-opt-idx="${idx}"]`);
      btn?.scrollIntoView({ block: 'nearest' });
    });
  }, []);

  const moveHighlight = useCallback(
    (delta: 1 | -1) => {
      const next = findNextEnabledIndex(visibleOptions, hiIndex, delta);
      if (next < 0) return;
      setHiIndex(next);
      scrollOptionIntoView(next);
    },
    [hiIndex, visibleOptions, scrollOptionIntoView],
  );

  const commitOption = useCallback(
    (opt: SelectOption | undefined) => {
      if (!opt || opt.disabled) return;
      onChange(opt.value);
      closeMenu(true);
    },
    [onChange, closeMenu],
  );

  useEffect(() => {
    if (!menuOpen) return;
    let rafId = 0;

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (closing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        return;
      }
      if (e.key === 'Tab') {
        closeMenu(false);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        moveHighlight(1);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        moveHighlight(-1);
        return;
      }
      const inSearch = document.activeElement === searchRef.current;
      if (e.key === 'Home' && !inSearch) {
        e.preventDefault();
        e.stopPropagation();
        const first = findEdgeEnabledIndex(visibleOptions, 'first');
        if (first >= 0) {
          setHiIndex(first);
          scrollOptionIntoView(first);
        }
        return;
      }
      if (e.key === 'End' && !inSearch) {
        e.preventDefault();
        e.stopPropagation();
        const last = findEdgeEnabledIndex(visibleOptions, 'last');
        if (last >= 0) {
          setHiIndex(last);
          scrollOptionIntoView(last);
        }
        return;
      }
      if (e.key === 'Enter' || (e.key === ' ' && !inSearch)) {
        e.preventDefault();
        e.stopPropagation();
        const chosen = visibleOptions[hiIndex] ?? visibleOptions.find((o) => !o.disabled);
        commitOption(chosen);
      }
    };

    const onScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        updatePosition();
      });
    };

    const onBlur = () => closeMenu(false);

    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('blur', onBlur);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('blur', onBlur);
    };
  }, [menuOpen, closing, closeMenu, moveHighlight, scrollOptionIntoView, visibleOptions, hiIndex, commitOption, updatePosition]);

  const isVisualOpen = menuOpen && !closing;
  const searchBoxHeight = showSearch ? 39 : 0;
  const listMaxHeight = Math.max(88, pos.maxHeight - searchBoxHeight - 10);

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        className={`field ui-select-trigger${isVisualOpen ? ' open' : ''}${className ? ` ${className}` : ''}`}
        aria-haspopup="listbox"
        aria-expanded={isVisualOpen}
        aria-label={ariaLabel}
        title={title ?? selected?.label ?? placeholder}
        onClick={() => {
          if (isVisualOpen) closeMenu(false);
          else openMenu();
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (!menuOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === ' ' || e.key === 'Enter')) {
            e.preventDefault();
            e.stopPropagation();
            openMenu();
          }
        }}
      >
        <span className="ui-select-lead">
          {selected?.dotColor && (
            <span
              className="ui-select-dot"
              style={{ background: selected.dotColor }}
              aria-hidden="true"
            />
          )}
          <span className={`ui-select-val${!selected ? ' placeholder' : ''}`}>
            {selected?.label ?? placeholder}
          </span>
        </span>
        <ChevronDown size={14} className="ui-select-chev" aria-hidden="true" />
      </button>

      {menuOpen && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className={`ui-select-menu${pos.ready ? ' ready' : ''}${pos.up ? ' up' : ''}${closing ? ' closing' : ''}`}
          style={{
            left: pos.left,
            top: pos.top,
            bottom: pos.bottom,
            minWidth: pos.minWidth,
            maxWidth: pos.maxWidth,
            visibility: pos.ready ? 'visible' : 'hidden',
          }}
          role="listbox"
          aria-label={ariaLabel ?? placeholder}
        >
          {showSearch && (
            <div className="ui-select-search">
              <Search size={13} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
              />
              {search && (
                <button
                  type="button"
                  className="ui-select-search-clear"
                  onClick={() => {
                    setSearch('');
                    searchRef.current?.focus();
                  }}
                  aria-label="Limpar busca"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}

          <div
            ref={listRef}
            className="ui-select-list"
            style={{ maxHeight: listMaxHeight }}
          >
            {visibleOptions.length === 0 ? (
              <div className="ui-select-empty">{emptyText}</div>
            ) : (
              visibleOptions.map((opt, idx) => {
                const prevGroup = idx > 0 ? visibleOptions[idx - 1].group : undefined;
                const showGroup = Boolean(opt.group && opt.group !== prevGroup);
                const isSelected = opt.value === value;
                const isHi = idx === hiIndex;
                const depthPad = opt.depth && opt.depth > 0 ? 10 + Math.min(opt.depth, 4) * 14 : undefined;
                return (
                  <div key={`${opt.group ?? ''}\0${opt.value}\0${idx}`}>
                    {showGroup && <div className="ui-select-group">{opt.group}</div>}
                    <button
                      type="button"
                      role="option"
                      data-opt-idx={idx}
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      className={`ui-select-opt${isSelected ? ' on' : ''}${isHi ? ' hi' : ''}`}
                      style={depthPad ? { paddingLeft: depthPad } : undefined}
                      onMouseEnter={() => setHiIndex(idx)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => commitOption(opt)}
                    >
                      {opt.dotColor && (
                        <span
                          className="ui-select-dot"
                          style={{ background: opt.dotColor }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="ui-select-opt-lbl">{opt.label}</span>
                      {opt.hint && <span className="ui-select-opt-hint">{opt.hint}</span>}
                      {isSelected && <CheckIcon size={14} className="ui-select-check" aria-hidden="true" />}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

