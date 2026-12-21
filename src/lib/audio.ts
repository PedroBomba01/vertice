import type { Station } from './types';

export const STATIONS: Station[] = [
  {
    id: 'veniceclassic',
    name: 'Venice Classic Radio',
    genre: 'Clássica',
    description: 'Clássica contínua, 100% música sem locução',
    urls: [
      'https://uk2.streamingpulse.com/ssl/vcr1',
      'https://de2.streamingpulse.com/ssl/vcr1',
      'https://uk2.streamingpulse.com/ssl/vcr2',
    ],
  },
  {
    id: 'classiqueplus',
    name: 'France Musique Classique',
    genre: 'Clássica',
    description: 'Grandes obras clássicas, sem locução',
    urls: [
      'https://icecast.radiofrance.fr/francemusiqueclassiqueplus-midfi.mp3',
      'https://icecast.radiofrance.fr/francemusiqueclassiqueplus-hifi.aac',
    ],
  },
  {
    id: 'baroque',
    name: 'France Musique La Baroque',
    genre: 'Clássica',
    description: 'Música barroca contínua, sem locução',
    urls: [
      'https://icecast.radiofrance.fr/francemusiquebaroque-midfi.mp3',
      'https://icecast.radiofrance.fr/francemusiquebaroque-hifi.aac',
    ],
  },
  {
    id: 'yourclassicalrelax',
    name: 'YourClassical Relax',
    genre: 'Clássica',
    description: 'Clássica calma e contínua para foco',
    urls: [
      'https://relax.stream.publicradio.org/relax.mp3',
      'https://relax.stream.publicradio.org/relax.aac',
    ],
  },
  {
    id: 'peacefulpiano',
    name: 'Peaceful Piano',
    genre: 'Clássica',
    description: 'Piano clássico suave para leitura e foco',
    urls: [
      'https://peacefulpiano.stream.publicradio.org/peacefulpiano.mp3',
      'https://peacefulpiano.stream.publicradio.org/peacefulpiano.aac',
    ],
  },
  {
    id: 'fluxfmchillhop',
    name: 'FluxFM Chillhop',
    genre: 'Lo-fi',
    description: 'Beats chillhop e lo-fi contínuos',
    urls: [
      'https://streams.fluxfm.de/Chillhop/mp3-320/streams.fluxfm.de/',
      'https://streams.fluxfm.de/Chillhop/mp3-128/streams.fluxfm.de/',
    ],
  },
  {
    id: 'reyfmlofi',
    name: 'REYFM Lo-Fi',
    genre: 'Lo-fi',
    description: 'Lo-fi instrumental para estudar',
    urls: [
      'https://listen.reyfm.de/lofi_320kbps.mp3',
      'https://listen.reyfm.de/lofi_192kbps.mp3',
    ],
  },
  {
    id: 'hunterlofi',
    name: 'Hunter.FM Lo-Fi',
    genre: 'Lo-fi',
    description: 'Batidas lo-fi suaves, 24h',
    urls: [
      'https://live.hunter.fm/lofi_high',
      'https://live.hunter.fm/lofi_normal',
    ],
  },
  {
    id: 'huntergospel',
    name: 'Hunter.FM Gospel',
    genre: 'Gospel',
    description: 'Louvores em português, sem locução',
    urls: [
      'https://live.hunter.fm/gospel_high',
      'https://live.hunter.fm/gospel_normal',
    ],
  },
  {
    id: 'mgtgospel',
    name: 'MGT Gospel',
    genre: 'Gospel',
    description: 'Louvor e adoração contínuos, sem locução',
    urls: [
      'https://cast.mgtradio.net/radio/8040/aac',
      'https://cast.mgtradio.net/radio/8040/mp3',
    ],
  },
  {
    id: 'teomidiainstr',
    name: 'Teomidia Instrumental',
    genre: 'Gospel',
    description: 'Louvores instrumentais para foco',
    urls: [
      'https://usa3.fastcast4u.com/proxy/teomidiainstr?mp=/1',
    ],
  },
  {
    id: 'rsj',
    name: 'Swiss Jazz',
    genre: 'Jazz',
    description: 'Jazz clássico, sem locução',
    urls: ['https://stream.srg-ssr.ch/srgssr/rsj/mp3/128', 'https://stream.srg-ssr.ch/m/rsj/mp3_128'],
  },
  {
    id: 'fipjazz',
    name: 'FIP Jazz',
    genre: 'Jazz',
    description: 'Jazz moderno e instrumental, sem locução',
    urls: [
      'https://icecast.radiofrance.fr/fipjazz-midfi.mp3',
      'https://icecast.radiofrance.fr/fipjazz-hifi.aac',
    ],
  },
];

export function getVisibleStations(customStations: Station[] = [], hiddenIds: string[] = []): Station[] {
  const hidden = new Set(hiddenIds || []);
  return [
    ...STATIONS.filter((s) => !hidden.has(s.id)),
    ...(customStations || []),
  ];
}

export type AmbientId = 'chuva' | 'mar' | 'lareira' | 'marrom' | 'rosa' | 'branco';
export const AMBIENTS: { id: AmbientId; name: string; description: string }[] = [
  { id: 'chuva', name: 'Chuva', description: 'Chuva constante na janela' },
  { id: 'mar', name: 'Mar', description: 'Ondas lentas' },
  { id: 'lareira', name: 'Lareira', description: 'Estalos de madeira' },
  { id: 'marrom', name: 'Ruído marrom', description: 'Grave e encorpado' },
  { id: 'rosa', name: 'Ruído rosa', description: 'Equilibrado, bom para foco' },
  { id: 'branco', name: 'Ruído branco', description: 'Agudo, mascara conversas' },
];

/* ---------------- rádio ---------------- */
type RadioStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';
let audio: HTMLAudioElement | null = null;
let radioListener: (s: RadioStatus) => void = () => {};
let currentUrls: string[] = [];
let urlIndex = 0;
let playSeq = 0;
let attemptSeq = 0;

function clampVolume(v: number): number {
  if (!Number.isFinite(v)) return 0.5;
  return Math.max(0, Math.min(1, v));
}

export function onRadioStatus(fn: (s: RadioStatus) => void) { radioListener = fn; }

function tryNextUrl(seq: number, attempt: number) {
  if (seq !== playSeq || attempt !== attemptSeq || !audio || !currentUrls.length) return;
  urlIndex++;
  if (urlIndex < currentUrls.length) {
    const nextAttempt = ++attemptSeq;
    audio.src = currentUrls[urlIndex];
    audio.play().catch(() => tryNextUrl(seq, nextAttempt));
  } else {
    radioListener('error');
  }
}

function ensureAudio() {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'none';
  (audio as any).referrerPolicy = 'no-referrer';
  audio.setAttribute('referrerpolicy', 'no-referrer');
  audio.addEventListener('playing', () => { if (currentUrls.length) radioListener('playing'); });
  audio.addEventListener('waiting', () => { if (currentUrls.length) radioListener('loading'); });
  audio.addEventListener('error', () => { if (currentUrls.length) tryNextUrl(playSeq, attemptSeq); });
  return audio;
}

export function playRadio(urls: string[], volume: number) {
  if (!urls.length) {
    radioListener('error');
    return;
  }
  const a = ensureAudio();
  const seq = ++playSeq;
  const attempt = ++attemptSeq;
  currentUrls = urls; urlIndex = 0;
  a.src = urls[0];
  a.volume = clampVolume(volume);
  radioListener('loading');
  a.play().catch(() => tryNextUrl(seq, attempt));
}
export function pauseRadio() {
  if (!audio) return;
  playSeq++;
  attemptSeq++;
  currentUrls = [];
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  radioListener('paused');
}
export function stopRadio() {
  if (!audio) return;
  playSeq++;
  attemptSeq++;
  currentUrls = [];
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  radioListener('idle');
}
export function setRadioVolume(v: number) { if (audio) audio.volume = clampVolume(v); }

/* ---------------- ambientes gerados ---------------- */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
const layers: Partial<Record<AmbientId, { src: AudioBufferSourceNode; gain: GainNode }>> = {};
const buffers: Partial<Record<AmbientId, AudioBuffer>> = {};

function ac() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 1;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function makeBuffer(id: AmbientId): AudioBuffer {
  const c = ac();
  const sr = c.sampleRate;
  const secs = id === 'mar' ? 16 : id === 'lareira' ? 12 : 6;
  const len = sr * secs;
  const buf = c.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    // ruído base
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (id === 'branco') d[i] = w * 0.35;
      else if (id === 'marrom' || id === 'mar' || id === 'lareira') {
        last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2;
      } else {
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.09; b6 = w * 0.115926;
      }
    }
    if (id === 'mar') {
      // ondas: envelope lento, período de 8 s, sem emenda no loop
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const s = Math.sin((Math.PI * t) / 8 + ch * 0.4);
        d[i] *= 0.25 + 0.95 * Math.pow(Math.abs(s), 2.2);
      }
    }
    if (id === 'chuva') {
      // gotas: estalos curtos e brilhantes espalhados
      const drops = secs * 260;
      for (let k = 0; k < drops; k++) {
        const at = Math.floor(Math.random() * len);
        const amp = 0.08 + Math.random() * 0.22;
        const dur = Math.floor(sr * (0.002 + Math.random() * 0.006));
        for (let j = 0; j < dur; j++) {
          const idx = (at + j) % len;
          d[idx] += (Math.random() * 2 - 1) * amp * Math.exp((-6 * j) / dur);
        }
      }
    }
    if (id === 'lareira') {
      for (let i = 0; i < len; i++) d[i] *= 0.55;
      const cracks = secs * (14 + Math.random() * 6);
      for (let k = 0; k < cracks; k++) {
        const at = Math.floor(Math.random() * len);
        const amp = 0.2 + Math.random() * 0.6;
        const dur = Math.floor(sr * (0.001 + Math.random() * 0.012));
        for (let j = 0; j < dur; j++) d[(at + j) % len] += (Math.random() * 2 - 1) * amp * Math.exp((-5 * j) / dur);
      }
    }
    // suaviza a emenda do loop
    const fade = Math.floor(sr * 0.05);
    for (let i = 0; i < fade; i++) {
      const a = i / fade;
      d[i] = d[i] * a + d[len - fade + i] * (1 - a);
    }
  }
  return buf;
}

export function setAmbient(id: AmbientId, volume: number) {
  const c = ac();
  const existing = layers[id];
  if (volume <= 0.001) {
    if (existing) {
      existing.gain.gain.setTargetAtTime(0, c.currentTime, 0.15);
      const src = existing.src;
      setTimeout(() => { try { src.stop(); } catch {} }, 700);
      delete layers[id];
    }
    return;
  }
  if (existing) { existing.gain.gain.setTargetAtTime(volume * 0.9, c.currentTime, 0.08); return; }
  const buf = buffers[id] ?? (buffers[id] = makeBuffer(id));
  const src = c.createBufferSource();
  src.buffer = buf; src.loop = true;
  const gain = c.createGain();
  gain.gain.value = 0;
  let node: AudioNode = src;
  if (id === 'chuva' || id === 'mar') {
    const f = c.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = id === 'mar' ? 900 : 6500;
    src.connect(f); node = f;
  }
  node.connect(gain); gain.connect(master!);
  src.start();
  gain.gain.setTargetAtTime(volume * 0.9, c.currentTime, 0.25);
  layers[id] = { src, gain };
}

export function chime() {
  const c = ac();
  const t = c.currentTime;
  [[880, 0], [1318.5, 0.18], [1760, 0.36]].forEach(([f, dt]) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t + dt);
    g.gain.linearRampToValueAtTime(0.18, t + dt + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 1.4);
    o.connect(g); g.connect(c.destination);
    o.start(t + dt); o.stop(t + dt + 1.5);
  });
}
