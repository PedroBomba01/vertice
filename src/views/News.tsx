import { useEffect, useMemo, useState } from 'react';
import { AppWindow, CheckCheck, CheckSquare, ExternalLink, Newspaper, RotateCw, Search } from 'lucide-react';
import { useNews, REGIONS, isNew, isSeen, sortNewsItems, todayBr, type NewsItem } from '../lib/news';
import { useWeb } from '../lib/web';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { todayKey } from '../lib/util';
import { shouldIgnoreViewShortcut } from '../lib/uiGuards';

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const BR_UFS = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

function extractUf(title: string): string {
  const s = String(title || '');
  const endOrDash = s.match(/(?:[-–—/,(]\s*)([A-Z]{2})(?:\s*[-–—/,)]|$)/g);
  if (endOrDash) {
    for (let i = endOrDash.length - 1; i >= 0; i--) {
      const m = endOrDash[i].match(/([A-Z]{2})/);
      if (m && BR_UFS.has(m[1])) return m[1];
    }
  }
  const words = s.match(/\b([A-Z]{2})\b/g);
  if (words) {
    for (let i = words.length - 1; i >= 0; i--) {
      if (BR_UFS.has(words[i])) return words[i];
    }
  }
  return 'BR';
}

function fmtNewsDate(item: Pick<NewsItem, 'date' | 'time'>, today: string): string {
  if (!item.date && !item.time) return '';
  if (item.date === today) return item.time ? `hoje, ${item.time}` : 'hoje';
  const shortDate = item.date ? item.date.replace(/\/\d{4}$/, '') : '';
  if (shortDate && item.time) return `${shortDate}, ${item.time}`;
  return shortDate || item.time || '';
}

export default function News() {
  const st = useNews();
  const { region, feeds, status, selected, setRegion, refresh, open, markAllSeen } = st;
  const [q, setQ] = useState('');
  useEffect(() => { refresh(); }, []);

  const feed = feeds[region];
  const items = useMemo(() => {
    const list = sortNewsItems(feed?.items || []);
    if (!q.trim()) return list;
    const nq = fold(q.trim());
    return list.filter((i) => fold(i.title).includes(nq));
  }, [feed, q]);

  useEffect(() => {
    if (!q) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (shouldIgnoreViewShortcut(e.target, { blockWhenDrawerOpen: true })) return;
      setQ('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [q]);

  const fresh = items.filter((i) => isNew(st, i)).length;
  const time = feed ? new Date(feed.fetchedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
  const today = todayBr();

  // Abre a primeira notícia no painel lateral sem marcá-la como lida
  const activeItem = useMemo(() => {
    if (selected && items.some((i) => i.url === selected.url && i.title === selected.title)) {
      return selected;
    }
    return items[0] || null;
  }, [selected, items]);

  const subtitle =
    status === 'web'
      ? 'Exemplo · no app instalado, a lista vem do PCI Concursos na hora'
      : status === 'loading'
        ? 'Atualizando notícias…'
        : status === 'error'
          ? `Sem conexão com o PCI Concursos${time ? ` · última lista das ${time}` : ''}`
          : time
            ? `PCI Concursos · atualizado às ${time}`
            : 'PCI Concursos';

  return (
    <div className="news news-b5">
      <div className="page-head news-head-b5">
        <div>
          <h1>Notícias</h1>
          <p>{subtitle}</p>
        </div>
        <div className="actions">
          <div className="news-search">
            <Search size={14} />
            <input
              placeholder="Filtrar por órgão ou estado"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Filtrar notícias por órgão ou estado"
            />
          </div>
          {fresh > 0 && (
            <button className="btn" onClick={markAllSeen} title="Marcar todas desta região como lidas">
              <CheckCheck size={15} />Marcar como lidas
            </button>
          )}
          <button
            className="icon-btn"
            onClick={() => refresh(true)}
            disabled={status === 'loading'}
            aria-label="Atualizar"
            title="Atualizar notícias"
          >
            <RotateCw className={status === 'loading' ? 'spinning' : ''} />
          </button>
        </div>
      </div>

      <div className="underline-tabs news-utabs" role="tablist" aria-label="Região">
        {REGIONS.map((r) => (
          <button
            key={r.id}
            role="tab"
            aria-selected={region === r.id}
            className={region === r.id ? 'on' : ''}
            onClick={() => setRegion(r.id)}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="news-body news-body-b5">
        <div className="news-list news-list-b5" role="list">
          {!feed && status === 'loading' && <div className="news-empty"><span className="spin" /></div>}
          {!feed && status === 'error' && (
            <div className="news-empty">
              <p>Não foi possível carregar as notícias. Confira a internet e tente de novo.</p>
              <button className="btn" onClick={() => refresh(true)}>Tentar de novo</button>
            </div>
          )}
          {feed && items.length === 0 && (
            <div className="news-empty">
              <p>{q ? `Nenhuma notícia com “${q}”.` : 'Nenhuma notícia nesta região.'}</p>
            </div>
          )}
          {items.map((i) => {
            const nw = isNew(st, i);
            const read = isSeen(st, i);
            const uf = extractUf(i.title);
            const isActive = activeItem?.url === i.url && activeItem?.title === i.title;
            const dateLabel = fmtNewsDate(i, today);
            return (
              <button
                key={i.url + i.title}
                type="button"
                role="listitem"
                className={`news-item news-item-b5${isActive ? ' on' : ''}${read ? ' read' : ''}`}
                onClick={() => open(i)}
              >
                <span className="news-dot-slot" aria-hidden="true">
                  {nw && <i className="new-dot" />}
                </span>
                <span className="news-uf-badge">{uf}</span>
                <div className="news-item-body">
                  <span className="news-item-title">{i.title}</span>
                  {dateLabel && (
                    <span className="news-date num">{dateLabel}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
        <Article item={activeItem} today={today} />
      </div>
    </div>
  );
}

function Article({ item, today }: { item: NewsItem | null; today: string }) {
  if (!item) {
    return (
      <div className="news-article news-article-card empty">
        <Newspaper size={22} />
        <p>Escolha uma notícia para ler aqui.</p>
      </div>
    );
  }
  const uf = extractUf(item.title);
  const dateLabel = fmtNewsDate(item, today);
  const asTab = () => {
    useWeb.getState().open(item.url, { title: item.title });
    useStore.getState().go('web');
  };
  const createTask = () => {
    const title = item.title.length > 90 ? `${item.title.slice(0, 89).trimEnd()}…` : item.title;
    useStore.getState().addTask({
      title: `Conferir edital: ${title}`,
      due: todayKey(),
    });
    useStore.getState().notify('Tarefa criada para hoje.');
  };

  return (
    <div className="news-article news-article-card">
      <div className="news-article-b5-head">
        <div className="news-article-b5-bar">
          <span className="news-article-b5-meta num">
            <span>{uf}</span>
            {dateLabel && <><span aria-hidden="true">·</span><span>{dateLabel}</span></>}
          </span>
          <div className="news-article-b5-actions">
            <button type="button" className="btn sm" onClick={createTask} title="Criar tarefa para conferir esta notícia">
              <CheckSquare size={14} />Criar tarefa
            </button>
            <button type="button" className="btn sm" onClick={asTab} title="Abrir numa aba do Navegador">
              <AppWindow size={14} />Abrir no navegador
            </button>
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => bridge.external(item.url)}
              aria-label="Abrir no navegador padrão"
              title="Abrir no navegador padrão"
            >
              <ExternalLink size={14} />
            </button>
          </div>
        </div>
        <h2 className="news-article-b5-title">{item.title}</h2>
      </div>
      {bridge.native ? (
        <div className="news-frame-wrap">
          <webview key={item.url} className="news-frame" src={item.url} partition="persist:vertice-web" allowpopups="true" />
        </div>
      ) : (
        <div className="news-article-preview">
          <p>O texto da notícia abre aqui, sem sair do Vértice. Na prévia do navegador, a página do PCI aparece no app instalado.</p>
          <div className="news-skel" aria-hidden="true">
            <span style={{ width: '94%' }} />
            <span style={{ width: '88%' }} />
            <span style={{ width: '91%' }} />
            <span style={{ width: '74%' }} />
            <span className="gap" style={{ width: '96%' }} />
            <span style={{ width: '86%' }} />
            <span style={{ width: '90%' }} />
            <span style={{ width: '58%' }} />
          </div>
        </div>
      )}
    </div>
  );
}
