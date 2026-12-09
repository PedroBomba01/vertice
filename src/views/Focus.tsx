import { useEffect, useState } from 'react';
import {
  ChevronDown, ChevronUp, FolderOpen, ListMusic, Music, Pause, Pencil, Play, Plus,
  Repeat, Repeat1, RotateCcw, Shuffle, SkipBack, SkipForward, TimerReset, Trash2, Video, VideoOff, Volume1, Volume2,
} from 'lucide-react';
import { ANKI_SUBJECT_ID, useStore, durationOf } from '../lib/store';
import { AMBIENTS, STATIONS } from '../lib/audio';
import { bridge } from '../lib/bridge';
import { ask } from '../lib/confirm';
import type { Playlist, PlaylistTrack, Session, Station, TimerMode } from '../lib/types';
import { dayKey, fmtClock, fmtMinutes, todayKey } from '../lib/util';
import { Modal, Range } from '../components/ui';
import { SessionModal } from '../components/SessionModal';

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
  const { setMode, start, pause, reset, commitAndReset, skip, setTimerSubject, updateSettings } = useStore.getState();

  const total = durationOf(settings, timer.mode, timer.subjectId);
  const progress = total > 0 ? Math.max(0, Math.min(1, 1 - timer.remaining / total)) : 0;
  const [mm, ss] = fmtClock(timer.remaining).split(':');
  const isAnki = timer.subjectId === ANKI_SUBJECT_ID;
  const ankiMinutes = settings.ankiFocus ?? 10;
  const subject = isAnki ? undefined : subjects.find((s) => s.id === timer.subjectId);
  const selectedId = isAnki ? ANKI_SUBJECT_ID : subject?.id;
  const selectedLabel = isAnki ? 'Anki' : subject?.name;
  const today = todayKey();
  const todays = sessions.filter((s) => dayKey(s.start) === today);
  const todayMin = todays.reduce((a, b) => a + b.minutes, 0);
  const subjMin = selectedId ? todays.filter((s) => s.subjectId === selectedId).reduce((a, b) => a + b.minutes, 0) : 0;
  const inCycle = timer.completed % settings.longEvery;
  const [sessionModal, setSessionModal] = useState<{ session?: Session | null; date?: string } | null>(null);

  const handleResetWithoutCounting = async () => {
    const hasProgress = timer.running || timer.startedAt !== null || timer.accrued > 0 || timer.remaining < total;
    if (!hasProgress) {
      reset();
      return;
    }
    const confirmed = await ask('Reiniciar sem computar o tempo?', {
      text: timer.mode === 'focus'
        ? 'O tempo corrido desta sessão será descartado e não entrará no seu histórico de hoje. Se quiser registrar o tempo estudado, use “Computar e reiniciar”.'
        : 'O cronômetro desta pausa voltará ao início.',
      action: 'Reiniciar sem computar',
      danger: true,
    });
    if (confirmed) reset();
  };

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
                <option value={ANKI_SUBJECT_ID}>Anki</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            {isAnki && (
              <div className="anki-dur" title="Ajustar tempo de foco no Anki (Segure Shift para variar de 5 em 5 min)">
                <span>Tempo</span>
                <div className="stepper">
                  <button
                    type="button"
                    onClick={(e) => updateSettings({ ankiFocus: Math.max(1, ankiMinutes - (e.shiftKey ? 5 : 1)) })}
                    aria-label="Diminuir tempo do Anki"
                  >−</button>
                  <span className="num">{ankiMinutes} min</span>
                  <button
                    type="button"
                    onClick={(e) => updateSettings({ ankiFocus: Math.min(120, ankiMinutes + (e.shiftKey ? 5 : 1)) })}
                    aria-label="Aumentar tempo do Anki"
                  >+</button>
                </div>
              </div>
            )}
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
              <button className="btn lg" onClick={handleResetWithoutCounting} aria-label="Reiniciar sem computar" title="Reiniciar sem computar o tempo"><RotateCcw /></button>
              <button
                className="btn lg"
                onClick={commitAndReset}
                disabled={timer.mode !== 'focus' || (!timer.running && !timer.startedAt && timer.accrued <= 0 && !(timer.sessionIds && timer.sessionIds.length > 0))}
                title="Computar o tempo corrido e reiniciar o cronômetro"
              >
                <TimerReset />Computar e reiniciar
              </button>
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
            {selectedLabel && <div><b className="num">{fmtMinutes(subjMin)}</b><span>em {selectedLabel} hoje</span></div>}
            <button
              className="btn sm focus-log-btn"
              onClick={() => setSessionModal({ date: today })}
              title="Registrar estudo feito fora do cronômetro"
            >
              <Plus />Registrar estudo manual
            </button>
          </div>
          {todays.length > 0 && (
            <div className="focus-sess-strip" aria-label="Sessões de hoje">
              {[...todays].sort((a, b) => b.start - a.start).map((s) => {
                const name = s.subjectId === ANKI_SUBJECT_ID
                  ? 'Anki'
                  : (subjects.find((x) => x.id === s.subjectId)?.name || 'Sem matéria');
                const hh = new Date(s.start).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="focus-sess-chip"
                    onClick={() => setSessionModal({ session: s })}
                    title="Clique para editar ou excluir esta sessão"
                  >
                    <span>{name}</span>
                    <b className="num">{fmtMinutes(s.minutes)}</b>
                    <small className="num">{hh}</small>
                    <Pencil size={11} />
                  </button>
                );
              })}
            </div>
          )}
          <AmbientPanel />
        </section>

        <SoundPanel />
      </div>
      {sessionModal && (
        <SessionModal
          session={sessionModal.session}
          defaultDate={sessionModal.date}
          defaultSubjectId={selectedId}
          onClose={() => setSessionModal(null)}
        />
      )}
    </div>
  );
}

function SoundPanel() {
  const sound = useStore((s) => s.sound);
  const custom = useStore((s) => s.data.stations);
  const playlists = useStore((s) => s.data.playlists) || [];
  const { playStation, toggleStationPlay, setRadioVolume, removeStation } = useStore.getState();
  const [tab, setTab] = useState<'radios' | 'playlists'>(() => (sound.playlistId ? 'playlists' : 'radios'));
  const [adding, setAdding] = useState(false);
  const all = [...STATIONS, ...custom];
  const genres = [...new Set(all.map((s) => s.genre))];

  const toggle = (st: Station) => (sound.stationId === st.id ? toggleStationPlay() : playStation(st));

  return (
    <aside className="sound" aria-label="Som">
      <div>
        <div className="sound-tabs">
          <div className="seg" role="tablist" aria-label="Fonte de áudio">
            <button role="tab" aria-pressed={tab === 'radios'} onClick={() => setTab('radios')}>Rádios</button>
            <button role="tab" aria-pressed={tab === 'playlists'} onClick={() => setTab('playlists')}>
              Playlists{playlists.length > 0 && <span className="count num">{playlists.length}</span>}
            </button>
          </div>
          {tab === 'radios' && (
            <button className="icon-btn sm" style={{ marginLeft: 'auto' }} onClick={() => setAdding(true)} aria-label="Adicionar rádio" title="Adicionar rádio"><Plus /></button>
          )}
        </div>

        {tab === 'radios' ? (
          <>
            <div className="sec-row" style={{ marginBottom: 10 }}>
              <h2 className="sec">Rádios</h2>
              <span className="aside">ao vivo, sem anúncios</span>
            </div>
            <div className="stations">
              {genres.map((g) => (
                <div key={g}>
                  <div className="genre">{g}</div>
                  {all.filter((s) => s.genre === g).map((st) => {
                    const on = sound.stationId === st.id;
                    const playing = on && (sound.status === 'playing' || sound.status === 'loading');
                    return (
                      <div key={st.id} className={`station${on ? ' on' : ''}`} role="button" tabIndex={0} onClick={() => toggle(st)} onKeyDown={(e) => e.key === 'Enter' && toggle(st)} aria-pressed={on}>
                        <span className="pb">{playing ? <Pause /> : <Play />}</span>
                        <span style={{ minWidth: 0 }}>
                          <div className="n">{st.name}</div>
                          <div className="d">{st.description}</div>
                        </span>
                        {on ? (
                          <span className="st">{sound.status === 'loading' ? 'conectando' : sound.status === 'error' ? 'sem sinal' : sound.status === 'paused' ? 'pausado' : <span className="eq"><i /><i /><i /></span>}</span>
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
          </>
        ) : (
          <PlaylistsPanel />
        )}
      </div>

      {adding && <AddStation onClose={() => setAdding(false)} />}
    </aside>
  );
}

function extractYoutubeId(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if (['shorts', 'embed', 'live', 'v'].includes(parts[0]) && parts[1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[1])) {
        return parts[1];
      }
    }
  } catch {}
  const m = s.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

function PlaylistsPanel() {
  const sound = useStore((s) => s.sound);
  const playlists = useStore((s) => s.data.playlists) || [];
  const {
    addPlaylist, renamePlaylist, removePlaylist, addPlaylistTracks, removePlaylistTrack, movePlaylistTrack,
    playTrack, toggleTrackPlay, nextTrack, prevTrack, toggleShuffle, toggleRepeat, setShowVideo, setRadioVolume, notify,
  } = useStore.getState();

  const [selectedId, setSelectedId] = useState<string | null>(() => sound.playlistId || playlists[0]?.id || null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Playlist | null>(null);
  const [addingYt, setAddingYt] = useState(false);

  useEffect(() => {
    if (selectedId && playlists.some((p) => p.id === selectedId)) return;
    setSelectedId(sound.playlistId || playlists[0]?.id || null);
  }, [playlists, selectedId, sound.playlistId]);

  const activePl = playlists.find((p) => p.id === selectedId) || null;
  const playingPl = playlists.find((p) => p.id === sound.playlistId) || null;
  const playingTrack = playingPl?.tracks.find((t) => t.id === sound.trackId) || null;

  const pickLocalFiles = async () => {
    if (!activePl) return;
    const files = await bridge.audioPick();
    if (!files.length) return;
    addPlaylistTracks(
      activePl.id,
      files.map((f) => ({ kind: 'local', title: f.name, source: f.path })),
    );
    notify(files.length === 1 ? 'Música adicionada à playlist.' : `${files.length} músicas adicionadas à playlist.`);
  };

  const handleDeletePlaylist = async (pl: Playlist) => {
    const ok = await ask(`Excluir a playlist "${pl.name}"?`, {
      text: 'Os arquivos no seu computador não serão apagados.',
      action: 'Excluir playlist',
      danger: true,
    });
    if (ok) removePlaylist(pl.id);
  };

  const handleToggleTrack = (pl: Playlist, track: PlaylistTrack) => {
    if (sound.playlistId === pl.id && sound.trackId === track.id) {
      toggleTrackPlay();
    } else {
      playTrack(pl.id, track.id);
    }
  };

  const handlePlayAll = () => {
    if (!activePl || !activePl.tracks.length) return;
    if (sound.playlistId === activePl.id && sound.trackId) {
      toggleTrackPlay();
    } else {
      playTrack(activePl.id, activePl.tracks[0].id);
    }
  };

  if (playlists.length === 0) {
    return (
      <div className="pl-empty">
        <div className="glyph"><ListMusic size={20} /></div>
        <h3>Crie sua primeira playlist</h3>
        <p>Misture vídeos do YouTube com músicas baixadas no computador para ouvir enquanto estuda.</p>
        <button className="btn primary" onClick={() => setCreating(true)}><Plus />Criar playlist</button>
        {creating && (
          <PlaylistNameModal
            title="Nova playlist"
            action="Criar playlist"
            onClose={() => setCreating(false)}
            onSubmit={(name) => {
              const id = addPlaylist(name);
              setSelectedId(id);
              setCreating(false);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="pl-wrap">
      <div className="pl-chips">
        {playlists.map((pl) => {
          const isSel = pl.id === activePl?.id;
          const isPlaying = sound.playlistId === pl.id && sound.trackPlaying;
          return (
            <button
              key={pl.id}
              className={`pl-chip${isSel ? ' on' : ''}`}
              onClick={() => setSelectedId(pl.id)}
              title={`${pl.name} (${pl.tracks.length})`}
            >
              {isPlaying && <span className="eq"><i /><i /><i /></span>}
              <span>{pl.name}</span>
              <span className="num c">{pl.tracks.length}</span>
            </button>
          );
        })}
        <button className="pl-chip add" onClick={() => setCreating(true)} title="Nova playlist" aria-label="Nova playlist">
          <Plus size={13} />Nova
        </button>
      </div>

      {activePl && (
        <>
          <div className="pl-toolbar">
            <button
              className="btn primary sm"
              disabled={!activePl.tracks.length}
              onClick={handlePlayAll}
            >
              {sound.playlistId === activePl.id && sound.trackPlaying ? <><Pause />Pausar</> : <><Play />Tocar</>}
            </button>
            <button className="btn sm" onClick={() => setAddingYt(true)} title="Adicionar vídeos do YouTube">
              <Video />YouTube
            </button>
            <button className="btn sm" onClick={pickLocalFiles} title="Adicionar músicas do computador">
              <FolderOpen />Músicas
            </button>
            <div className="pl-toolbar-right">
              <button className="icon-btn sm" onClick={() => setRenaming(activePl)} aria-label="Renomear playlist" title="Renomear playlist"><Pencil /></button>
              <button className="icon-btn sm" onClick={() => handleDeletePlaylist(activePl)} aria-label="Excluir playlist" title="Excluir playlist"><Trash2 /></button>
            </div>
          </div>

          {activePl.tracks.length === 0 ? (
            <div className="pl-tracks-empty">
              <p>Playlist vazia. Adicione links do YouTube ou arquivos de música (MP3, WAV, FLAC, M4A…).</p>
            </div>
          ) : (
            <div className="pl-tracks">
              {activePl.tracks.map((t, idx) => {
                const isCurrent = sound.playlistId === activePl.id && sound.trackId === t.id;
                const isPlaying = isCurrent && sound.trackPlaying;
                return (
                  <div
                    key={t.id}
                    className={`station pl-track${isCurrent ? ' on' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleToggleTrack(activePl, t)}
                    onKeyDown={(e) => e.key === 'Enter' && handleToggleTrack(activePl, t)}
                    aria-pressed={isCurrent}
                  >
                    <span className="pb">{isPlaying ? <Pause /> : <Play />}</span>
                    <span style={{ minWidth: 0 }}>
                      <div className="n" title={t.title}>{t.title}</div>
                      <div className="d pl-kind">
                        {t.kind === 'youtube' ? <><Video size={11} />YouTube</> : <><Music size={11} />Arquivo local</>}
                      </div>
                    </span>
                    <div className="pl-track-acts" onClick={(e) => e.stopPropagation()}>
                      {isPlaying && <span className="eq"><i /><i /><i /></span>}
                      <button
                        className="icon-btn sm"
                        disabled={idx === 0}
                        onClick={() => movePlaylistTrack(activePl.id, idx, idx - 1)}
                        aria-label="Mover para cima"
                        title="Mover para cima"
                      >
                        <ChevronUp />
                      </button>
                      <button
                        className="icon-btn sm"
                        disabled={idx === activePl.tracks.length - 1}
                        onClick={() => movePlaylistTrack(activePl.id, idx, idx + 1)}
                        aria-label="Mover para baixo"
                        title="Mover para baixo"
                      >
                        <ChevronDown />
                      </button>
                      <button
                        className="icon-btn sm"
                        onClick={() => removePlaylistTrack(activePl.id, t.id)}
                        aria-label={`Remover ${t.title}`}
                        title="Remover da playlist"
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      <div className="pl-player">
        <div className="pl-controls">
          <button
            className={`icon-btn sm${sound.trackShuffle ? ' on' : ''}`}
            onClick={toggleShuffle}
            aria-label="Ordem aleatória"
            title={sound.trackShuffle ? 'Aleatório ativado' : 'Ativar ordem aleatória'}
          >
            <Shuffle />
          </button>
          <button className="icon-btn sm" disabled={!playingTrack} onClick={prevTrack} aria-label="Faixa anterior" title="Anterior"><SkipBack /></button>
          <button
            className="icon-btn pl-play-main"
            disabled={!playingTrack && !activePl?.tracks.length}
            onClick={() => (playingTrack ? toggleTrackPlay() : handlePlayAll())}
            aria-label={sound.trackPlaying ? 'Pausar' : 'Tocar'}
          >
            {sound.trackPlaying ? <Pause /> : <Play />}
          </button>
          <button className="icon-btn sm" disabled={!playingTrack} onClick={() => nextTrack()} aria-label="Próxima faixa" title="Próxima"><SkipForward /></button>
          <button
            className={`icon-btn sm${sound.trackRepeat === 'one' ? ' on' : ''}`}
            onClick={toggleRepeat}
            aria-label={sound.trackRepeat === 'one' ? 'Repetir faixa atual' : 'Repetir playlist'}
            title={sound.trackRepeat === 'one' ? 'Repetindo uma faixa' : 'Repetindo playlist'}
          >
            {sound.trackRepeat === 'one' ? <Repeat1 /> : <Repeat />}
          </button>
          {playingTrack?.kind === 'youtube' && (
            <button
              className={`icon-btn sm${sound.showVideo ? ' on' : ''}`}
              style={{ marginLeft: 'auto' }}
              onClick={() => setShowVideo(!sound.showVideo)}
              aria-label={sound.showVideo ? 'Ocultar vídeo' : 'Mostrar vídeo'}
              title={sound.showVideo ? 'Ocultar miniatura do vídeo' : 'Mostrar vídeo do YouTube'}
            >
              {sound.showVideo ? <Video /> : <VideoOff />}
            </button>
          )}
        </div>
        <div className="vol">
          <Volume1 />
          <Range label="Volume da playlist" value={sound.radioVolume} onChange={setRadioVolume} />
          <Volume2 />
        </div>
      </div>

      {creating && (
        <PlaylistNameModal
          title="Nova playlist"
          action="Criar playlist"
          onClose={() => setCreating(false)}
          onSubmit={(name) => {
            const id = addPlaylist(name);
            setSelectedId(id);
            setCreating(false);
          }}
        />
      )}
      {renaming && (
        <PlaylistNameModal
          title="Renomear playlist"
          action="Salvar nome"
          initial={renaming.name}
          onClose={() => setRenaming(null)}
          onSubmit={(name) => {
            renamePlaylist(renaming.id, name);
            setRenaming(null);
          }}
        />
      )}
      {addingYt && activePl && (
        <AddYoutubeModal
          playlistId={activePl.id}
          onClose={() => setAddingYt(false)}
        />
      )}
    </div>
  );
}

function PlaylistNameModal({
  title,
  action,
  initial = '',
  onClose,
  onSubmit,
}: {
  title: string;
  action: string;
  initial?: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState(initial);
  const ok = name.trim().length > 0;
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!ok} onClick={() => ok && onSubmit(name.trim())}>{action}</button>
        </>
      )}
    >
      <div>
        <label className="label" htmlFor="pl-name">Nome da playlist</label>
        <input
          id="pl-name"
          className="field"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && ok && onSubmit(name.trim())}
          placeholder="Ex.: Lo-fi de estudo, Instrumentais, Revisão pesada"
        />
      </div>
    </Modal>
  );
}

function AddYoutubeModal({ playlistId, onClose }: { playlistId: string; onClose: () => void }) {
  const [raw, setRaw] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const ids = [...new Set(
    raw
      .split(/\r?\n/)
      .map((line) => extractYoutubeId(line))
      .filter((x): x is string => Boolean(x)),
  )];

  const save = async (close: () => void) => {
    if (!ids.length || busy) return;
    setBusy(true);
    const tracks: Omit<PlaylistTrack, 'id'>[] = [];
    for (const id of ids) {
      let title = ids.length === 1 && customTitle.trim() ? customTitle.trim() : '';
      if (!title) {
        const meta = await bridge.youtubeMeta(id);
        title = meta || `Vídeo ${id}`;
      }
      tracks.push({
        kind: 'youtube',
        title,
        source: id,
        url: `https://www.youtube.com/watch?v=${id}`,
      });
    }
    const st = useStore.getState();
    st.addPlaylistTracks(playlistId, tracks);
    st.notify(tracks.length === 1 ? 'Vídeo adicionado à playlist.' : `${tracks.length} vídeos adicionados à playlist.`);
    setBusy(false);
    close();
  };

  return (
    <Modal
      title="Adicionar vídeos do YouTube"
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!ids.length || busy} onClick={() => save(close)}>
            {busy ? 'Buscando títulos…' : ids.length > 1 ? `Adicionar ${ids.length} vídeos` : 'Adicionar vídeo'}
          </button>
        </>
      )}
    >
      {(close) => (
        <>
          <div>
            <label className="label" htmlFor="yt-links">Link(s) do YouTube</label>
            <textarea
              id="yt-links"
              className="field"
              rows={4}
              autoFocus
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              placeholder={'Cole um ou mais links (um por linha)\nhttps://www.youtube.com/watch?v=...\nhttps://youtu.be/...'}
            />
            <p className="hint">
              {ids.length > 0
                ? `${ids.length} ${ids.length === 1 ? 'vídeo reconhecido' : 'vídeos reconhecidos'}. O título é preenchido automaticamente.`
                : 'Aceita links do YouTube, YouTube Music, youtu.be e Shorts.'}
            </p>
          </div>
          {ids.length <= 1 && (
            <div>
              <label className="label" htmlFor="yt-title">Título personalizado (opcional)</label>
              <input
                id="yt-title"
                className="field"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && ids.length > 0 && save(close)}
                placeholder="Deixe vazio para usar o título do YouTube"
              />
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

function AddStation({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [genre, setGenre] = useState('Minhas rádios');
  const parsedUrl = (() => {
    const raw = url.trim();
    if (!raw) return null;
    try {
      const u = new URL(raw);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
    } catch {
      return null;
    }
  })();
  const ok = Boolean(name.trim() && parsedUrl);
  const save = (close: () => void) => {
    if (!ok || !parsedUrl) return;
    useStore.getState().addStation({ name: name.trim(), urls: [parsedUrl.href], genre: genre.trim() || 'Minhas rádios', description: parsedUrl.hostname });
    close();
  };
  return (
    <Modal title="Adicionar rádio" onClose={onClose} footer={(close) => <><button className="btn ghost" onClick={close}>Cancelar</button><button className="btn primary" disabled={!ok} onClick={() => save(close)}>Adicionar rádio</button></>}>
      <div><label className="label" htmlFor="rn">Nome</label><input id="rn" className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Rádio Cultura FM" /></div>
      <div>
        <label className="label" htmlFor="ru">Endereço do stream</label>
        <input id="ru" className="field" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/stream.mp3" />
        <p className="hint">Use o link direto do áudio (MP3 ou AAC), não a página da rádio. Para vídeos do YouTube, use a aba Playlists.</p>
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

