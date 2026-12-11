import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check as CheckIcon, X } from 'lucide-react';
import type { Ink, Shortcut } from '../lib/types';
import { inkHex } from '../lib/util';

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
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose(); };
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
      <div className={`overlay${isClosing ? ' closing' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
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
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current();
    const blur = () => onCloseRef.current();
    const t = setTimeout(() => window.addEventListener('mousedown', close));
    window.addEventListener('keydown', k);
    window.addEventListener('blur', blur);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', k);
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
