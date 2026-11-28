import { create } from 'zustand';
import { bridge } from './bridge';

export interface NewsItem { url: string; title: string }
export const REGIONS = [
  { id: '', label: 'Todas' },
  { id: 'nacional', label: 'Nacional' },
  { id: 'sudeste', label: 'Sudeste' },
  { id: 'sul', label: 'Sul' },
  { id: 'centrooeste', label: 'Centro-Oeste' },
  { id: 'norte', label: 'Norte' },
  { id: 'nordeste', label: 'Nordeste' },
];

const SAMPLE: NewsItem[] = [
  'Polícia Militar - SP abre 2.000 vagas para Aluno-Soldado',
  'Prefeitura de Campinas - SP abre 100 vagas para Guarda Municipal de 3ª Classe',
  'CETESB - SP abre concursos públicos para diversos cargos',
  'SP-Águas - SP abre concurso público com salários de até R$ 12.070,00',
  'Prefeitura de Jandira - SP abre quatro concursos com 1.380 vagas e salários de até R$ 12 mil',
  'Associação das Pioneiras Sociais abre processo seletivo para analista de tecnologia da informação',
  'SAA MS abre processo seletivo com salários de até R$ 10.354,29',
  'Prefeitura de Guaratinguetá - SP abre concurso público com salários de até R$ 18.540,71',
].map((title) => ({ title, url: 'https://www.pciconcursos.com.br/noticias/' }));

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
    if (!force && cur && Date.now() - cur.fetchedAt < 15 * 60000) { if (!quiet) set({ status: 'ok' }); return; }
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
