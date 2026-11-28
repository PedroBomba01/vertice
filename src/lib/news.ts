import { create } from 'zustand';
import { bridge } from './bridge';

export interface NewsItem { url: string; title: string; date?: string; image?: string }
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
  { title: 'Polícia Militar - SP abre 2.000 vagas para Aluno-Soldado', date: todayBr(), image: sampleBadge('PMSP', '#b91c1c') },
  { title: 'Prefeitura de Campinas - SP abre 100 vagas para Guarda Municipal de 3ª Classe', date: todayBr(), image: sampleBadge('PMC', '#1d4ed8') },
  { title: 'CETESB - SP abre concursos públicos para diversos cargos', date: dayAgoBr(1), image: sampleBadge('CET', '#047857') },
  { title: 'SP-Águas - SP abre concurso público com salários de até R$ 12.070,00', date: dayAgoBr(1), image: sampleBadge('SPA', '#0369a1') },
  { title: 'Prefeitura de Jandira - SP abre quatro concursos com 1.380 vagas e salários de até R$ 12 mil', date: dayAgoBr(1), image: sampleBadge('PMJ', '#6d28d9') },
  { title: 'Associação das Pioneiras Sociais abre processo seletivo para analista de tecnologia da informação', date: dayAgoBr(2), image: sampleBadge('APS', '#0f766e') },
  { title: 'SAA MS abre processo seletivo com salários de até R$ 10.354,29', date: dayAgoBr(2), image: sampleBadge('SAA', '#b45309') },
  { title: 'Prefeitura de Guaratinguetá - SP abre concurso público com salários de até R$ 18.540,71', date: dayAgoBr(3), image: sampleBadge('PMG', '#374151') },
].map((it) => ({ ...it, url: 'https://www.pciconcursos.com.br/noticias/' }));

interface Feed { items: NewsItem[]; fetchedAt: number }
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
}

const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

export const useNews = create<NewsState>((set, get) => ({
  region: load('vertice-news-region', ''),
  feeds: load('vertice-news-feeds', {}),
  status: 'idle',
  seen: new Set(load<string[]>('vertice-news-seen', [])),
  baseline: new Set(load<string[]>('vertice-news-baseline', [])),
  selected: null,
  setRegion(region) { set({ region }); save('vertice-news-region', region); get().refresh(); },
  refresh(force) { return get().fetchRegion(get().region, force); },
  async fetchRegion(region, force, quiet) {
    const { feeds } = get();
    const cur = feeds[region];
    const hasMeta = cur?.items?.some((i) => i.date || i.image);
    if (!force && cur && hasMeta && Date.now() - cur.fetchedAt < 15 * 60000) { if (!quiet) set({ status: 'ok' }); return; }
    if (!bridge.native) {
      set({ status: 'web', feeds: { ...feeds, [region]: { items: SAMPLE, fetchedAt: Date.now() } } });
      return;
    }
    if (!quiet) set({ status: 'loading' });
    const r = await bridge.newsPci(region);
    if (r.ok) {
      const next = { ...get().feeds, [region]: { items: r.items, fetchedAt: r.fetchedAt } };
      // na primeira leitura, nada aparece como novo
      if (!get().baseline.size) {
        const b = new Set(r.items.map((i) => i.url));
        set({ baseline: b }); save('vertice-news-baseline', [...b]);
      }
      set(quiet && get().region !== region ? { feeds: next } : { feeds: next, status: 'ok' });
      save('vertice-news-feeds', next);
    } else if (!quiet || get().region === region) set({ status: 'error' });
  },
  open(item) {
    const seen = new Set(get().seen); seen.add(item.url);
    set({ selected: item, seen });
    save('vertice-news-seen', [...seen].slice(-1500));
  },
  markAllSeen() {
    const seen = new Set(get().seen);
    Object.values(get().feeds).forEach((f) => f.items.forEach((i) => seen.add(i.url)));
    set({ seen }); save('vertice-news-seen', [...seen].slice(-1500));
  },
}));

export const isNew = (s: NewsState, url: string) => !s.seen.has(url) && s.baseline.size > 0 && !s.baseline.has(url);
export const unseenCount = (s: NewsState) => (s.feeds['']?.items || []).filter((i) => isNew(s, i.url)).length;
