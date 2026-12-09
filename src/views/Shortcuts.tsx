import { useEffect, useRef, useState } from 'react';
import { Globe, ExternalLink, FolderOpen, ImagePlus, LayoutGrid, MoreHorizontal, Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import type { Shortcut, ShortcutKind } from '../lib/types';
import { hostOf, siteName } from '../lib/util';
import { AppIcon, Empty, Modal, Toggle, useMenu } from '../components/ui';

const KIND_LABEL: Record<ShortcutKind, string> = { app: 'Programa', site: 'Site', file: 'Arquivo ou pasta' };

const SUGGESTED_SITES = [
  { name: 'QConcursos', url: 'https://www.qconcursos.com' },
  { name: 'TEC Concursos', url: 'https://www.tecconcursos.com.br' },
  { name: 'Estratégia', url: 'https://www.estrategiaconcursos.com.br' },
  { name: 'Gran', url: 'https://www.grancursosonline.com.br' },
  { name: 'Planalto', url: 'https://www.planalto.gov.br' },
  { name: 'PCI Concursos', url: 'https://www.pciconcursos.com.br' },
  { name: 'YouTube', url: 'https://www.youtube.com' },
  { name: 'Google Drive', url: 'https://drive.google.com' },
  { name: 'AnkiWeb', url: 'https://ankiweb.net' },
];

export default function Shortcuts({ embedded = false }: { embedded?: boolean }) {
  const shortcuts = useStore((s) => s.data.shortcuts);
  const { openShortcut, removeShortcut, updateShortcut, moveShortcut } = useStore.getState();
  const [edit, setEdit] = useState<Shortcut | 'new' | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number | null } | null>(null);
  const menu = useMenu();

  // Sites sem ícone salvo buscam o favicon uma vez
  useEffect(() => {
    let alive = true;
    shortcuts.filter((s) => s.kind === 'site' && !s.icon).forEach(async (s) => {
      const icon = await bridge.favicon(s.target);
      if (alive && icon) updateShortcut(s.id, { icon });
    });
    return () => { alive = false; };
  }, []);

  const more = (e: React.MouseEvent, s: Shortcut) => menu.open(e, [
    { label: s.kind === 'site' && !s.external ? 'Abrir no Vértice' : 'Abrir', icon: <ExternalLink />, onClick: () => openShortcut(s) },
    ...(s.kind === 'site' ? [{ label: 'Abrir no navegador padrão', icon: <Globe />, onClick: () => openShortcut(s, true) }] : []),
    { label: 'Editar', icon: <Pencil />, onClick: () => setEdit(s) },
    { label: s.pinned ? 'Tirar do Início' : 'Mostrar no Início', icon: s.pinned ? <PinOff /> : <Pin />, onClick: () => updateShortcut(s.id, { pinned: !s.pinned }) },
    'sep',
    { label: 'Excluir atalho', icon: <Trash2 />, danger: true, onClick: () => removeShortcut(s.id) },
  ]);

  return (
    <div className={embedded ? '' : 'page'}>
      {embedded ? (
        <div className="sec-row" style={{ marginBottom: 20 }}>
          <span className="muted" style={{ fontSize: 13.5 }}>Programas, sites e pastas a um clique. Arraste para reordenar; com o botão direito você escolhe quais aparecem no Início.</span>
          <button className="btn primary" style={{ marginLeft: 'auto' }} onClick={() => setEdit('new')}><Plus />Novo atalho</button>
        </div>
      ) : (
        <div className="page-head">
          <div><h1>Atalhos</h1><p>Programas, sites e pastas a um clique. Arraste para reordenar.</p></div>
          <div className="actions"><button className="btn primary" onClick={() => setEdit('new')}><Plus />Novo atalho</button></div>
        </div>
      )}

      {shortcuts.length === 0 ? (
        <Empty icon={<LayoutGrid size={20} />} title="Nenhum atalho ainda" text="Adicione o Anki, os sites de questões e as pastas de PDF que você abre todo dia.">
          <button className="btn primary" onClick={() => setEdit('new')}><Plus />Novo atalho</button>
        </Empty>
      ) : (
        <div className="tiles">
          {shortcuts.map((s, i) => (
            <div
              key={s.id}
              className={`tile${drag?.over === i && drag.from !== i ? ' drop' : ''}`}
              draggable
              onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); setDrag({ from: i, over: null }); }}
              onDragOver={(e) => { if (drag) { e.preventDefault(); setDrag({ ...drag, over: i }); } }}
              onDrop={() => { if (drag && drag.over !== null && drag.from !== drag.over) moveShortcut(drag.from, drag.over); setDrag(null); }}
              onDragEnd={() => setDrag(null)}
              onContextMenu={(e) => more(e, s)}
            >
              <button style={{ display: 'contents' }} onClick={() => openShortcut(s)} title={`Abrir ${s.name}`}>
                <AppIcon s={s} size="lg" />
                <span className="n">{s.name}</span>
              </button>
              <span className="k">{s.kind === 'site' ? hostOf(s.target) : KIND_LABEL[s.kind]}</span>
              <button className="icon-btn sm more" onClick={(e) => more(e, s)} aria-label={`Opções de ${s.name}`}><MoreHorizontal /></button>
            </div>
          ))}
          <div className="tile add">
            <button style={{ display: 'contents' }} onClick={() => setEdit('new')}>
              <span className="app-icon lg"><Plus size={22} /></span>
              <span className="n muted">Adicionar</span>
            </button>
          </div>
        </div>
      )}

      {edit && <ShortcutModal shortcut={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
      {menu.node}
    </div>
  );
}

function ShortcutModal({ shortcut, onClose }: { shortcut?: Shortcut; onClose: () => void }) {
  const existing = useStore((s) => s.data.shortcuts);
  const [kind, setKind] = useState<ShortcutKind>(shortcut?.kind ?? 'app');
  const [name, setName] = useState(shortcut?.name ?? '');
  const [target, setTarget] = useState(shortcut?.target ?? '');
  const [icon, setIcon] = useState<string | null | undefined>(shortcut?.icon);
  const [inside, setInside] = useState(!shortcut?.external);
  const [customIcon, setCustomIcon] = useState(false);
  const [detected, setDetected] = useState<{ name: string; path: string; icon: string | null }[]>([]);
  const nameTouched = useRef(!!shortcut);
  const favTimer = useRef<any>(null);

  useEffect(() => { bridge.detectApps().then(setDetected); return () => clearTimeout(favTimer.current); }, []);

  const setSite = (url: string, n?: string) => {
    setTarget(url);
    if (!nameTouched.current) setName(n ?? (url.includes('.') ? siteName(url) : ''));
    clearTimeout(favTimer.current);
    if (!customIcon && url.includes('.')) favTimer.current = setTimeout(async () => setIcon(await bridge.favicon(url)), 450);
  };

  const pick = async (what: 'app' | 'file' | 'folder') => {
    const r = what === 'app' ? await bridge.pickApp() : await bridge.pickFile(what === 'folder');
    if (!r) return;
    setTarget(r.path);
    if (!nameTouched.current || !name) setName(r.name);
    if (!customIcon) setIcon(r.icon);
  };

  const save = (close: () => void) => {
    const s = useStore.getState();
    const payload = { name: name.trim() || (kind === 'site' ? siteName(target) : 'Atalho'), kind, target: target.trim(), icon: icon ?? null, external: kind === 'site' ? !inside : undefined };
    if (shortcut) s.updateShortcut(shortcut.id, payload);
    else s.addShortcut({ ...payload, pinned: true });
    close();
  };

  const canSave = target.trim().length > 0;
  const freshDetected = detected.filter((d) => !existing.some((e) => e.target.toLowerCase() === d.path.toLowerCase()));

  return (
    <Modal title={shortcut ? 'Editar atalho' : 'Novo atalho'} onClose={onClose}
      footer={(close) => <><button className="btn ghost" onClick={close}>Cancelar</button><button className="btn primary" disabled={!canSave} onClick={() => save(close)}>{shortcut ? 'Salvar' : 'Adicionar atalho'}</button></>}>
      <div className="seg kind-tabs" role="group" aria-label="Tipo">
        {(['app', 'site', 'file'] as ShortcutKind[]).map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => { setKind(k); if (!shortcut) { setTarget(''); setIcon(null); if (!nameTouched.current) setName(''); } }}>{KIND_LABEL[k]}</button>
        ))}
      </div>

      {kind === 'site' && !shortcut && (
        <div>
          <span className="label">Sugestões</span>
          <div className="suggest">
            {SUGGESTED_SITES.filter((x) => !existing.some((e) => hostOf(e.target) === hostOf(x.url))).map((x) => (
              <button key={x.url} onClick={() => { nameTouched.current = false; setSite(x.url, x.name); }}>
                <img src={`https://www.google.com/s2/favicons?domain=${hostOf(x.url)}&sz=64`} alt="" />{x.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {kind === 'app' && !shortcut && freshDetected.length > 0 && (
        <div>
          <span className="label">Encontrados neste computador</span>
          <div className="suggest">
            {freshDetected.map((d) => (
              <button key={d.path} onClick={() => { setTarget(d.path); setName(d.name); setIcon(d.icon); nameTouched.current = true; }}>
                {d.icon ? <img src={d.icon} alt="" /> : null}{d.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="pick-row">
        <AppIcon s={{ name: name || ' ', icon, kind }} size="lg" />
        <div className="grow">
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={async () => { const img = await bridge.pickImage(); if (img) { setIcon(img); setCustomIcon(true); } }}><ImagePlus />Escolher imagem</button>
            {icon && <button className="btn ghost" onClick={() => { setIcon(null); setCustomIcon(false); }}>Usar letra</button>}
          </div>
          <span className="hint" style={{ margin: 0 }}>{kind === 'site' ? 'O ícone do site é buscado sozinho. Troque por uma foto se preferir.' : kind === 'app' ? 'O ícone do programa é usado automaticamente.' : 'Escolha uma imagem para identificar a pasta.'}</span>
        </div>
      </div>

      {kind === 'site' ? (
        <div>
          <label className="label" htmlFor="su">Endereço</label>
          <input id="su" className="field" value={target} autoFocus onChange={(e) => setSite(e.target.value)} placeholder="qconcursos.com" />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginTop: 14 }}>
            <div><div style={{ fontSize: 13.5 }}>Abrir dentro do Vértice</div><div className="hint" style={{ margin: 0 }}>Abre numa aba do app, com o login salvo. Desligado, usa o navegador padrão.</div></div>
            <Toggle label="Abrir dentro do Vértice" on={inside} onChange={setInside} />
          </div>
        </div>
      ) : (
        <div>
          <span className="label">{kind === 'app' ? 'Programa' : 'Arquivo ou pasta'}</span>
          <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            {kind === 'app'
              ? <button className="btn" onClick={() => pick('app')} disabled={!bridge.native}><FolderOpen />Escolher programa</button>
              : <><button className="btn" onClick={() => pick('file')} disabled={!bridge.native}>Escolher arquivo</button><button className="btn" onClick={() => pick('folder')} disabled={!bridge.native}>Escolher pasta</button></>}
          </div>
          <input className="field" value={target} onChange={(e) => setTarget(e.target.value)} placeholder={kind === 'app' ? 'C:\\Users\\…\\AppData\\Local\\Programs\\Anki\\anki.exe' : 'C:\\Users\\…\\Documents\\Concurso'} aria-label="Caminho" />
          {!bridge.native && <p className="hint">Na prévia do navegador não dá para escolher programas. No app instalado, este botão abre o seletor do Windows.</p>}
          {kind === 'app' && bridge.native && <p className="hint">O Anki costuma ficar em AppData\Local\Programs\Anki. Atalhos .lnk da Área de Trabalho também funcionam.</p>}
        </div>
      )}

      <div>
        <label className="label" htmlFor="sn2">Nome</label>
        <input id="sn2" className="field" value={name} onChange={(e) => { nameTouched.current = true; setName(e.target.value); }} placeholder={kind === 'site' ? 'QConcursos' : 'Anki'} />
      </div>
    </Modal>
  );
}
