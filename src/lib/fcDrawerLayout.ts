import { useSyncExternalStore } from 'react';

// Coordena o layout lateral das gavetas (editor/criador de flashcard e busca em cards)
// lado a lado, além do recolhimento da barra lateral esquerda, sem sobreposição nem flicker.

export type FcDrawerId = 'editor' | 'search';

interface DrawerRequest {
  width: number;
  dragging: boolean;
}

export interface FcDrawerLayoutSnapshot {
  editorActive: boolean;
  searchActive: boolean;
  dual: boolean;
  editorWidth: number;
  searchWidth: number;
  searchRight: number;
  totalOffset: number;
  dragging: boolean;
  sidebarCollapsed: boolean;
}

const SIDEBAR_OPEN_W = 232;
const EDITOR_MIN_SINGLE = 360;
const EDITOR_MAX_SINGLE = 820;
const SEARCH_MIN_SINGLE = 340;
const SEARCH_MAX_SINGLE = 920;
const SINGLE_MAIN_MIN_W = 340;
const DUAL_EDITOR_MIN = 320;
const DUAL_SEARCH_MIN = 300;
const DUAL_MAIN_TARGET_W = 240;

const activeDrawers = new Map<FcDrawerId, DrawerRequest>();
const listeners = new Set<() => void>();

let sidebarCollapsed = false;
let resizeBound = false;

let currentSnapshot: FcDrawerLayoutSnapshot = {
  editorActive: false,
  searchActive: false,
  dual: false,
  editorWidth: 0,
  searchWidth: 0,
  searchRight: 0,
  totalOffset: 0,
  dragging: false,
  sidebarCollapsed: false,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeDualDrawerWidths(params: {
  viewportWidth: number;
  sidebarCollapsed: boolean;
  editor: DrawerRequest | null;
  search: DrawerRequest | null;
}): FcDrawerLayoutSnapshot {
  const vw = Math.max(360, params.viewportWidth);
  const sidebarW = params.sidebarCollapsed ? 0 : SIDEBAR_OPEN_W;
  const avail = Math.max(320, vw - sidebarW);

  const ed = params.editor;
  const sr = params.search;
  const editorActive = Boolean(ed && ed.width > 0);
  const searchActive = Boolean(sr && sr.width > 0);
  const dragging = Boolean((ed && ed.dragging) || (sr && sr.dragging));

  if (!editorActive && !searchActive) {
    return {
      editorActive: false,
      searchActive: false,
      dual: false,
      editorWidth: 0,
      searchWidth: 0,
      searchRight: 0,
      totalOffset: 0,
      dragging: false,
      sidebarCollapsed: params.sidebarCollapsed,
    };
  }

  if (editorActive && !searchActive && ed) {
    const maxAllowed = avail > EDITOR_MIN_SINGLE + SINGLE_MAIN_MIN_W
      ? Math.min(EDITOR_MAX_SINGLE, avail - SINGLE_MAIN_MIN_W)
      : Math.max(320, Math.min(EDITOR_MAX_SINGLE, Math.round(avail * 0.56)));
    const minAllowed = Math.min(EDITOR_MIN_SINGLE, maxAllowed);
    const editorWidth = Math.round(clamp(ed.width, minAllowed, maxAllowed));
    return {
      editorActive: true,
      searchActive: false,
      dual: false,
      editorWidth,
      searchWidth: 0,
      searchRight: editorWidth,
      totalOffset: editorWidth,
      dragging,
      sidebarCollapsed: params.sidebarCollapsed,
    };
  }

  if (!editorActive && searchActive && sr) {
    const maxAllowed = Math.max(
      SEARCH_MIN_SINGLE,
      Math.min(SEARCH_MAX_SINGLE, avail - SINGLE_MAIN_MIN_W),
    );
    const cappedMax = Math.min(maxAllowed, Math.max(320, avail - 16));
    const minAllowed = Math.min(SEARCH_MIN_SINGLE, cappedMax);
    const searchWidth = Math.round(clamp(sr.width, minAllowed, cappedMax));
    return {
      editorActive: false,
      searchActive: true,
      dual: false,
      editorWidth: 0,
      searchWidth,
      searchRight: 0,
      totalOffset: searchWidth,
      dragging,
      sidebarCollapsed: params.sidebarCollapsed,
    };
  }

  // Ambos abertos lado a lado: Editor à direita (right: 0) e Busca logo à esquerda do Editor
  const edReq = ed!.width;
  const srReq = sr!.width;
  const reserveMain = avail >= 1200
    ? DUAL_MAIN_TARGET_W
    : Math.min(DUAL_MAIN_TARGET_W, Math.max(0, avail - 720));
  const maxCombined = Math.max(
    Math.min(avail, DUAL_EDITOR_MIN + DUAL_SEARCH_MIN),
    Math.min(avail, avail - reserveMain),
  );

  const minEditor = Math.min(DUAL_EDITOR_MIN, Math.floor(maxCombined * 0.52));
  const minSearch = Math.min(DUAL_SEARCH_MIN, maxCombined - minEditor);

  let editorWidth = Math.round(clamp(edReq, minEditor, Math.min(EDITOR_MAX_SINGLE, maxCombined - minSearch)));
  let searchWidth = Math.round(clamp(srReq, minSearch, Math.min(SEARCH_MAX_SINGLE, maxCombined - minEditor)));

  if (editorWidth + searchWidth > maxCombined) {
    if (ed!.dragging && !sr!.dragging) {
      searchWidth = Math.max(minSearch, maxCombined - editorWidth);
      editorWidth = Math.max(minEditor, maxCombined - searchWidth);
    } else if (sr!.dragging && !ed!.dragging) {
      editorWidth = Math.max(minEditor, maxCombined - searchWidth);
      searchWidth = Math.max(minSearch, maxCombined - editorWidth);
    } else {
      const sum = editorWidth + searchWidth;
      const ratio = sum > 0 ? editorWidth / sum : 0.52;
      editorWidth = Math.round(clamp(maxCombined * ratio, minEditor, maxCombined - minSearch));
      searchWidth = Math.max(minSearch, maxCombined - editorWidth);
    }
  }

  return {
    editorActive: true,
    searchActive: true,
    dual: true,
    editorWidth,
    searchWidth,
    searchRight: editorWidth,
    totalOffset: editorWidth + searchWidth,
    dragging,
    sidebarCollapsed: params.sidebarCollapsed,
  };
}

function snapshotsEqual(a: FcDrawerLayoutSnapshot, b: FcDrawerLayoutSnapshot): boolean {
  return (
    a.editorActive === b.editorActive &&
    a.searchActive === b.searchActive &&
    a.dual === b.dual &&
    a.editorWidth === b.editorWidth &&
    a.searchWidth === b.searchWidth &&
    a.searchRight === b.searchRight &&
    a.totalOffset === b.totalOffset &&
    a.dragging === b.dragging &&
    a.sidebarCollapsed === b.sidebarCollapsed
  );
}

function ensureResizeListener() {
  if (resizeBound || typeof window === 'undefined') return;
  resizeBound = true;
  window.addEventListener('resize', () => {
    if (activeDrawers.size > 0) syncRootDrawerLayout();
  });
}

function syncRootDrawerLayout() {
  ensureResizeListener();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const next = computeDualDrawerWidths({
    viewportWidth: vw,
    sidebarCollapsed,
    editor: activeDrawers.get('editor') || null,
    search: activeDrawers.get('search') || null,
  });

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (next.totalOffset > 0) {
      root.style.setProperty('--fc-drawer-offset', `${next.totalOffset}px`);
      root.style.setProperty('--fc-search-right', `${next.searchRight}px`);
      root.classList.add('fc-drawer-open');
      root.classList.toggle('fc-drawers-dual', next.dual);
      root.classList.toggle('fc-drawer-dragging', next.dragging);
    } else {
      root.style.removeProperty('--fc-drawer-offset');
      root.style.setProperty('--fc-search-right', '0px');
      root.classList.remove('fc-drawer-open', 'fc-drawers-dual', 'fc-drawer-dragging');
    }
  }

  if (!snapshotsEqual(currentSnapshot, next)) {
    currentSnapshot = next;
    for (const fn of listeners) fn();
  }
}

export function setFcDrawerLayout(id: FcDrawerId, active: boolean, width: number, dragging: boolean) {
  if (active && width > 0) {
    activeDrawers.set(id, { width, dragging });
  } else {
    activeDrawers.delete(id);
  }
  syncRootDrawerLayout();
}

export function clearFcDrawerLayout(id: FcDrawerId) {
  activeDrawers.delete(id);
  syncRootDrawerLayout();
}

export function setFcSidebarCollapsed(collapsed: boolean) {
  if (sidebarCollapsed === collapsed) return;
  sidebarCollapsed = collapsed;
  syncRootDrawerLayout();
}

export function getFcDrawerLayoutSnapshot(): FcDrawerLayoutSnapshot {
  return currentSnapshot;
}

export function subscribeFcDrawerLayout(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useFcDrawerLayout(): FcDrawerLayoutSnapshot {
  return useSyncExternalStore(
    subscribeFcDrawerLayout,
    getFcDrawerLayoutSnapshot,
    getFcDrawerLayoutSnapshot,
  );
}
