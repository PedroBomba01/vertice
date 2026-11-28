import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, Globe, ListChecks, Plus, RotateCw, X, Undo2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { useWeb, normalizeUrl, type WebTab } from '../lib/web';
import { bridge } from '../lib/bridge';
import { dayKey, hostOf, pct, todayKey } from '../lib/util';
import { AppIcon, inkVar } from '../components/ui';

const NEW = 'vertice:new';
const frames = new Map<string, any>();

export function openNewTab() {
  useWeb.getState().open(NEW, { title: 'Nova aba' });
  useStore.getState().go('web');
  setTimeout(() => (document.querySelector('.web-address') as HTMLInputElement | null)?.focus(), 60);
}

export default function Browser({ visible }: { visible: boolean }) {
  const { tabs, active, activate, close, patch } = useWeb();
  const tab = tabs.find((t) => t.id === active) ?? null;
  const [logOpen, setLogOpen] = useState(false);
  const [address, setAddress] = useState('');
  const addrRef = useRef<HTMLInputElement>(null);
  const editing = useRef(false);

  useEffect(() => { if (!editing.current) setAddress(tab && tab.current !== NEW ? tab.current : ''); }, [tab?.id, tab?.current]);

  // popups dos sites e atalhos de teclado vindos de dentro do webview
  useEffect(() => {
    const offOpen = bridge.onWebOpen(({ url, background }) => { useWeb.getState().open(url, { background }); useStore.getState().go('web'); });
    const offKey = bridge.onWebKey((k) => handleKey(k));
    return () => { offOpen?.(); offKey?.(); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (useStore.getState().view !== 'web' && e.key.toLowerCase() !== 't') return;
      if (['t', 'w', 'l', 'r'].includes(e.key.toLowerCase())) { e.preventDefault(); handleKey(e.key.toLowerCase()); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function handleKey(k: string) {
    const w = useWeb.getState();
    const s = useStore.getState();
    if (/^[1-6,]$/.test(k)) { window.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: true })); return; }
    if (k === 't') openNewTab();
    if (k === 'w' && s.view === 'web' && w.active) w.close(w.active);
    if (k === 'l' && s.view === 'web') { addrRef.current?.focus(); addrRef.current?.select(); }
    if (k === 'r' && s.view === 'web' && w.active) frames.get(w.active)?.reload?.();
  }

  const go = (raw: string) => {
    if (!tab) { useWeb.getState().open(raw); return; }
    const url = normalizeUrl(raw);
    const el = frames.get(tab.id);
    if (tab.current === NEW || !el) patch(tab.id, { url, current: url, loading: true });
    else el.loadURL(url);
    editing.current = false;
    addrRef.current?.blur();
  };

  const el = tab ? frames.get(tab.id) : null;

  return (
    <div className={`browser${visible ? '' : ' hidden'}`} aria-hidden={!visible}>
      <div className="web-tabs" role="tablist">
        {tabs.map((t) => (
          <div key={t.id} role="tab" aria-selected={t.id === active} className={`web-tab${t.id === active ? ' on' : ''}`}
            onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); close(t.id); } }}
            onClick={() => activate(t.id)} title={t.title || t.current}>
            {t.loading ? <span className="spin" /> : t.favicon ? <img src={t.favicon} alt="" onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} /> : <Globe size={14} />}
            <span className="tl">{t.current === NEW ? 'Nova aba' : t.title || hostOf(t.current)}</span>
            <button className="x" onClick={(e) => { e.stopPropagation(); close(t.id); }} aria-label="Fechar aba"><X size={12} /></button>
          </div>
        ))}
        <button className="web-new" onClick={openNewTab} aria-label="Nova aba" title="Nova aba (Ctrl+T)"><Plus size={15} /></button>
      </div>

      <div className="web-bar">
        <button className="icon-btn" disabled={!tab?.canBack} onClick={() => el?.goBack()} aria-label="Voltar"><ArrowLeft /></button>
        <button className="icon-btn" disabled={!tab?.canForward} onClick={() => el?.goForward()} aria-label="Avançar"><ArrowRight /></button>
        <button className="icon-btn" disabled={!tab || tab.current === NEW} onClick={() => (tab?.loading ? el?.stop() : el?.reload())} aria-label="Recarregar">{tab?.loading ? <X /> : <RotateCw />}</button>
        <form className="web-addr" onSubmit={(e) => { e.preventDefault(); if (address.trim()) go(address); }}>
          <input ref={addrRef} className="web-address" value={address} placeholder="Digite um endereço ou pesquise"
            onFocus={(e) => { editing.current = true; e.target.select(); }}
            onBlur={() => { editing.current = false; setAddress(tab && tab.current !== NEW ? tab.current : ''); }}
            onChange={(e) => setAddress(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && addrRef.current?.blur()}
            spellCheck={false} aria-label="Endereço" />
        </form>
        <button className={`btn${logOpen ? ' primary' : ''}`} onClick={() => setLogOpen(!logOpen)}><ListChecks />Registrar questões</button>
        <button className="icon-btn" disabled={!tab || tab.current === NEW} onClick={() => tab && bridge.external(tab.current)} aria-label="Abrir no navegador padrão" title="Abrir no navegador padrão"><ExternalLink /></button>
      </div>

      <div className={`web-body${logOpen ? ' with-log' : ''}`}>
        <div className="web-stage">
          {tabs.map((t) => (t.current === NEW && t.url === NEW
            ? (t.id === active ? <NewTab key={t.id} onPick={(url, title, favicon) => patch(t.id, { url: normalizeUrl(url), current: normalizeUrl(url), title, favicon, loading: true })} /> : null)
            : <Frame key={t.id + t.url} tab={t} active={t.id === active} />))}
          {!tab && <NewTab onPick={(url, title, favicon) => useWeb.getState().open(url, { title, favicon })} />}
        </div>
        {logOpen && <LogPanel source={tab && tab.current !== NEW ? hostOf(tab.current) : undefined} onClose={() => setLogOpen(false)} />}
      </div>
    </div>
  );
}

function Frame({ tab, active }: { tab: WebTab; active: boolean }) {
  const ref = useRef<any>(null);
  const patch = useWeb((s) => s.patch);

  useEffect(() => {
    if (!bridge.native) { patch(tab.id, { loading: false }); return; }
    const el = ref.current;
    if (!el) return;
    frames.set(tab.id, el);
    const upd = () => { try { patch(tab.id, { canBack: el.canGoBack(), canForward: el.canGoForward(), current: el.getURL() }); } catch {} };
    const on: Record<string, (e: any) => void> = {
      'did-start-loading': () => patch(tab.id, { loading: true }),
      'did-stop-loading': () => { patch(tab.id, { loading: false }); upd(); },
      'did-navigate': upd,
      'did-navigate-in-page': upd,
      'page-title-updated': (e) => patch(tab.id, { title: e.title }),
      'page-favicon-updated': (e) => e.favicons?.[0] && patch(tab.id, { favicon: e.favicons[0] }),
    };
    Object.entries(on).forEach(([k, f]) => el.addEventListener(k, f));
    return () => { Object.entries(on).forEach(([k, f]) => el.removeEventListener(k, f)); frames.delete(tab.id); };
  }, [tab.id]);

  if (!bridge.native) {
    return (
      <div className={`web-frame web-placeholder${active ? ' on' : ''}`}>
        <Globe size={22} />
        <h3>{tab.title || hostOf(tab.current)}</h3>
        <p>Na prévia do navegador os sites não abrem aqui dentro. No app instalado, {hostOf(tab.current)} carrega nesta aba e o seu login fica salvo.</p>
        <a className="btn" href={tab.current} target="_blank" rel="noreferrer">Abrir {hostOf(tab.current)}</a>
      </div>
    );
  }
  // @ts-expect-error webview é um elemento do Electron
  return <webview ref={ref} className={`web-frame${active ? ' on' : ''}`} src={tab.url} partition="persist:vertice-web" allowpopups="true" />;
}

function NewTab({ onPick }: { onPick: (url: string, title?: string, favicon?: string) => void }) {
  const shortcuts = useStore((s) => s.data.shortcuts);
  const sites = shortcuts.filter((x) => x.kind === 'site');
  const [q, setQ] = useState('');
  return (
    <div className="new-tab">
      <form onSubmit={(e) => { e.preventDefault(); if (q.trim()) onPick(q); }}>
        <input className="field" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Endereço do site ou pesquisa no Google" />
      </form>
      {sites.length > 0 && (
        <div className="dock" style={{ justifyContent: 'center', marginTop: 36 }}>
          {sites.map((s) => (
            <button key={s.id} onClick={() => onPick(s.target, s.name, s.icon || undefined)} title={s.name}>
              <AppIcon s={s} /><span>{s.name}</span>
            </button>
          ))}
        </div>
      )}
      <p className="faint" style={{ fontSize: 12.5, marginTop: 36, textAlign: 'center' }}>Ctrl+T nova aba, Ctrl+W fecha, Ctrl+L vai para o endereço.</p>
    </div>
  );
}

function LogPanel({ source, onClose }: { source?: string; onClose: () => void }) {
  const subjects = useStore((s) => s.data.subjects);
  const logsRaw = useStore((s) => s.data.questionLogs);
  const logs = logsRaw || [];
  const { logQuestions, undoLog, notify } = useStore.getState();
  const [subjectId, setSubjectId] = useState(() => { try { return localStorage.getItem('vertice-log-subject') || ''; } catch { return ''; } });
  const [topicId, setTopicId] = useState('');
  const [right, setRight] = useState('');
  const [total, setTotal] = useState('');
  const subject = subjects.find((s) => s.id === subjectId) ?? subjects[0];
  const r = parseInt(right || '0', 10), t = parseInt(total || '0', 10);
  const valid = !!subject && t > 0 && r <= t;
  const today = todayKey();
  const todays = useMemo(() => logs.filter((l) => dayKey(l.at) === today).slice().reverse(), [logs, today]);
  const tR = todays.reduce((a, l) => a + l.right, 0), tT = todays.reduce((a, l) => a + l.total, 0);

  const submit = () => {
    if (!valid || !subject) return;
    logQuestions({ subjectId: subject.id, topicId: topicId || undefined, right: r, total: t, source });
    try { localStorage.setItem('vertice-log-subject', subject.id); } catch {}
    notify(`${r} de ${t} registradas em ${subject.name}.`);
    setRight(''); setTotal('');
    (document.getElementById('lg-right') as HTMLInputElement | null)?.focus();
  };

  return (
    <aside className="log-panel" style={subject ? inkVar(subject.ink) : undefined} aria-label="Registrar questões">
      <header><h3>Registrar questões</h3><button className="icon-btn sm" onClick={onClose} aria-label="Fechar"><X /></button></header>
      {subjects.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>Crie as matérias em Matérias para registrar questões.</p> : (
        <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="log-form">
          <div>
            <label className="label" htmlFor="lg-s">Matéria</label>
            <select id="lg-s" className="field" value={subject?.id} onChange={(e) => { setSubjectId(e.target.value); setTopicId(''); }}>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="lg-t">Tópico</label>
            <select id="lg-t" className="field" value={topicId} onChange={(e) => setTopicId(e.target.value)}>
              <option value="">Matéria em geral</option>
              {subject?.topics.map((tp) => <option key={tp.id} value={tp.id}>{'  '.repeat(tp.level * 2)}{tp.title}</option>)}
            </select>
          </div>
          <div className="log-nums">
            <div><label className="label" htmlFor="lg-right">Acertos</label><input id="lg-right" className="field num" inputMode="numeric" value={right} onChange={(e) => setRight(e.target.value.replace(/\D/g, ''))} placeholder="0" /></div>
            <div><label className="label" htmlFor="lg-total">Questões</label><input id="lg-total" className="field num" inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value.replace(/\D/g, ''))} placeholder="0" /></div>
          </div>
          <div className="log-result">
            <b className={`num${t ? (r / t >= 0.8 ? ' good' : r / t < 0.6 ? ' bad' : '') : ''}`}>{t ? `${pct(r, t)}%` : '–'}</b>
            <span>{r > t ? 'Acertos maior que o total' : t ? `${t - r} ${t - r === 1 ? 'erro' : 'erros'}` : 'de acerto'}</span>
          </div>
          <button className="btn primary" type="submit" disabled={!valid}>Registrar</button>
          {source && <p className="hint" style={{ margin: 0 }}>Origem: {source}</p>}
        </form>
      )}
      {todays.length > 0 && (
        <div className="log-today">
          <div className="sec-row" style={{ marginBottom: 8 }}><h2 className="sec" style={{ fontSize: 13.5 }}>Hoje</h2><span className="aside num">{tR}/{tT}, {pct(tR, tT)}%</span></div>
          {todays.map((l) => {
            const s = subjects.find((x) => x.id === l.subjectId);
            const tp = s?.topics.find((x) => x.id === l.topicId);
            return (
              <div key={l.id} className="log-row">
                <i className="dot" style={inkVar(s?.ink)} />
                <span className="lt">{tp?.title || s?.name || 'Matéria removida'}</span>
                <span className="num faint">{l.right}/{l.total}</span>
                <button className="icon-btn sm" onClick={() => undoLog(l.id)} aria-label="Desfazer registro" title="Desfazer"><Undo2 /></button>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
