import { useEffect, useMemo, useState } from 'react';
import { AppWindow, CheckCheck, ExternalLink, Newspaper, RotateCw, Search } from 'lucide-react';
import { useNews, REGIONS, isNew, isSeen, todayBr, type NewsItem } from '../lib/news';
import { useWeb } from '../lib/web';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export default function News() {
  const st = useNews();
  const { region, feeds, status, selected, setRegion, refresh, open, markAllSeen } = st;
  const [q, setQ] = useState('');
  useEffect(() => { refresh(); }, []);

  const feed = feeds[region];
  const items = useMemo(() => {
    const sortKey = (item: NewsItem) => {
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
    const list = [...(feed?.items || [])].sort((a, b) => {
      const diff = sortKey(b) - sortKey(a);
      if (diff !== 0) return diff;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });
    if (!q.trim()) return list;
    const nq = fold(q.trim());
    return list.filter((i) => fold(i.title).includes(nq));
  }, [feed, q]);
  const fresh = items.filter((i) => isNew(st, i)).length;
  const time = feed ? new Date(feed.fetchedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
  const today = todayBr();

  return (
    <div className="news">
      <div className="news-title">
        <h1>Notícias</h1>
        <span className="faint">
          {status === 'web' ? 'Exemplo. No app instalado, a lista vem do PCI Concursos na hora.'
            : status === 'loading' ? 'Atualizando…'
            : status === 'error' ? `Sem conexão com o PCI Concursos${time ? `. Última lista das ${time}.` : '.'}`
            : time ? `PCI Concursos, atualizado às ${time}` : 'PCI Concursos'}
        </span>
      </div>

      <div className="news-bar">
        <div className="seg" role="group" aria-label="Região">
          {REGIONS.map((r) => <button key={r.id} aria-pressed={region === r.id} onClick={() => setRegion(r.id)}>{r.label}</button>)}
        </div>
        <div className="news-search">
          <Search size={14} />
          <input placeholder="Filtrar por órgão, cargo ou estado" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="news-actions">
          {fresh > 0 && <button className="btn ghost" onClick={markAllSeen}><CheckCheck />Marcar como lidas</button>}
          <button className="icon-btn" onClick={() => refresh(true)} disabled={status === 'loading'} aria-label="Atualizar" title="Atualizar">
            <RotateCw className={status === 'loading' ? 'spinning' : ''} />
          </button>
        </div>
      </div>

      <div className="news-body">
        <div className="news-list" role="list">
          {!feed && status === 'loading' && <div className="news-empty"><span className="spin" /></div>}
          {!feed && status === 'error' && (
            <div className="news-empty">
              <p>Não foi possível carregar as notícias. Confira a internet e tente de novo.</p>
              <button className="btn" onClick={() => refresh(true)}>Tentar de novo</button>
            </div>
          )}
          {feed && items.length === 0 && <div className="news-empty"><p>Nenhuma notícia com “{q}”.</p></div>}
          {items.map((i) => {
            const nw = isNew(st, i);
            const read = isSeen(st, i);
            const isToday = i.date === today;
            return (
              <button key={i.url + i.title} role="listitem" className={`news-item${selected?.url === i.url && selected.title === i.title ? ' on' : ''}${read ? ' read' : ''}`} onClick={() => open(i)}>
                {nw && <i className="new-dot" aria-label="Nova" />}
                <div className="news-thumb">
                  {i.image ? <img src={i.image} alt="" loading="lazy" /> : <Newspaper size={16} />}
                </div>
                <div className="news-item-body">
                  <span className="news-item-title">{i.title}</span>
                  {(i.date || i.time) && (
                    <span className={`news-date num${isToday ? ' today' : ''}`}>
                      {i.date}
                      {i.date && i.time && <span className="news-date-sep"> · </span>}
                      {i.time && <span className="news-time">{i.time}</span>}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
        <Article item={selected} />
      </div>
    </div>
  );
}

function Article({ item }: { item: NewsItem | null }) {
  if (!item) {
    return (
      <div className="news-article empty">
        <Newspaper size={22} />
        <p>Escolha uma notícia para ler aqui.</p>
      </div>
    );
  }
  const asTab = () => { useWeb.getState().open(item.url, { title: item.title }); useStore.getState().go('web'); };
  return (
    <div className="news-article">
      <div className="news-article-bar">
        <span className="t">{item.title}</span>
        {(item.date || item.time) && (
          <span className="news-article-meta num">
            {item.date}{item.date && item.time ? ' · ' : ''}{item.time}
          </span>
        )}
        <button className="icon-btn" onClick={asTab} aria-label="Abrir numa aba do Navegador" title="Abrir numa aba do Navegador"><AppWindow /></button>
        <button className="icon-btn" onClick={() => bridge.external(item.url)} aria-label="Abrir no navegador padrão" title="Abrir no navegador padrão"><ExternalLink /></button>
      </div>
      {bridge.native ? (
        <div className="news-frame-wrap">
          {/* @ts-expect-error webview é um elemento do Electron */}
          <webview key={item.url} className="news-frame" src={item.url} partition="persist:vertice-web" allowpopups="true" />
        </div>
      ) : (
        <div className="news-article empty" style={{ border: 0 }}>
          <p>Na prévia do navegador a notícia não abre aqui. No app instalado, a página do PCI aparece neste painel.</p>
        </div>
      )}
    </div>
  );
}
