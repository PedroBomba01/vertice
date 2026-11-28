import { useState } from 'react';
import { Pause, Play, Plus, RotateCcw, SkipForward, Trash2, Volume1, Volume2 } from 'lucide-react';
import { useStore, durationOf } from '../lib/store';
import { AMBIENTS, STATIONS } from '../lib/audio';
import type { Station, TimerMode } from '../lib/types';
import { dayKey, fmtClock, fmtMinutes, todayKey } from '../lib/util';
import { Modal, Range, inkVar } from '../components/ui';

const MODES: { id: TimerMode; label: string }[] = [
  { id: 'focus', label: 'Foco' },
  { id: 'short', label: 'Pausa curta' },
  { id: 'long', label: 'Pausa longa' },
];

export default function Focus() {
  const timer = useStore((s) => s.timer);
  const settings = useStore((s) => s.data.settings);
  const subjects = useStore((s) => s.data.subjects);
  const sessions = useStore((s) => s.data.sessions);
  const { setMode, start, pause, reset, skip, setTimerSubject } = useStore.getState();

  const total = durationOf(settings, timer.mode);
  const progress = 1 - timer.remaining / total;
  const [mm, ss] = fmtClock(timer.remaining).split(':');
  const subject = subjects.find((s) => s.id === timer.subjectId);
  const today = todayKey();
  const todays = sessions.filter((s) => dayKey(s.start) === today);
  const todayMin = todays.reduce((a, b) => a + b.minutes, 0);
  const subjMin = subject ? todays.filter((s) => s.subjectId === subject.id).reduce((a, b) => a + b.minutes, 0) : 0;
  const inCycle = timer.completed % settings.longEvery;

  return (
    <div className="page">
      <div className="focus-layout">
        <section className={`timer-wrap ${timer.mode === 'focus' ? 'focus' : 'pause'}${timer.mode === 'focus' && timer.running && timer.remaining < 60000 ? ' last' : ''}`} aria-label="Pomodoro">
          <div className="timer-top">
            <div className="seg" role="group" aria-label="Modo">
              {MODES.map((m) => <button key={m.id} aria-pressed={timer.mode === m.id} onClick={() => setMode(m.id)}>{m.label}</button>)}
            </div>
            <label className="studying">
              Estudando
              <select className="field" value={timer.subjectId || ''} onChange={(e) => setTimerSubject(e.target.value || undefined)}>
                <option value="">Sem matéria</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          </div>

          <div className={`clock${timer.running ? '' : ' idle'}`} aria-live="off" role="timer">
            {mm}<span className="colon">:</span>{ss}
          </div>

          <div className="timer-line"><i style={{ width: `${progress * 100}%` }} /></div>

          <div className="timer-meta">
            <div className="ctrls">
              <button className="btn primary lg" onClick={() => (timer.running ? pause() : start())} style={{ minWidth: 128 }}>
                {timer.running ? <><Pause />Pausar</> : <><Play />{timer.startedAt ? 'Continuar' : 'Iniciar'}</>}
              </button>
              <button className="btn lg" onClick={reset} aria-label="Reiniciar" title="Reiniciar"><RotateCcw /></button>
              <button className="btn lg" onClick={skip} aria-label="Pular etapa" title="Pular para a próxima etapa"><SkipForward /></button>
            </div>
            <div className="cycle" title="Focos até a pausa longa">
              <span className="pips">{Array.from({ length: settings.longEvery }, (_, i) => <i key={i} className={i < inCycle ? 'on' : ''} />)}</span>
              {inCycle} de {settings.longEvery} até a pausa longa
            </div>
          </div>

          <div className="focus-today">
            <div><b className="num">{fmtMinutes(todayMin)}</b><span>de foco hoje</span></div>
            <div><b className="num">{todays.length}</b><span>{todays.length === 1 ? 'sessão' : 'sessões'} hoje</span></div>
            {subject && <div><b className="num">{fmtMinutes(subjMin)}</b><span>em {subject.name} hoje</span></div>}
            <div><b className="num">{settings.focus}/{settings.short}/{settings.long}</b><span>minutos por etapa</span></div>
          </div>
          <p className="faint" style={{ fontSize: 12.5, marginTop: 18 }}>Espaço inicia e pausa. As durações ficam em Ajustes.</p>
          <AmbientPanel />
        </section>

        <SoundPanel />
      </div>
    </div>
  );
}

function SoundPanel() {
  const sound = useStore((s) => s.sound);
  const custom = useStore((s) => s.data.stations);
  const { playStation, stopStation, setRadioVolume, removeStation } = useStore.getState();
  const [adding, setAdding] = useState(false);
  const all = [...STATIONS, ...custom];
  const genres = [...new Set(all.map((s) => s.genre))];

  const toggle = (st: Station) => (sound.stationId === st.id ? stopStation() : playStation(st));

  return (
    <aside className="sound" aria-label="Som">
      <div>
        <div className="sec-row" style={{ marginBottom: 10 }}>
          <h2 className="sec">Rádios</h2>
          <span className="aside">ao vivo, sem anúncios</span>
          <button className="icon-btn sm" style={{ marginLeft: 'auto' }} onClick={() => setAdding(true)} aria-label="Adicionar rádio" title="Adicionar rádio"><Plus /></button>
        </div>
        <div className="stations">
          {genres.map((g) => (
            <div key={g}>
              <div className="genre">{g}</div>
              {all.filter((s) => s.genre === g).map((st) => {
                const on = sound.stationId === st.id;
                return (
                  <div key={st.id} className={`station${on ? ' on' : ''}`} role="button" tabIndex={0} onClick={() => toggle(st)} onKeyDown={(e) => e.key === 'Enter' && toggle(st)} aria-pressed={on}>
                    <span className="pb">{on ? <Pause /> : <Play />}</span>
                    <span style={{ minWidth: 0 }}>
                      <div className="n">{st.name}</div>
                      <div className="d">{st.description}</div>
                    </span>
                    {on ? (
                      <span className="st">{sound.status === 'loading' ? 'conectando' : sound.status === 'error' ? 'sem sinal' : <span className="eq"><i /><i /><i /></span>}</span>
                    ) : st.custom ? (
                      <button className="icon-btn sm" onClick={(e) => { e.stopPropagation(); removeStation(st.id); }} aria-label={`Remover ${st.name}`}><Trash2 /></button>
                    ) : <span />}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="vol">
          <Volume1 />
          <Range label="Volume do rádio" value={sound.radioVolume} onChange={setRadioVolume} />
          <Volume2 />
        </div>
      </div>

      {adding && <AddStation onClose={() => setAdding(false)} />}
    </aside>
  );
}

function AddStation({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [genre, setGenre] = useState('Minhas rádios');
  const ok = name.trim() && /^https?:\/\/.+/i.test(url.trim());
  const save = () => {
    if (!ok) return;
    useStore.getState().addStation({ name: name.trim(), urls: [url.trim()], genre: genre.trim() || 'Minhas rádios', description: new URL(url.trim()).hostname });
    onClose();
  };
  return (
    <Modal title="Adicionar rádio" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!ok} onClick={save}>Adicionar rádio</button></>}>
      <div><label className="label" htmlFor="rn">Nome</label><input id="rn" className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Rádio Cultura FM" /></div>
      <div>
        <label className="label" htmlFor="ru">Endereço do stream</label>
        <input id="ru" className="field" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/stream.mp3" />
        <p className="hint">Use o link direto do áudio (MP3 ou AAC), não a página da rádio. Links do YouTube e Spotify funcionam melhor como atalho.</p>
      </div>
      <div><label className="label" htmlFor="rg">Grupo</label><input id="rg" className="field" value={genre} onChange={(e) => setGenre(e.target.value)} /></div>
    </Modal>
  );
}

function AmbientPanel() {
  const sound = useStore((s) => s.sound);
  const { setAmbient } = useStore.getState();
  return (
    <div className="amb-wrap">
        <div className="sec-row" style={{ marginBottom: 12 }}>
          <h2 className="sec">Ambiente</h2>
          <span className="aside">funciona offline, combine à vontade</span>
        </div>
        <div className="ambients">
          {AMBIENTS.map((a) => {
            const v = sound.ambient[a.id] || 0;
            const on = v > 0;
            return (
              <div key={a.id} className={`amb${on ? ' on' : ''}`} role="button" tabIndex={0}
                onClick={() => setAmbient(a.id, on ? 0 : 0.5)} onKeyDown={(e) => e.key === 'Enter' && setAmbient(a.id, on ? 0 : 0.5)} aria-pressed={on}>
                <div className="n">{a.name}{on && <span className="eq"><i /><i /><i /></span>}</div>
                <div className="d">{a.description}</div>
                <Range label={`Volume ${a.name}`} value={v} onChange={(x) => setAmbient(a.id, x)} />
              </div>
            );
          })}
        </div>
      </div>
  );
}
