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

export interface WebSite {
  id: string;
  title: string;
  url: string;
}

export interface WebRecent {
  url: string;
  title: string;
  visitedAt: number;
}

export const DEFAULT_WEB_SITES: WebSite[] = [
  { id: 'site-tec', title: 'TEC Concursos', url: 'https://www.tecconcursos.com.br' },
  { id: 'site-pci', title: 'PCI Concursos', url: 'https://www.pciconcursos.com.br' },
  { id: 'site-planalto', title: 'Planalto', url: 'https://www.planalto.gov.br' },
  { id: 'site-youtube', title: 'YouTube', url: 'https://www.youtube.com' },
  { id: 'site-gemini', title: 'Gemini', url: 'https://gemini.google.com' },
  { id: 'site-claude', title: 'Claude', url: 'https://claude.ai' },
  { id: 'site-notebooklm', title: 'NotebookLM', url: 'https://notebooklm.google.com' },
];

const SENSITIVE_PATH_RE = /(?:^|\/)(?:login|log-in|signin|sign-in|signup|sign-up|logout|log-out|signout|sign-out|auth|oauth|oauth2|authorize|sso|saml|callback|token|reset-password|forgot-password|password|redefinir-senha|recuperar-senha|entrar|acesso|autenticacao|autenticar|sessao)(?:\/|$|\.)/i;
const SENSITIVE_PARAM_RE = /(?:token|access_token|id_token|refresh_token|auth|oauth|code|state|nonce|session|sessionid|sid|phpsessid|jsessionid|sig|signature|apikey|api_key|key|secret|password|passwd|pwd|jwt|saml|ticket|csrf|xsrf|magic|otp)/i;
const SENSITIVE_HOST_RE = /^(?:accounts|login|auth|sso|oauth|id)\./i;

/**
 * Valida se uma URL pode ser salva em "Últimos acessados".
 * Nunca salva páginas de login/autenticação nem endereços com tokens ou parâmetros sensíveis.
 */
export function isSafeHistoryUrl(raw: string): boolean {
  const s = String(raw || '').trim();
  if (!s) return false;
  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.username || parsed.password) return false;
  if (SENSITIVE_HOST_RE.test(parsed.hostname)) return false;
  if (SENSITIVE_PATH_RE.test(parsed.pathname)) return false;
  for (const [k, v] of parsed.searchParams.entries()) {
    if (SENSITIVE_PARAM_RE.test(k)) return false;
    // descarta parâmetros com cara de JWT ou token longo aleatório
    if (v.length >= 64 && /^[A-Za-z0-9._~+/=-]+$/.test(v)) return false;
  }
  if (parsed.hash) {
    const hashBody = parsed.hash.slice(1);
    if (SENSITIVE_PARAM_RE.test(hashBody) && hashBody.includes('=')) return false;
  }
  return true;
}

function sanitizeRecentUrl(raw: string): string | null {
  if (!isSafeHistoryUrl(raw)) return null;
  try {
    const u = new URL(raw.trim());
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

interface WebState {
  tabs: WebTab[];
  active: string | null;
  closedHistory: ClosedWebTab[];
  sites: WebSite[];
  recents: WebRecent[];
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
  addSite(site: { title: string; url: string }): void;
  updateSite(id: string, patch: { title?: string; url?: string }): void;
  removeSite(id: string): void;
  reorderSites(fromId: string, toId: string, after?: boolean): void;
  recordVisit(url: string, title?: string): void;
  clearRecents(): void;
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
const KEY_SITES = 'vertice-web-sites-v1';
const KEY_RECENTS = 'vertice-web-recents-v1';
const MAX_CLOSED = 20;
const MAX_RECENTS = 10;

function orderPinnedFirst(tabs: WebTab[]): WebTab[] {
  const pinned = tabs.filter((t) => t.pinned);
  const regular = tabs.filter((t) => !t.pinned);
  return [...pinned, ...regular];
}

const loadSites = (): WebSite[] => {
  try {
    const raw = localStorage.getItem(KEY_SITES);
    if (!raw) return DEFAULT_WEB_SITES.map((s) => ({ ...s }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_WEB_SITES.map((s) => ({ ...s }));
    return parsed
      .filter((s: any) => s && typeof s.id === 'string' && typeof s.title === 'string' && typeof s.url === 'string')
      .map((s: any) => ({ id: s.id, title: s.title.trim(), url: normalizeUrl(s.url) }));
  } catch {
    return DEFAULT_WEB_SITES.map((s) => ({ ...s }));
  }
};

const saveSites = (sites: WebSite[]) => {
  try {
    localStorage.setItem(KEY_SITES, JSON.stringify(sites));
  } catch {}
};

const loadRecents = (): WebRecent[] => {
  try {
    const raw = localStorage.getItem(KEY_RECENTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r: any) => r && typeof r.url === 'string' && typeof r.visitedAt === 'number' && isSafeHistoryUrl(r.url))
      .slice(0, MAX_RECENTS)
      .map((r: any) => ({
        url: r.url,
        title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : r.url,
        visitedAt: r.visitedAt,
      }));
  } catch {
    return [];
  }
};

const saveRecents = (recents: WebRecent[]) => {
  try {
    localStorage.setItem(KEY_RECENTS, JSON.stringify(recents.slice(0, MAX_RECENTS)));
  } catch {}
};

const saved = (): { tabs: WebTab[]; active: string | null; closedHistory: ClosedWebTab[]; sites: WebSite[]; recents: WebRecent[] } => {
  const sites = loadSites();
  const recents = loadRecents();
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
        sites,
        recents,
      };
    }
  } catch {}
  return { tabs: [], active: null, closedHistory: [], sites, recents };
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
    if (!internal) get().recordVisit(u, opts.title);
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
  addSite({ title, url }) {
    const cleanTitle = title.trim();
    const cleanUrl = normalizeUrl(url);
    if (!cleanTitle || cleanUrl === 'vertice:new' || cleanUrl === 'about:blank') return;
    const next = [...get().sites, { id: uid(), title: cleanTitle, url: cleanUrl }];
    set({ sites: next });
    saveSites(next);
  },
  updateSite(id, patch) {
    const next = get().sites.map((s) => {
      if (s.id !== id) return s;
      const title = patch.title !== undefined ? patch.title.trim() || s.title : s.title;
      const url = patch.url !== undefined ? normalizeUrl(patch.url) : s.url;
      return { ...s, title, url: url === 'vertice:new' || url === 'about:blank' ? s.url : url };
    });
    set({ sites: next });
    saveSites(next);
  },
  removeSite(id) {
    const next = get().sites.filter((s) => s.id !== id);
    set({ sites: next });
    saveSites(next);
  },
  reorderSites(fromId, toId, after = false) {
    if (fromId === toId) return;
    const list = [...get().sites];
    const from = list.findIndex((s) => s.id === fromId);
    const to = list.findIndex((s) => s.id === toId);
    if (from < 0 || to < 0) return;
    let insertAt = to + (after ? 1 : 0);
    if (from < insertAt) insertAt--;
    if (insertAt === from) return;
    const [item] = list.splice(from, 1);
    list.splice(insertAt, 0, item);
    set({ sites: list });
    saveSites(list);
  },
  recordVisit(url, title) {
    const cleanUrl = sanitizeRecentUrl(url);
    if (!cleanUrl) return;
    const cleanTitle = (title || '').trim();
    const current = get().recents;
    const existing = current.find((r) => r.url === cleanUrl);
    const nextTitle = cleanTitle || existing?.title || (() => {
      try { return new URL(cleanUrl).hostname.replace(/^www\./, ''); } catch { return cleanUrl; }
    })();
    const next: WebRecent[] = [
      { url: cleanUrl, title: nextTitle, visitedAt: Date.now() },
      ...current.filter((r) => r.url !== cleanUrl),
    ].slice(0, MAX_RECENTS);
    set({ recents: next });
    saveRecents(next);
  },
  clearRecents() {
    set({ recents: [] });
    try { localStorage.removeItem(KEY_RECENTS); } catch {}
  },
  reloadFromStorage() {
    set(saved());
  },
  reset() {
    try {
      localStorage.removeItem(KEY_SITES);
      localStorage.removeItem(KEY_RECENTS);
    } catch {}
    set({ tabs: [], active: null, closedHistory: [], sites: DEFAULT_WEB_SITES.map((s) => ({ ...s })), recents: [] });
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
