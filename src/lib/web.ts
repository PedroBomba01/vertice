import { create } from 'zustand';
import { uid } from './util';

export interface WebTab {
  id: string;
  url: string; // endereço inicial (o webview navega a partir dele)
  current: string; // endereço atual
  title: string;
  favicon?: string;
  pinned?: boolean;
  loading: boolean;
  canBack: boolean;
  canForward: boolean;
  closing?: boolean;
}

export interface ClosedWebTab {
  url: string;
  title: string;
  favicon?: string;
  pinned?: boolean;
}

interface WebState {
  tabs: WebTab[];
  active: string | null;
  closedHistory: ClosedWebTab[];
  open(url: string, opts?: { title?: string; favicon?: string; background?: boolean; pinned?: boolean }): string;
  close(id: string, force?: boolean): void;
  closeOthers(id: string): void;
  reopenClosed(): string | null;
  duplicate(id: string): string | null;
  togglePin(id: string): void;
  cycleTab(dir: 1 | -1): void;
  activate(id: string): void;
  patch(id: string, p: Partial<WebTab>): void;
  move(fromId: string, toId: string, after?: boolean): void;
  reloadFromStorage(): void;
  reset(): void;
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
const MAX_CLOSED = 20;

function orderPinnedFirst(tabs: WebTab[]): WebTab[] {
  const pinned = tabs.filter((t) => t.pinned);
  const regular = tabs.filter((t) => !t.pinned);
  return [...pinned, ...regular];
}

const saved = (): { tabs: WebTab[]; active: string | null; closedHistory: ClosedWebTab[] } => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && Array.isArray(s.tabs)) {
      const tabs = orderPinnedFirst(
        s.tabs.map((t: WebTab) => {
          const safeUrl = normalizeUrl(t.current || t.url || 'vertice:new');
          return {
            ...t,
            url: safeUrl,
            current: safeUrl,
            pinned: Boolean(t.pinned),
            loading: false,
            canBack: false,
            canForward: false,
          };
        }),
      );
      const closedHistory: ClosedWebTab[] = Array.isArray(s.closedHistory)
        ? s.closedHistory
            .filter((x: any) => x && typeof x.url === 'string' && x.url !== 'vertice:new' && x.url !== 'about:blank')
            .slice(-MAX_CLOSED)
        : [];
      return {
        tabs,
        active: tabs.some((t: WebTab) => t.id === s.active) ? s.active : tabs[0]?.id ?? null,
        closedHistory,
      };
    }
  } catch {}
  return { tabs: [], active: null, closedHistory: [] };
};

export const useWeb = create<WebState>((set, get) => ({
  ...saved(),
  open(url, opts = {}) {
    const id = uid();
    const u = normalizeUrl(url);
    const internal = u === 'vertice:new' || u === 'about:blank';
    const tab: WebTab = {
      id,
      url: u,
      current: u,
      title: opts.title || '',
      favicon: opts.favicon,
      pinned: Boolean(opts.pinned),
      loading: !internal,
      canBack: false,
      canForward: false,
    };
    set((s) => ({
      tabs: orderPinnedFirst([...s.tabs, tab]),
      active: opts.background ? s.active ?? id : id,
    }));
    return id;
  },
  close(id, force = false) {
    const { tabs, active, closedHistory } = get();
    const target = tabs.find((t) => t.id === id);
    if (!target || target.closing) return;
    if (target.pinned && !force) return;
    const remaining = tabs.filter((t) => t.id !== id && !t.closing);
    let nextActive = active;
    if (active === id) {
      const idx = tabs.filter((t) => !t.closing).findIndex((t) => t.id === id);
      nextActive = (remaining[idx] || remaining[idx - 1])?.id ?? null;
    }
    const saveClosed =
      target.current && target.current !== 'vertice:new' && target.current !== 'about:blank'
        ? [...closedHistory, { url: target.current, title: target.title, favicon: target.favicon, pinned: target.pinned }].slice(-MAX_CLOSED)
        : closedHistory;
    set({
      tabs: tabs.map((t) => (t.id === id ? { ...t, closing: true } : t)),
      active: nextActive,
      closedHistory: saveClosed,
    });
    setTimeout(() => {
      set((s) => ({ tabs: s.tabs.filter((t) => !(t.id === id && t.closing)) }));
    }, 240);
  },
  closeOthers(id) {
    const { tabs, closedHistory } = get();
    const toClose = tabs.filter((t) => t.id !== id && !t.pinned && !t.closing);
    if (!toClose.length) return;
    const added: ClosedWebTab[] = toClose
      .filter((t) => t.current && t.current !== 'vertice:new' && t.current !== 'about:blank')
      .map((t) => ({ url: t.current, title: t.title, favicon: t.favicon }));
    const closeIds = new Set(toClose.map((t) => t.id));
    set({
      tabs: tabs.map((t) => (closeIds.has(t.id) ? { ...t, closing: true } : t)),
      active: id,
      closedHistory: [...closedHistory, ...added].slice(-MAX_CLOSED),
    });
    setTimeout(() => {
      set((s) => ({ tabs: s.tabs.filter((t) => !(closeIds.has(t.id) && t.closing)) }));
    }, 240);
  },
  reopenClosed() {
    const { closedHistory } = get();
    if (!closedHistory.length) return null;
    const last = closedHistory[closedHistory.length - 1];
    set({ closedHistory: closedHistory.slice(0, -1) });
    return get().open(last.url, { title: last.title, favicon: last.favicon, pinned: last.pinned });
  },
  duplicate(id) {
    const target = get().tabs.find((t) => t.id === id && !t.closing);
    if (!target) return null;
    return get().open(target.current, { title: target.title, favicon: target.favicon });
  },
  togglePin(id) {
    set((s) => ({
      tabs: orderPinnedFirst(s.tabs.map((t) => (t.id === id ? { ...t, pinned: !t.pinned } : t))),
    }));
  },
  cycleTab(dir) {
    const live = get().tabs.filter((t) => !t.closing);
    if (live.length < 2) return;
    const idx = live.findIndex((t) => t.id === get().active);
    const nextIdx = idx < 0 ? 0 : (idx + dir + live.length) % live.length;
    set({ active: live[nextIdx].id });
  },
  activate(id) {
    if (id === null) { set({ active: null }); return; }
    const target = get().tabs.find((t) => t.id === id);
    if (!target || target.closing) return;
    set({ active: id });
  },
  patch(id, p) { set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...p } : t)) })); },
  move(fromId, toId, after = false) {
    if (fromId === toId) return;
    set((s) => {
      const list = [...s.tabs];
      const from = list.findIndex((t) => t.id === fromId && !t.closing);
      const to = list.findIndex((t) => t.id === toId && !t.closing);
      if (from < 0 || to < 0) return s;
      // Mantém abas fixadas agrupadas no início
      if (Boolean(list[from].pinned) !== Boolean(list[to].pinned)) return s;
      let insertAt = to + (after ? 1 : 0);
      if (from < insertAt) insertAt--;
      if (insertAt === from) return s;
      const [item] = list.splice(from, 1);
      list.splice(insertAt, 0, item);
      return { tabs: list };
    });
  },
  reloadFromStorage() {
    set(saved());
  },
  reset() {
    set({ tabs: [], active: null, closedHistory: [] });
  },
}));

// Guarda as abas abertas e histórico de fechadas para reabrir na próxima vez
let t: any;
useWeb.subscribe((s) => {
  clearTimeout(t);
  t = setTimeout(() => {
    try {
      const liveTabs = s.tabs.filter((x) => !x.closing);
      localStorage.setItem(KEY, JSON.stringify({
        tabs: liveTabs.map(({ id, url, current, title, favicon, pinned }) => ({
          id, url, current, title, favicon, ...(pinned ? { pinned: true } : {}),
        })),
        active: liveTabs.some((x) => x.id === s.active) ? s.active : liveTabs[0]?.id ?? null,
        closedHistory: s.closedHistory.slice(-MAX_CLOSED),
      }));
    } catch {}
  }, 400);
});
