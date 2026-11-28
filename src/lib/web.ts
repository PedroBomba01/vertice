import { create } from 'zustand';
import { uid } from './util';

export interface WebTab {
  id: string;
  url: string; // endereço inicial (o webview navega a partir dele)
  current: string; // endereço atual
  title: string;
  favicon?: string;
  loading: boolean;
  canBack: boolean;
  canForward: boolean;
}

interface WebState {
  tabs: WebTab[];
  active: string | null;
  open(url: string, opts?: { title?: string; favicon?: string; background?: boolean }): string;
  close(id: string): void;
  activate(id: string): void;
  patch(id: string, p: Partial<WebTab>): void;
}

export const normalizeUrl = (u: string) => {
  u = u.trim();
  if (!u) return 'about:blank';
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return u;
  if (/^[^\s]+\.[^\s]{2,}/.test(u)) return 'https://' + u;
  return 'https://www.google.com/search?q=' + encodeURIComponent(u);
};

const KEY = 'vertice-tabs';
const saved = (): { tabs: WebTab[]; active: string | null } => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && Array.isArray(s.tabs)) {
      const tabs = s.tabs.map((t: WebTab) => ({ ...t, url: t.current || t.url, loading: false, canBack: false, canForward: false }));
      return { tabs, active: tabs.some((t: WebTab) => t.id === s.active) ? s.active : tabs[0]?.id ?? null };
    }
  } catch {}
  return { tabs: [], active: null };
};

export const useWeb = create<WebState>((set, get) => ({
  ...saved(),
  open(url, opts = {}) {
    const id = uid();
    const u = normalizeUrl(url);
    const tab: WebTab = { id, url: u, current: u, title: opts.title || '', favicon: opts.favicon, loading: true, canBack: false, canForward: false };
    set((s) => ({ tabs: [...s.tabs, tab], active: opts.background ? s.active ?? id : id }));
    return id;
  },
  close(id) {
    const { tabs, active } = get();
    const i = tabs.findIndex((t) => t.id === id);
    const next = tabs.filter((t) => t.id !== id);
    set({ tabs: next, active: active === id ? (next[i] || next[i - 1])?.id ?? null : active });
  },
  activate(id) { set({ active: id }); },
  patch(id, p) { set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...p } : t)) })); },
}));

// Guarda as abas abertas para reabrir na próxima vez
let t: any;
useWeb.subscribe((s) => {
  clearTimeout(t);
  t = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ tabs: s.tabs.map(({ id, url, current, title, favicon }) => ({ id, url, current, title, favicon })), active: s.active })); } catch {}
  }, 400);
});
