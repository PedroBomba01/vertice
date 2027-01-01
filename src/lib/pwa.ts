import { useSyncExternalStore } from 'react';
import { bridge } from './bridge';
import { useStore } from './store';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export interface PwaState {
  supported: boolean;
  updateReady: boolean;
  offline: boolean;
  isInstalled: boolean;
  isInstallable: boolean;
  isIOS: boolean;
  updating: boolean;
}

const listeners = new Set<() => void>();
let initialized = false;
let registration: ServiceWorkerRegistration | null = null;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let reloadRequestedByUser = false;

function detectInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches
    || window.matchMedia?.('(display-mode: fullscreen)').matches
    || (window.navigator as { standalone?: boolean }).standalone === true
  );
}

function detectIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

let state: PwaState = {
  supported: false,
  updateReady: false,
  offline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  isInstalled: detectInstalled(),
  isInstallable: false,
  isIOS: detectIOS(),
  updating: false,
};

function emit(patch: Partial<PwaState>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

function canRegisterSw(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  // Nunca registra Service Worker no Electron.
  if (bridge.native || typeof (window as unknown as { vertice?: unknown }).vertice !== 'undefined') return false;
  if (!('serviceWorker' in navigator)) return false;
  const proto = window.location.protocol;
  if (proto !== 'https:' && proto !== 'http:') return false;
  if (import.meta.env.DEV) return false;
  return true;
}

function trackInstalling(worker: ServiceWorker | null) {
  if (!worker) return;
  worker.addEventListener('statechange', () => {
    if (worker.state === 'installed' && navigator.serviceWorker.controller) {
      emit({ updateReady: true });
    }
  });
}

export function initPwa(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  // No Electron, nunca ativa recursos PWA/SW.
  if (bridge.native || typeof (window as unknown as { vertice?: unknown }).vertice !== 'undefined') {
    return;
  }

  window.addEventListener('online', () => emit({ offline: false }));
  window.addEventListener('offline', () => emit({ offline: true }));

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    emit({ isInstallable: true });
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    emit({ isInstalled: true, isInstallable: false });
  });

  const displayMq = window.matchMedia?.('(display-mode: standalone)');
  displayMq?.addEventListener?.('change', (ev) => {
    if (ev.matches) emit({ isInstalled: true, isInstallable: false });
  });

  if (!canRegisterSw()) return;
  emit({ supported: true });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Nunca recarrega no meio de uma revisão de flashcards nem sem clique do usuário.
    if (!reloadRequestedByUser) return;
    if (useStore.getState().flashcardReviewActive) return;
    window.location.reload();
  });

  const register = () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        registration = reg;
        if (reg.waiting && navigator.serviceWorker.controller) {
          emit({ updateReady: true });
        }
        reg.addEventListener('updatefound', () => {
          trackInstalling(reg.installing);
        });
        // Checagem periódica suave de nova versão
        window.setInterval(() => {
          reg.update().catch(() => {});
        }, 30 * 60 * 1000);
      })
      .catch(() => {});
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

export async function applyPwaUpdate(): Promise<boolean> {
  // Nunca recarrega no meio de uma revisão de flashcards
  if (useStore.getState().flashcardReviewActive) {
    useStore.getState().notify('Termine ou saia da revisão para atualizar o app.');
    return false;
  }
  const waiting = registration?.waiting;
  if (!waiting) {
    emit({ updateReady: false, updating: false });
    return false;
  }
  reloadRequestedByUser = true;
  emit({ updating: true });
  waiting.postMessage({ type: 'SKIP_WAITING' });
  return true;
}

export async function promptPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  try {
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    deferredPrompt = null;
    emit({ isInstallable: false, isInstalled: choice.outcome === 'accepted' ? true : state.isInstalled });
    return choice.outcome;
  } catch {
    return 'unavailable';
  }
}

export function checkForPwaUpdate(): void {
  registration?.update().catch(() => {});
}

export function usePwa(): PwaState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => state,
    () => state,
  );
}
