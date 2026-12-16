import type { Ink, Subject, Topic } from './types';

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const INKS: { id: Ink; name: string; hex: string }[] = [
  { id: 'amarelo', name: 'Amarelo', hex: '#FFD34D' },
  { id: 'laranja', name: 'Laranja', hex: '#FF9A52' },
  { id: 'vermelho', name: 'Vermelho', hex: '#FF7466' },
  { id: 'rosa', name: 'Rosa', hex: '#F59BC0' },
  { id: 'verde', name: 'Verde', hex: '#7FE0A0' },
  { id: 'azul', name: 'Azul', hex: '#86C8F5' },
  { id: 'lilas', name: 'Lilás', hex: '#BCA6F5' },
  { id: 'menta', name: 'Menta', hex: '#7FE3D6' },
  { id: 'giz', name: 'Giz', hex: '#D9D9D9' },
];
export const inkHex = (ink?: Ink) => INKS.find((i) => i.id === ink)?.hex ?? '#D9D9D9';
export const nextInk = (used: Ink[]): Ink => {
  const free = INKS.find((i) => !used.includes(i.id));
  return free ? free.id : INKS[used.length % INKS.length].id;
};

/* ---------- datas ---------- */
export const dayKey = (d: Date | number = new Date()) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
export const todayKey = (d?: Date | number) => dayKey(d);
export const addDays = (key: string, n: number) => {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n));
};
const parseKey = (key: string) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
export const diffDays = (a: string, b: string) => Math.round((parseKey(a).getTime() - parseKey(b).getTime()) / 86400000);

const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const WDL = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MOL = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const weekdayShort = (key: string) => WD[parseKey(key).getDay()];
export const longDate = (d = new Date()) => `${WDL[d.getDay()]}, ${d.getDate()} de ${MOL[d.getMonth()]}`;
export const shortDate = (key: string) => { const d = parseKey(key); return `${d.getDate()} ${MO[d.getMonth()]}`; };
export const relDay = (key: string) => {
  const t = todayKey();
  const n = diffDays(key, t);
  if (n === 0) return 'Hoje';
  if (n === 1) return 'Amanhã';
  if (n === -1) return 'Ontem';
  if (n > 1 && n < 7) return WDL[parseKey(key).getDay()].replace('-feira', '');
  return shortDate(key);
};
export const greeting = () => {
  const h = new Date().getHours();
  if (h < 5) return 'Boa madrugada';
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
};

/* ---------- formatação ---------- */
export const fmtMinutes = (m: number) => {
  m = Math.round(m);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${String(r).padStart(2, '0')}` : `${h}h`;
};
export const fmtClock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
export const fmtStopwatch = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};
export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

export const todayStudyColor = (minutes: number) => {
  if (minutes < 60) return 'var(--red)';
  if (minutes < 120) return 'var(--fire)';
  if (minutes < 180) return 'var(--amber)';
  return 'var(--go)';
};

export const weekStudyColor = (minutes: number) => {
  if (minutes < 480) return 'var(--red)';
  if (minutes < 960) return 'var(--fire)';
  if (minutes <= 1440) return 'var(--amber)';
  return 'var(--go)';
};

export const subjectPctColor = (p: number) => {
  if (p <= 20) return 'var(--red)';
  if (p <= 50) return 'var(--fire)';
  if (p < 75) return 'var(--amber)';
  return 'var(--go)';
};

/* ---------- edital ---------- */
export const subjectStats = (s: Subject) => {
  const total = s.topics.length;
  const done = s.topics.filter((t) => t.done).length;
  return { total, done, progress: total ? done / total : 0 };
};

// Importa texto colado do edital. Linhas com "# " criam matérias;
// numeração (1., 1.1, 1.1.1) define o nível e é removida do título.
export function parseEdital(text: string): { subject?: string; topics: { title: string; level: number }[] }[] {
  const blocks: { subject?: string; topics: { title: string; level: number }[] }[] = [];
  let cur: { subject?: string; topics: { title: string; level: number }[] } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      cur = { subject: line.replace(/^#+\s*/, '').trim(), topics: [] };
      blocks.push(cur);
      continue;
    }
    if (!cur) { cur = { topics: [] }; blocks.push(cur); }
    // Quebra "1 Tópico. 2 Outro." em vários itens quando vier tudo numa linha
    const parts = line.split(/(?<=[.;])\s+(?=\d+(?:\.\d+)*\.?\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/);
    for (const p of parts) {
      const m = p.match(/^(\d+(?:\.\d+)*)[.)\-–]?\s+(.*)$/);
      let level = 0, title = p;
      if (m) { level = Math.min(2, m[1].split('.').filter(Boolean).length - 1); title = m[2]; }
      else if (/^[-•*–]\s+/.test(p)) { level = 1; title = p.replace(/^[-•*–]\s+/, ''); }
      else if (/^[a-z]\)\s+/i.test(p)) { level = 1; title = p.replace(/^[a-z]\)\s+/i, ''); }
      title = title.replace(/[;.]\s*$/, '').trim();
      if (title) cur.topics.push({ title, level });
    }
  }
  return blocks;
}

export const newTopic = (title: string, level = 0): Topic => ({
  id: uid(), title, level, done: false, notes: '',
});

export const hostOf = (url: string) => {
  try { return new URL(/^https?:/i.test(url) ? url : 'https://' + url).hostname.replace(/^www\./, ''); } catch { return url; }
};
export const siteName = (url: string) => {
  const h = hostOf(url).split('.');
  const core = h.length > 2 && h[0].length <= 3 ? h[1] : h[0];
  return core.charAt(0).toUpperCase() + core.slice(1);
};
export const googleSearchUrl = (text: string) =>
  'https://www.google.com/search?q=' + encodeURIComponent(text.trim());

export const fmtSeconds = (sec: number): string => {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};

export function parseYoutubeVideoId(input: string): string | null {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\/+/, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const m = /^\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})/.exec(u.pathname);
      if (m) return m[1];
    }
  } catch {}
  return null;
}

export function parseYoutubePlaylistId(input: string): string | null {
  const raw = String(input || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
      const list = u.searchParams.get('list');
      if (list && /^[a-zA-Z0-9_-]{10,}$/.test(list)) return list;
    }
  } catch {}
  return null;
}

export function parseJsonFromAiResponse(raw: string): any | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {}
  const codeBlock = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (codeBlock && codeBlock[1]) {
    try {
      return JSON.parse(codeBlock[1].trim());
    } catch {}
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {}
  }
  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    try {
      return JSON.parse(trimmed.slice(firstBracket, lastBracket + 1));
    } catch {}
  }
  return null;
}

