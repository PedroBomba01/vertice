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
  closing?: boolean;
}

interface WebState {
  tabs: WebTab[];
  active: string | null;
  open(url: string, opts?: { title?: string; favicon?: string; background?: boolean }): string;
  close(id: string): void;
  activate(id: string): void;
  patch(id: string, p: Partial<WebTab>): void;
  move(fromId: string, toId: string, after?: boolean): void;
}

export const normalizeUrl = (u: string) => {
  u = u.trim();
  if (!u) return 'about:blank';
  if (u === 'vertice:new' || u === 'about:blank') return u;
  if (/^https?:\/\//i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) {
    if (/^localhost:\d+/i.test(u)) return 'http://' + u;
    return 'https://www.google.com/search?q=' + encodeURIComponent(u);
  }
  if (/^localhost(\/|$)/i.test(u)) return 'http://' + u;
  if (/^[^\s]+\.[^\s]{2,}/.test(u)) return 'https://' + u;
  return 'https://www.google.com/search?q=' + encodeURIComponent(u);
};

const KEY = 'vertice-tabs';
const saved = (): { tabs: WebTab[]; active: string | null } => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && Array.isArray(s.tabs)) {
      const tabs = s.tabs.map((t: WebTab) => {
        const safeUrl = normalizeUrl(t.current || t.url || 'vertice:new');
        return { ...t, url: safeUrl, current: safeUrl, loading: false, canBack: false, canForward: false };
      });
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
    const internal = u === 'vertice:new' || u === 'about:blank';
    const tab: WebTab = { id, url: u, current: u, title: opts.title || '', favicon: opts.favicon, loading: !internal, canBack: false, canForward: false };
    set((s) => ({ tabs: [...s.tabs, tab], active: opts.background ? s.active ?? id : id }));
    return id;
  },
  close(id) {
    const { tabs, active } = get();
    const target = tabs.find((t) => t.id === id);
    if (!target || target.closing) return;
    const remaining = tabs.filter((t) => t.id !== id && !t.closing);
    let nextActive = active;
    if (active === id) {
      const idx = tabs.filter((t) => !t.closing).findIndex((t) => t.id === id);
      nextActive = (remaining[idx] || remaining[idx - 1])?.id ?? null;
    }
    set({
      tabs: tabs.map((t) => (t.id === id ? { ...t, closing: true } : t)),
      active: nextActive,
    });
    setTimeout(() => {
      set((s) => ({ tabs: s.tabs.filter((t) => t.id !== id) }));
    }, 200);
  },
  activate(id) { set({ active: id }); },
  patch(id, p) { set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...p } : t)) })); },
  move(fromId, toId, after = false) {
    if (fromId === toId) return;
    set((s) => {
      const list = [...s.tabs];
      const from = list.findIndex((t) => t.id === fromId && !t.closing);
      const to = list.findIndex((t) => t.id === toId && !t.closing);
      if (from < 0 || to < 0) return s;
      let insertAt = to + (after ? 1 : 0);
      if (from < insertAt) insertAt--;
      if (insertAt === from) return s;
      const [item] = list.splice(from, 1);
      list.splice(insertAt, 0, item);
      return { tabs: list };
    });
  },
}));

// Guarda as abas abertas para reabrir na próxima vez
let t: any;
useWeb.subscribe((s) => {
  clearTimeout(t);
  t = setTimeout(() => {
    try {
      const liveTabs = s.tabs.filter((x) => !x.closing);
      localStorage.setItem(KEY, JSON.stringify({
        tabs: liveTabs.map(({ id, url, current, title, favicon }) => ({ id, url, current, title, favicon })),
        active: liveTabs.some((x) => x.id === s.active) ? s.active : liveTabs[0]?.id ?? null,
      }));
    } catch {}
  }, 400);
});
