import { create } from 'zustand';
import { bridge } from './bridge';

export interface NewsItem { id?: string; url: string; title: string; date?: string; time?: string; publishedAt?: number; image?: string }
export const REGIONS = [
  { id: '', label: 'Todas' },
  { id: 'nacional', label: 'Nacional' },
  { id: 'sudeste', label: 'Sudeste' },
  { id: 'sul', label: 'Sul' },
  { id: 'centrooeste', label: 'Centro-Oeste' },
  { id: 'norte', label: 'Norte' },
  { id: 'nordeste', label: 'Nordeste' },
];

export const todayBr = () => {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};
const dayAgoBr = (days: number) => {
  const d = new Date(Date.now() - days * 86400000);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};
const sampleBadge = (abbr: string, bg: string, fg = '#fff') =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72"><rect width="72" height="72" rx="12" fill="${bg}"/><text x="36" y="42" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-weight="700" font-size="18" fill="${fg}">${abbr}</text></svg>`)}`;

const SAMPLE: NewsItem[] = [
  { title: 'Polícia Militar - SP abre 2.000 vagas para Aluno-Soldado', date: todayBr(), time: '15:25', image: sampleBadge('PMSP', '#b91c1c') },
  { title: 'Prefeitura de Campinas - SP abre 100 vagas para Guarda Municipal de 3ª Classe', date: todayBr(), time: '11:40', image: sampleBadge('PMC', '#1d4ed8') },
  { title: 'CETESB - SP abre concursos públicos para diversos cargos', date: dayAgoBr(1), time: '17:12', image: sampleBadge('CET', '#047857') },
  { title: 'SP-Águas - SP abre concurso público com salários de até R$ 12.070,00', date: dayAgoBr(1), time: '14:05', image: sampleBadge('SPA', '#0369a1') },
  { title: 'Prefeitura de Jandira - SP abre quatro concursos com 1.380 vagas e salários de até R$ 12 mil', date: dayAgoBr(1), time: '09:30', image: sampleBadge('PMJ', '#6d28d9') },
  { title: 'Associação das Pioneiras Sociais abre processo seletivo para analista de tecnologia da informação', date: dayAgoBr(2), time: '16:48', image: sampleBadge('APS', '#0f766e') },
  { title: 'SAA MS abre processo seletivo com salários de até R$ 10.354,29', date: dayAgoBr(2), time: '10:15', image: sampleBadge('SAA', '#b45309') },
  { title: 'Prefeitura de Guaratinguetá - SP abre concurso público com salários de até R$ 18.540,71', date: dayAgoBr(3), time: '13:20', image: sampleBadge('PMG', '#374151') },
].map((it) => ({ ...it, url: 'https://www.pciconcursos.com.br/noticias/' }));

const FEED_VERSION = 2;
interface Feed { items: NewsItem[]; fetchedAt: number; v?: number }
interface NewsState {
  region: string;
  feeds: Record<string, Feed>;
  status: 'idle' | 'loading' | 'ok' | 'error' | 'web';
  seen: Set<string>;
  baseline: Set<string>; // notícias que já existiam quando o app abriu a aba pela primeira vez
  selected: NewsItem | null;
  setRegion(r: string): void;
  refresh(force?: boolean): Promise<void>;
  fetchRegion(region: string, force?: boolean, quiet?: boolean): Promise<void>;
  open(item: NewsItem): void;
  markAllSeen(): void;
  reloadFromStorage(): void;
  reset(): void;
}

const MAX_SEEN = 6000;
const KEY_REGION = 'vertice-news-region';
const KEY_FEEDS = 'vertice-news-feeds';
const KEY_SEEN = 'vertice-news-seen';
const KEY_BASELINE = 'vertice-news-baseline';

const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const saveCritical = (k: string, v: unknown) => {
  const json = JSON.stringify(v);
  try {
    localStorage.setItem(k, json);
  } catch {
    // Se o cache de feeds antigos encheu o localStorage, limpa o cache descartável e grava o estado lido
    try {
      localStorage.removeItem(KEY_FEEDS);
      localStorage.setItem(k, json);
    } catch {}
  }
};

export const extractNewsSlug = (url: string): string => {
  const m = /\/noticias\/([a-z0-9-]+)\/?(?:[?#].*)?$/i.exec(String(url || '').trim());
  return m ? m[1].toLowerCase().replace(/-+$/, '') : '';
};

export const newsSortTimestamp = (item: Pick<NewsItem, 'publishedAt' | 'date' | 'time'>): number => {
  if (typeof item.publishedAt === 'number' && Number.isFinite(item.publishedAt) && item.publishedAt > 0) {
    return item.publishedAt;
  }
  const dm = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(item.date || '');
  if (!dm) return 0;
  const tm = /^(\d{2}):(\d{2})$/.exec(item.time || '');
  const iso = `${dm[3]}-${dm[2]}-${dm[1]}T${tm ? `${tm[1]}:${tm[2]}` : '00:00'}:00-03:00`;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
};

export const sortNewsItems = <T extends Pick<NewsItem, 'id' | 'publishedAt' | 'date' | 'time'>>(items: T[]): T[] =>
  [...items].sort((a, b) => {
    const diff = newsSortTimestamp(b) - newsSortTimestamp(a);
    if (diff !== 0) return diff;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });

const normalizeTitle = (title: string): string =>
  String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const normalizeStoredKey = (raw: string): string => {
  const k = String(raw || '').trim();
  if (!k) return '';
  if (k.startsWith('id:') || k.startsWith('slug:') || k.startsWith('t:')) return k;
  const slug = extractNewsSlug(k);
  return slug ? `slug:${slug}` : k.toLowerCase().replace(/\/+$/, '');
};

const itemKeys = (item: Pick<NewsItem, 'id' | 'url' | 'title' | 'date'>): string[] => {
  const keys: string[] = [];
  if (item.id) keys.push(`id:${String(item.id).trim()}`);
  const slug = extractNewsSlug(item.url);
  if (slug) keys.push(`slug:${slug}`);
  const normTitle = normalizeTitle(item.title);
  if (item.date && normTitle.length >= 18) keys.push(`t:${item.date}|${normTitle}`);
  if (!keys.length && item.url) keys.push(item.url.toLowerCase().replace(/\/+$/, ''));
  return keys;
};

const touchKeys = (set: Set<string>, keys: string[]) => {
  for (const k of keys) {
    if (!k) continue;
    set.delete(k);
    set.add(k);
  }
};

const trimSet = (set: Set<string>, max = MAX_SEEN) => {
  if (set.size <= max) return set;
  return new Set([...set].slice(-max));
};

const stripDataImages = (feeds: Record<string, Feed>): Record<string, Feed> => {
  const out: Record<string, Feed> = {};
  for (const [k, f] of Object.entries(feeds || {})) {
    if (!f || !Array.isArray(f.items)) continue;
    out[k] = {
      fetchedAt: f.fetchedAt,
      v: f.v,
      items: f.items.map((i) => (i.image && i.image.startsWith('data:') ? { ...i, image: undefined } : i)),
    };
  }
  return out;
};

const loadKeySet = (storageKey: string): Set<string> => {
  const raw = load<string[]>(storageKey, []);
  const set = new Set<string>();
  for (const entry of raw) {
    const k = normalizeStoredKey(entry);
    if (k) { set.delete(k); set.add(k); }
  }
  return set;
};

// Remove imagens base64 grandes que versões anteriores gravavam no localStorage e impediam salvar "lidas"
const initialFeeds = (() => {
  const raw = load<Record<string, Feed>>(KEY_FEEDS, {});
  const hadBlobs = Object.values(raw).some((f) => f?.items?.some((i) => i.image?.startsWith('data:')));
  const clean = stripDataImages(raw);
  if (hadBlobs) save(KEY_FEEDS, clean);
  return clean;
})();

export const useNews = create<NewsState>((set, get) => ({
  region: load(KEY_REGION, ''),
  feeds: initialFeeds,
  status: 'idle',
  seen: trimSet(loadKeySet(KEY_SEEN)),
  baseline: loadKeySet(KEY_BASELINE),
  selected: null,
  setRegion(region) { set({ region }); save(KEY_REGION, region); get().refresh(); },
  refresh(force) { return get().fetchRegion(get().region, force); },
  async fetchRegion(region, force, quiet) {
    const { feeds } = get();
    const cur = feeds[region];
    const hasMeta = Boolean(cur?.items?.length && cur.items.some((i) => Boolean(i.date || i.publishedAt)));
    if (!force && cur && cur.v === FEED_VERSION && hasMeta && Date.now() - cur.fetchedAt < 15 * 60000) {
      if (!quiet) set({ status: 'ok' });
      return;
    }
    if (!bridge.native) {
      set({ status: 'web', feeds: { ...feeds, [region]: { items: SAMPLE, fetchedAt: Date.now(), v: FEED_VERSION } } });
      return;
    }
    if (!quiet) set({ status: 'loading' });
    const r = await bridge.newsPci(region);
    if (r.ok) {
      const state = get();
      const next = { ...state.feeds, [region]: { items: r.items, fetchedAt: r.fetchedAt, v: FEED_VERSION } };
      let nextBaseline = state.baseline;
      let baselineChanged = false;
      let nextSeen = state.seen;
      let seenChanged = false;

      // na primeira leitura, nada aparece como novo
      if (!nextBaseline.size) {
        nextBaseline = new Set<string>();
        r.items.forEach((i) => itemKeys(i).forEach((k) => nextBaseline.add(k)));
        baselineChanged = true;
      } else {
        // vincula IDs/slugs atualizados e mantém itens ativos no topo do LRU para nunca expirarem
        for (const item of r.items) {
          const keys = itemKeys(item);
          if (keys.some((k) => nextSeen.has(k))) {
            if (!seenChanged) { nextSeen = new Set(nextSeen); seenChanged = true; }
            touchKeys(nextSeen, keys);
          }
          if (keys.some((k) => nextBaseline.has(k)) && keys.some((k) => !nextBaseline.has(k))) {
            if (!baselineChanged) { nextBaseline = new Set(nextBaseline); baselineChanged = true; }
            keys.forEach((k) => nextBaseline.add(k));
          }
        }
      }

      if (seenChanged) nextSeen = trimSet(nextSeen);

      const patch: Partial<NewsState> = quiet && state.region !== region ? { feeds: next } : { feeds: next, status: 'ok' };
      if (baselineChanged) patch.baseline = nextBaseline;
      if (seenChanged) patch.seen = nextSeen;
      set(patch);

      if (baselineChanged) saveCritical(KEY_BASELINE, [...nextBaseline]);
      if (seenChanged) saveCritical(KEY_SEEN, [...nextSeen]);
      save(KEY_FEEDS, stripDataImages(next));
    } else if (!quiet || get().region === region) set({ status: 'error' });
  },
  open(item) {
    const seen = new Set(get().seen);
    touchKeys(seen, itemKeys(item));
    const trimmed = trimSet(seen);
    set({ selected: item, seen: trimmed });
    saveCritical(KEY_SEEN, [...trimmed]);
  },
  markAllSeen() {
    const seen = new Set(get().seen);
    Object.values(get().feeds).forEach((f) => f.items.forEach((i) => touchKeys(seen, itemKeys(i))));
    const trimmed = trimSet(seen);
    set({ seen: trimmed });
    saveCritical(KEY_SEEN, [...trimmed]);
  },
  reloadFromStorage() {
    set({
      region: load(KEY_REGION, ''),
      feeds: stripDataImages(load<Record<string, Feed>>(KEY_FEEDS, {})),
      seen: trimSet(loadKeySet(KEY_SEEN)),
      baseline: loadKeySet(KEY_BASELINE),
      selected: null,
      status: 'idle',
    });
  },
  reset() {
    set({
      region: '',
      feeds: {},
      seen: new Set<string>(),
      baseline: new Set<string>(),
      selected: null,
      status: 'idle',
    });
  },
}));

export const isSeen = (s: NewsState, item: NewsItem) => itemKeys(item).some((k) => s.seen.has(k));
export const isNew = (s: NewsState, item: NewsItem) => {
  if (!s.baseline.size) return false;
  const keys = itemKeys(item);
  return !keys.some((k) => s.seen.has(k) || s.baseline.has(k));
};
export const unseenCount = (s: NewsState) => (s.feeds[s.region]?.items || []).filter((i) => isNew(s, i)).length;
