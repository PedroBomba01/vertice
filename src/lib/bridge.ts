// Ponte com o Electron. No navegador (prévia), cai para localStorage
// e simula as ações do sistema.

type Found = { path: string; name: string; icon: string | null };
export interface UpdateState { state: 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'error' | 'disabled'; version: string | null; notes: string; progress: number; error: string | null; current: string; enabled?: boolean; checkedAt: number }
export interface TimerOverlayState { running: boolean; enabled: boolean; clock: string; progress: number; mode: 'focus' | 'short' | 'long'; label: string; theme: 'dark' | 'light'; lastMinute: boolean }

export interface Bridge {
  native: boolean;
  platform: string;
  load(): Promise<any | null>;
  save(data: any): Promise<boolean>;
  saveSync(data: any): boolean;
  onDownload(fn: (p: { ok: boolean; path: string; name: string; pdf: boolean }) => void): (() => void) | void;
  openDataFolder(): Promise<string>;
  exportBackup(json: string): Promise<boolean>;
  importBackup(): Promise<string | null>;
  open(kind: string, target: string): Promise<{ ok: boolean; error?: string }>;
  pickApp(): Promise<Found | null>;
  pickFile(folder: boolean): Promise<Found | null>;
  pickImage(): Promise<string | null>;
  favicon(url: string): Promise<string | null>;
  detectApps(): Promise<Found[]>;
  iconFor?(p: string): Promise<string | null>;
  notify(title: string, body: string): Promise<boolean>;
  external(url: string): Promise<boolean>;
  pdfPick(): Promise<{ path: string; name: string }[]>;
  pdfRead(p: string): Promise<{ ok: true; data: Uint8Array; mtime: number } | { ok: false; error: string }>;
  pdfExists(p: string): Promise<boolean>;
  pdfNotesGet(p: string): Promise<any[] | null>;
  pdfNotesSet(p: string, notes: any[]): Promise<boolean>;
  pdfNotesSetSync(p: string, notes: any[]): boolean;
  pdfSave(o: { path: string; data: Uint8Array; mode: 'overwrite' | 'copy' }): Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
  pdfReveal(p: string): Promise<boolean>;
  pdfFromDrop(f: File): Promise<string | null>;
  audioPick(): Promise<{ path: string; name: string }[]>;
  audioRead(p: string): Promise<{ ok: true; data: Uint8Array; mime: string } | { ok: false; error: string }>;
  youtubeMeta(videoId: string): Promise<string | null>;
  newsPci(region: string): Promise<{ ok: true; items: { id?: string; url: string; title: string; date?: string; image?: string }[]; fetchedAt: number } | { ok: false; error: string }>;
  updateCheck(): Promise<boolean>;
  updateGet(): Promise<UpdateState>;
  updateInstall(): Promise<boolean>;
  onUpdate(fn: (s: UpdateState) => void): (() => void) | void;
  clearWebData(): Promise<boolean>;
  onWebOpen(fn: (p: { url: string; background: boolean }) => void): (() => void) | void;
  onWebKey(fn: (k: string) => void): (() => void) | void;
  setTheme?(theme: 'dark' | 'light'): Promise<boolean>;
  timerSync?(state: TimerOverlayState): void;
  onTimerAction?(fn: (action: 'pause') => void): (() => void) | void;
}

const w = window as any;
const KEY = 'vertice-data';

function pickLocalFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}
function readAsDataURL(f: File): Promise<string> {
  return new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(f); });
}

// Na prévia, PDFs e áudios abertos ficam só na memória desta aba
const memPdfs = new Map<string, Uint8Array>();
const memAudio = new Map<string, { data: Uint8Array; mime: string }>();
async function keepFile(f: File) {
  const key = `web:${f.name}:${f.size}`;
  memPdfs.set(key, new Uint8Array(await f.arrayBuffer()));
  return key;
}
async function keepAudio(f: File) {
  const key = `webaudio:${f.name}:${f.size}`;
  memAudio.set(key, { data: new Uint8Array(await f.arrayBuffer()), mime: f.type || 'audio/mpeg' });
  return key;
}
function pickLocalFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.onchange = () => resolve([...(input.files || [])]);
    input.click();
  });
}

const web: Bridge = {
  native: false,
  platform: 'web',
  async load() { try { const s = localStorage.getItem(KEY); return s ? JSON.parse(s) : null; } catch { return null; } },
  async save(data) { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {} return true; },
  saveSync(data) { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {} return true; },
  onDownload() { return () => {}; },
  async openDataFolder() { return 'localStorage'; },
  async exportBackup(json) {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `vertice-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },
  async importBackup() { const f = await pickLocalFile('.json'); return f ? await f.text() : null; },
  async open(kind, target) {
    if (kind === 'site') { window.open(/^https?:/i.test(target) ? target : 'https://' + target, '_blank'); return { ok: true }; }
    return { ok: false, error: 'Na prévia do navegador não dá para abrir programas. No app instalado, este atalho abre direto.' };
  },
  async pickApp() { return null; },
  async pickFile() { return null; },
  async pickImage() { const f = await pickLocalFile('image/*'); return f ? await readAsDataURL(f) : null; },
  async favicon(url) {
    try { const u = new URL(/^https?:/i.test(url) ? url : 'https://' + url); return `https://www.google.com/s2/favicons?domain=${u.hostname}&sz=128`; } catch { return null; }
  },
  async detectApps() { return []; },
  async iconFor() { return null; },
  async notify(title, body) {
    try {
      if ('Notification' in window) {
        if (Notification.permission === 'default') await Notification.requestPermission();
        if (Notification.permission === 'granted') new Notification(title, { body });
      }
    } catch {}
    return true;
  },
  async external(url) { window.open(url, '_blank'); return true; },
  async clearWebData() { return true; },
  async updateCheck() { return false; },
  async updateGet() { return { state: 'disabled', version: null, notes: '', progress: 0, error: null, current: 'prévia', enabled: false, checkedAt: 0 }; },
  async updateInstall() { return false; },
  onUpdate() { return () => {}; },
  async newsPci() { return { ok: false, error: 'web' }; },
  async pdfPick() {
    const f = await pickLocalFile('application/pdf,.pdf');
    if (!f) return [];
    return [{ path: await keepFile(f), name: f.name.replace(/\.pdf$/i, '') }];
  },
  async pdfRead(p) {
    const d = memPdfs.get(p);
    return d ? { ok: true, data: d.slice(), mtime: 0 } : { ok: false, error: 'Na prévia, abra o PDF de novo pelo botão Abrir PDF.' };
  },
  async pdfExists(p) { return memPdfs.has(p); },
  async pdfNotesGet(p) { try { return JSON.parse(localStorage.getItem('vertice-pdf:' + p) || 'null'); } catch { return null; } },
  async pdfNotesSet(p, n) { try { localStorage.setItem('vertice-pdf:' + p, JSON.stringify(n)); } catch {} return true; },
  pdfNotesSetSync(p, n) { try { localStorage.setItem('vertice-pdf:' + p, JSON.stringify(n)); } catch {} return true; },
  async pdfSave() { return { ok: false, error: 'Na prévia não dá para gravar arquivos. No app instalado, as marcações vão para o PDF.' }; },
  async pdfReveal() { return false; },
  async pdfFromDrop(f) { return f.name.toLowerCase().endsWith('.pdf') ? keepFile(f) : null; },
  async audioPick() {
    const files = await pickLocalFiles('audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac,.opus,.webm');
    const out: { path: string; name: string }[] = [];
    for (const f of files) {
      out.push({ path: await keepAudio(f), name: f.name.replace(/\.[^.]+$/, '') });
    }
    return out;
  },
  async audioRead(p) {
    const d = memAudio.get(p);
    return d ? { ok: true, data: d.data.slice(), mime: d.mime } : { ok: false, error: 'Na prévia, selecione o arquivo de áudio novamente.' };
  },
  async youtubeMeta(videoId) {
    try {
      const r = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}`);
      if (!r.ok) return null;
      const j = await r.json();
      return typeof j?.title === 'string' && j.title.trim() ? j.title.trim() : null;
    } catch { return null; }
  },
  onWebOpen() { return () => {}; },
  onWebKey() { return () => {}; },
  async setTheme() { return true; },
  timerSync() {},
  onTimerAction() { return () => {}; },
};

export const bridge: Bridge = w.vertice
  ? { native: true, ...w.vertice, async pdfFromDrop(f: File) { const p = w.vertice.pathForFile(f); return p && p.toLowerCase().endsWith('.pdf') ? p : null; } }
  : web;
