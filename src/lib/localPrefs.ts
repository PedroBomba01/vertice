// Gerenciamento unificado de preferências e caches locais (localStorage)
// para backup completo e limpeza total em Ajustes → Apagar tudo.

export const BACKUP_PREF_KEYS = [
  'vertice-tabs',
  'vertice-sound',
  'vertice-news-region',
  'vertice-news-seen',
  'vertice-news-baseline',
  'vertice-tasks-pad-v1',
  'vertice-web-ai-size-v1',
  'vertice-fc-drawer-width-v1',
  'vertice-fc-search-drawer-width-v1',
  'vertice-sidebar-collapsed-v1',
  'vertice-web-side-v2',
  'vertice-web-pdf-ratio',
  'vertice-pdf-zoom',
  'vertice-pdf-night',
  'vertice-summary-font',
  'vertice-dash-range-v1',
  'vertice-web-sites-v1',
] as const;

const LEGACY_RESTORE_PREF_KEYS = new Set<string>([
  'vertice-ai-widget-size-v1',
  'vertice-fc-widget-rect-v1',
]);

export function snapshotLocalPrefs(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (const k of BACKUP_PREF_KEYS) {
      const v = localStorage.getItem(k);
      if (v !== null) out[k] = v;
    }
  } catch {}
  return out;
}

export function restoreLocalPrefs(prefs: Record<string, unknown> | null | undefined): boolean {
  if (!prefs || typeof prefs !== 'object') return false;
  let restored = false;
  const allowed = new Set<string>(BACKUP_PREF_KEYS);
  try {
    for (const [k, v] of Object.entries(prefs)) {
      if ((!allowed.has(k) && !LEGACY_RESTORE_PREF_KEYS.has(k)) || typeof v !== 'string') continue;
      localStorage.setItem(k, v);
      restored = true;
    }
  } catch {}
  return restored;
}

export function clearAllLocalPrefs(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('vertice-')) keys.push(k);
    }
    for (const k of keys) {
      localStorage.removeItem(k);
    }
  } catch {}
}
