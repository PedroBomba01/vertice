import { useEffect, useRef } from 'react';
import { Minimize2, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { useDelayedUnmount } from '../lib/motion';

export default function PlaylistHost() {
  const sound = useStore((s) => s.sound);
  const playlists = useStore((s) => s.data.playlists) || [];
  const { toggleTrackPlay, nextTrack, prevTrack, stopTrack, setShowVideo, notify } = useStore.getState();

  const playlist = playlists.find((p) => p.id === sound.playlistId) || null;
  const track = playlist?.tracks.find((t) => t.id === sound.trackId) || null;
  const validYt = !!(track && track.kind === 'youtube' && /^[a-zA-Z0-9_-]{11}$/.test(track.source));

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const wvRef = useRef<any>(null);
  const wvReadyRef = useRef(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const endedLockRef = useRef<string | null>(null);

  const volRef = useRef(sound.radioVolume);
  volRef.current = sound.radioVolume;
  const playingRef = useRef(sound.trackPlaying);
  playingRef.current = sound.trackPlaying;
  const repeatRef = useRef(sound.trackRepeat);
  repeatRef.current = sound.trackRepeat;

  /* ---------- Áudio local ---------- */
  useEffect(() => {
    const clearAudio = () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };

    if (!track || track.kind !== 'local') {
      clearAudio();
      return;
    }

    let cancelled = false;
    (async () => {
      const r = await bridge.audioRead(track.source);
      if (cancelled) return;
      if (!r.ok) {
        notify(r.error || `Não foi possível abrir "${track.title}".`);
        stopTrack();
        return;
      }
      clearAudio();
      const url = URL.createObjectURL(new Blob([r.data as unknown as BlobPart], { type: r.mime || 'audio/mpeg' }));
      blobUrlRef.current = url;
      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const a = audioRef.current;
      a.src = url;
      a.volume = volRef.current;
      a.onended = () => {
        if (repeatRef.current === 'one') {
          a.currentTime = 0;
          a.play().catch(() => {});
        } else {
          useStore.getState().nextTrack(true);
        }
      };
      if (playingRef.current) {
        a.play().catch(() => {});
      }
    })();

    return () => {
      cancelled = true;
      clearAudio();
    };
  }, [track?.id, track?.kind, track?.source]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a || !track || track.kind !== 'local' || !blobUrlRef.current) return;
    if (sound.trackPlaying) a.play().catch(() => {});
    else a.pause();
  }, [sound.trackPlaying, track?.id, track?.kind]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = sound.radioVolume;
  }, [sound.radioVolume]);

  /* ---------- YouTube no Electron (<webview>) ---------- */
  useEffect(() => {
    if (!bridge.native || !validYt || !track) {
      wvReadyRef.current = false;
      return;
    }
    const el = wvRef.current;
    if (!el) return;
    wvReadyRef.current = false;
    endedLockRef.current = null;
    let t1: ReturnType<typeof setTimeout> | null = null;
    let t2: ReturnType<typeof setTimeout> | null = null;

    const applyState = () => {
      if (!wvReadyRef.current) return;
      const vol = Math.max(0, Math.min(1, volRef.current));
      const shouldPlay = playingRef.current;
      el.executeJavaScript(`(() => {
        const v = document.querySelector('video');
        if (!v) return;
        v.muted = false;
        v.volume = ${vol};
        if (${shouldPlay} && v.paused && !v.ended) v.play().catch(() => {});
        if (!${shouldPlay} && !v.paused) v.pause();
      })()`, true).catch(() => {});
    };

    const onReady = () => {
      wvReadyRef.current = true;
      applyState();
      if (t1) clearTimeout(t1);
      if (t2) clearTimeout(t2);
      t1 = setTimeout(applyState, 900);
      t2 = setTimeout(applyState, 2200);
    };

    el.addEventListener('dom-ready', onReady);

    const poll = setInterval(() => {
      if (!wvReadyRef.current) return;
      const vol = Math.max(0, Math.min(1, volRef.current));
      el.executeJavaScript(`(() => {
        const v = document.querySelector('video');
        if (!v) return null;
        if (Math.abs(v.volume - ${vol}) > 0.02) v.volume = ${vol};
        const isAd = !!document.querySelector('.ad-showing');
        return { ended: !isAd && v.ended && v.duration > 0, paused: v.paused };
      })()`, true).then((res: any) => {
        if (!res) return;
        if (res.ended && endedLockRef.current !== track.id) {
          if (repeatRef.current === 'one') {
            el.executeJavaScript(`(() => { const v = document.querySelector('video'); if (v) { v.currentTime = 0; v.play().catch(() => {}); } })()`, true).catch(() => {});
          } else {
            endedLockRef.current = track.id;
            useStore.getState().nextTrack(true);
          }
        }
      }).catch(() => {});
    }, 1200);

    return () => {
      clearInterval(poll);
      if (t1) clearTimeout(t1);
      if (t2) clearTimeout(t2);
      el.removeEventListener('dom-ready', onReady);
      wvReadyRef.current = false;
    };
  }, [track?.id, validYt]);

  // Sincroniza play/pause e volume com <webview>
  useEffect(() => {
    if (!bridge.native || !validYt || !wvReadyRef.current) return;
    const el = wvRef.current;
    if (!el) return;
    const vol = Math.max(0, Math.min(1, sound.radioVolume));
    el.executeJavaScript(`(() => {
      const v = document.querySelector('video');
      if (!v) return;
      v.muted = false;
      v.volume = ${vol};
      if (${sound.trackPlaying}) {
        if (v.ended) v.currentTime = 0;
        if (v.paused) v.play().catch(() => {});
      } else if (!v.paused) {
        v.pause();
      }
    })()`, true).catch(() => {});
  }, [sound.trackPlaying, sound.radioVolume, track?.id, track?.kind]);

  /* ---------- YouTube na prévia web (<iframe>) ---------- */
  useEffect(() => {
    if (bridge.native || !validYt) return;
    const post = (func: string, args: any[] = []) => {
      iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube.com');
    };
    const t = setTimeout(() => {
      post('setVolume', [Math.round(sound.radioVolume * 100)]);
      post(sound.trackPlaying ? 'playVideo' : 'pauseVideo');
    }, 300);
    return () => clearTimeout(t);
  }, [sound.trackPlaying, sound.radioVolume, track?.id, validYt]);

  useEffect(() => {
    if (bridge.native || !validYt) return;
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== 'https://www.youtube.com' && e.origin !== 'https://www.youtube-nocookie.com') return;
      if (typeof e.data !== 'string' || !e.data.includes('infoDelivery')) return;
      try {
        const d = JSON.parse(e.data);
        if (d?.event === 'infoDelivery' && d?.info?.playerState === 0) {
          if (repeatRef.current === 'one') {
            iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'seekTo', args: [0, true] }), 'https://www.youtube.com');
            iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), 'https://www.youtube.com');
          } else {
            useStore.getState().nextTrack(true);
          }
        }
      } catch {}
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [track?.id, validYt]);

  const { rendered: activeTrack, closing } = useDelayedUnmount(validYt && track ? track : null, 215);

  if (!activeTrack) return null;

  const visible = Boolean(sound.showVideo && !closing && validYt && track);

  return (
    <div className={`yt-float${visible ? ' visible' : ''}`} aria-hidden={!visible}>
      <div className="yt-float-bar">
        <span className="yt-float-title" title={activeTrack.title}>{activeTrack.title}</span>
        <button className="icon-btn sm" onClick={prevTrack} aria-label="Anterior"><SkipBack size={13} /></button>
        <button className="icon-btn sm" onClick={toggleTrackPlay} aria-label={sound.trackPlaying ? 'Pausar' : 'Tocar'}>
          {sound.trackPlaying ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button className="icon-btn sm" onClick={() => nextTrack()} aria-label="Próxima"><SkipForward size={13} /></button>
        <button className="icon-btn sm" onClick={() => setShowVideo(false)} aria-label="Ocultar vídeo (mantém áudio)" title="Ocultar vídeo (continua tocando)"><Minimize2 size={13} /></button>
        <button className="icon-btn sm" onClick={stopTrack} aria-label="Fechar player" title="Parar e fechar"><X size={13} /></button>
      </div>
      <div className="yt-float-stage">
        {!closing && (
          bridge.native ? (
            <webview
              key={activeTrack.id}
              ref={wvRef}
              className="yt-webview"
              src={`https://www.youtube.com/watch?v=${activeTrack.source}`}
              partition="persist:vertice-web"
            />
          ) : (
            <iframe
              key={activeTrack.id}
              ref={iframeRef}
              className="yt-webview"
              src={`https://www.youtube.com/embed/${activeTrack.source}?autoplay=1&enablejsapi=1&rel=0&playsinline=1`}
              allow="autoplay; encrypted-media"
              title={activeTrack.title}
            />
          )
        )}
      </div>
    </div>
  );
}
