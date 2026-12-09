import { useEffect, useRef, useState } from 'react';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Mantém um elemento montado durante a animação de saída quando `open` vira `false`.
 */
export function usePresence(open: boolean, delayMs = 175): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }

    if (!mounted) return;

    const wait = prefersReducedMotion() ? 0 : delayMs;
    if (wait === 0) {
      setMounted(false);
      setClosing(false);
      return;
    }

    setClosing(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setMounted(false);
      setClosing(false);
    }, wait);
  }, [open, delayMs, mounted]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  return { mounted, closing };
}

/**
 * Mantém o último valor não nulo renderizado durante a animação de saída.
 * Ideal para widgets/popovers controlados por um objeto de estado (`T | null`).
 */
export function useDelayedUnmount<T>(value: T | null | undefined, delayMs = 175): { rendered: T | null; closing: boolean } {
  const [rendered, setRendered] = useState<T | null>(value ?? null);
  const [closing, setClosing] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (value != null) {
      setRendered(value);
      setClosing(false);
      return;
    }

    if (rendered == null) return;

    const wait = prefersReducedMotion() ? 0 : delayMs;
    if (wait === 0) {
      setRendered(null);
      setClosing(false);
      return;
    }

    setClosing(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setRendered(null);
      setClosing(false);
    }, wait);
  }, [value, delayMs, rendered]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  return { rendered, closing };
}
