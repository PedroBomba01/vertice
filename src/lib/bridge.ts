// Ponte com o Electron. No navegador (prévia), cai para localStorage
// e simula as ações do sistema.

import JSZip from 'jszip';
import { DEMO_SUMMARY_ASSETS } from './demo';
import { restoreLocalPrefs, snapshotLocalPrefs } from './localPrefs';
import { captureRectInBrowser, type CaptureRect } from './snip';
import type { WebKeybindingDescriptor } from './keybindings';
import {
  buildBackupZip,
  unpackBackupZip,
  type BackupPdfNotesEntry,
  type PreparedBackup,
} from './backup';
import type { FlashcardReviewLog } from './types';

export type { BackupPdfNotesEntry, PreparedBackup };

export type DataLoadResult =
  | { status: 'ok'; data: any; attempts?: number }
  | { status: 'missing'; attempts?: number }
  | {
      status: 'recovered';
      data: any;
      backupDate: string;
      backupFile: string;
      backupTimestamp: number;
      error: string;
      reason?: 'missing' | 'read-error';
      attempts?: number;
    }
  | {
      status: 'error';
      error: string;
      attempts?: number;
    };

export interface PowerPausePayload {
  reason: 'suspend' | 'lock-screen';
  at: number;
}

export interface ExportBackupResult {
  ok: boolean;
  canceled?: boolean;
  error?: string;
  skipped?: string[];
}

export type WebKeyPayload = {
  key: string;
  code?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  alt?: boolean;
};
export interface UpdateState { state: 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'error' | 'disabled'; version: string | null; notes: string; progress: number; error: string | null; current: string; enabled?: boolean; checkedAt: number; releaseUrl?: string }
export interface TimerOverlayState { running: boolean; enabled: boolean; clock: string; progress: number; mode: 'focus' | 'short' | 'long'; label: string; theme: 'dark' | 'light'; lastMinute: boolean }
export interface SummaryAssetFile { relPath: string; dataUrl: string }
export interface SummaryImportResult { markdown: string; fileName: string; assets: SummaryAssetFile[] }
export interface SummaryBatchImportItem extends SummaryImportResult { folderName?: string }
export interface SummaryBatchImportResult { sourceName: string; items: SummaryBatchImportItem[] }
export interface WebAskAiPayload { text: string; url?: string; title?: string; fromWebview?: boolean }
export interface WebSearchCardsPayload { text: string; url?: string; title?: string }
export interface WebFlashcardPayload { text?: string; imageDataUrl?: string; url?: string; title?: string }
export interface WebSnipPayload { url?: string; title?: string; target?: 'flashcard' | 'ai' }
export type NativeContextMenuIcon =
  | 'copy'
  | 'cut'
  | 'paste'
  | 'selectAll'
  | 'ai'
  | 'searchCards'
  | 'flashcard'
  | 'snip'
  | 'image'
  | 'search'
  | 'external'
  | 'newTab'
  | 'link'
  | 'back'
  | 'forward'
  | 'reload';
export type NativeContextMenuItem =
  | {
      id: string;
      label: string;
      icon?: NativeContextMenuIcon;
      tone?: 'fire' | 'amber' | 'water' | 'go';
      shortcut?: string;
      disabled?: boolean;
    }
  | 'sep';
export interface NativeContextMenuPayload {
  menuId: number;
  x: number;
  y: number;
  items: NativeContextMenuItem[];
}
export interface AiExplainTurn { role: 'user' | 'model'; text: string; images?: string[] }
export interface AiExplainRequest {
  excerpt: string;
  question?: string;
  images?: string[];
  pageTitle?: string;
  pageUrl?: string;
  history?: AiExplainTurn[];
}
export type AiExplainResult =
  | { ok: true; text: string; model?: string }
  | { ok: false; error: string; noKey?: boolean };

export interface Bridge {
  native: boolean;
  platform: string;
  load(): Promise<DataLoadResult>;
  resolveDataRecovery?(action: 'retry' | 'unlock'): Promise<DataLoadResult | { ok: boolean }>;
  save(data: any): Promise<{ ok: boolean; error?: string; blocked?: boolean }>;
  saveSync(data: any): boolean;
  onDownload(fn: (p: { ok: boolean; path: string; name: string; pdf: boolean }) => void): (() => void) | void;
  openDataFolder(): Promise<string>;
  exportBackup(json: string, pdfs?: { path: string; name: string }[]): Promise<ExportBackupResult>;
  importBackup(): Promise<PreparedBackup | null>;
  applyBackupExtras(prepared: PreparedBackup): Promise<{ skipped: string[] }>;
  pickBackupFolder(): Promise<string | null>;
  writeAutoBackup(opts: {
    dir: string;
    json: string;
    pdfs?: { path: string; name: string }[];
    maxKeep?: number;
  }): Promise<{ ok: boolean; filePath?: string; fileName?: string; skipped?: string[]; error?: string }>;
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
  fcLogsLoad(): Promise<FlashcardReviewLog[]>;
  fcLogsAppend(log: FlashcardReviewLog): Promise<boolean>;
  fcLogsDelete(id: string): Promise<boolean>;
  fcLogsMigrate(logs: FlashcardReviewLog[]): Promise<FlashcardReviewLog[]>;
  fcLogsReplace(logs: FlashcardReviewLog[]): Promise<boolean>;
  fcImageSaveSync(dataUrl: string): string | null;
  fcImagesLoadAll(): Promise<{ images: Record<string, string>; skipped: string[] }>;
  fcImagesRestoreAll(images: Record<string, string>): Promise<{ skipped: string[] }>;
  newsPci(region: string): Promise<{ ok: true; items: { id?: string; url: string; title: string; date?: string; time?: string; publishedAt?: number; image?: string }[]; fetchedAt: number } | { ok: false; error: string }>;
  updateCheck(): Promise<boolean>;
  updateGet(): Promise<UpdateState>;
  updateInstall(): Promise<boolean>;
  onUpdate(fn: (s: UpdateState) => void): (() => void) | void;
  clearWebData(): Promise<boolean>;
  onWebOpen(fn: (p: { url: string; background: boolean }) => void): (() => void) | void;
  onWebKey(fn: (k: WebKeyPayload) => void): (() => void) | void;
  syncWebKeybindings?(list: WebKeybindingDescriptor[]): void;
  onWebAskAi(fn: (p: WebAskAiPayload) => void): (() => void) | void;
  onWebSearchCards(fn: (p: WebSearchCardsPayload) => void): (() => void) | void;
  onWebFlashcard(fn: (p: WebFlashcardPayload) => void): (() => void) | void;
  onWebSnip(fn: (p: WebSnipPayload) => void): (() => void) | void;
  onContextMenu(fn: (p: NativeContextMenuPayload) => void): (() => void) | void;
  runContextMenuAction(menuId: number, actionId: string): Promise<boolean>;
  captureRect(rect: CaptureRect): Promise<string | null>;
  askAi(payload: AiExplainRequest, signal?: AbortSignal): Promise<AiExplainResult>;
  injectAiWebview?(payload: { webContentsId: number; text?: string; images?: string[]; autoSubmit?: boolean }): Promise<{ ok: boolean; submitted?: boolean; reason?: string }>;
  setTheme?(theme: 'dark' | 'light'): Promise<boolean>;
  timerSync?(state: TimerOverlayState): void;
  onTimerAction?(fn: (action: 'pause') => void): (() => void) | void;
  onPowerPause?(fn: (payload: PowerPausePayload) => void): (() => void) | void;
  getSystemIdleTime?(): Promise<number>;
  summarySaveAssets(summaryId: string, assets: SummaryAssetFile[]): Promise<boolean>;
  summaryLoadAssets(summaryId: string): Promise<Record<string, string>>;
  summaryDeleteAssets(summaryId: string): Promise<boolean>;
  summaryPickImages(): Promise<SummaryAssetFile[]>;
  summaryPickImport(kind: 'file' | 'folder'): Promise<SummaryImportResult | { error: string } | null>;
  summaryPickImportBatch(kind: 'zip' | 'folder'): Promise<SummaryBatchImportResult | { error: string } | null>;
  summaryExport(opts: { summaryId: string; fileName: string; markdown: string }): Promise<boolean>;
}

const w = (typeof window !== 'undefined' ? window : {}) as any;
const KEY = 'vertice-data';
const SUMMARY_ASSET_PREFIX = 'vertice-summary-assets:';
const VALID_SUMMARY_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const IMG_MIME_BY_EXT: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};
const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const MAX_IMPORT_FILES = 150;
const MAX_IMPORT_TOTAL_BYTES = 50 * 1024 * 1024;

function extOf(p: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(p);
  return m ? `.${m[1].toLowerCase()}` : '';
}

function sanitizeRelPath(raw: string): string | null {
  const clean = raw.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
  if (!clean || clean.includes('\0')) return null;
  const parts = clean.split('/');
  if (parts.some((seg) => !seg || seg === '.' || seg === '..')) return null;
  return parts.join('/');
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function dataUrlToBytes(dataUrl: string): Uint8Array | null {
  const m = /^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!m) return null;
  const bin = atob(m[1].replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function extractSummaryZip(bytes: Uint8Array, fileName: string): Promise<SummaryImportResult | { error: string }> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const entries = Object.values(zip.files).filter((f) => !f.dir && !f.name.startsWith('__MACOSX/'));
    const mdEntries = entries.filter((f) => /\.md$/i.test(f.name) && sanitizeRelPath(f.name) !== null);
    if (!mdEntries.length) return { error: 'Nenhum arquivo .md encontrado dentro do .zip.' };
    mdEntries.sort((a, b) => a.name.split('/').length - b.name.split('/').length);
    const mdEntry = mdEntries[0];
    const mdSafe = sanitizeRelPath(mdEntry.name)!;
    const mdDir = mdSafe.includes('/') ? mdSafe.slice(0, mdSafe.lastIndexOf('/') + 1) : '';
    const markdown = await mdEntry.async('string');

    const assets: SummaryAssetFile[] = [];
    let totalBytes = 0;
    for (const ent of entries) {
      if (assets.length >= MAX_IMPORT_FILES || totalBytes >= MAX_IMPORT_TOTAL_BYTES) break;
      const safe = sanitizeRelPath(ent.name);
      if (!safe) continue;
      const ext = extOf(safe);
      const mime = IMG_MIME_BY_EXT[ext];
      if (!mime) continue;
      const rel = mdDir && safe.startsWith(mdDir) ? safe.slice(mdDir.length) : safe;
      const cleanRel = sanitizeRelPath(rel);
      if (!cleanRel) continue;
      const buf = await ent.async('uint8array');
      if (buf.byteLength > MAX_ASSET_BYTES || totalBytes + buf.byteLength > MAX_IMPORT_TOTAL_BYTES) continue;
      totalBytes += buf.byteLength;
      assets.push({ relPath: cleanRel, dataUrl: `data:${mime};base64,${bytesToBase64(buf)}` });
    }
    return {
      markdown,
      fileName: mdSafe.split('/').pop() || fileName,
      assets,
    };
  } catch {
    return { error: 'Não foi possível abrir esse arquivo .zip.' };
  }
}

const MAX_BATCH_SUMMARIES = 200;
const MAX_BATCH_ASSETS = 600;
const MAX_BATCH_TOTAL_BYTES = 150 * 1024 * 1024;

function dirOf(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx >= 0 ? relPath.slice(0, idx) : '';
}

function isHiddenPath(relPath: string): boolean {
  return relPath.split('/').some((seg) => seg.startsWith('.') || seg === '__MACOSX');
}

function belongsToOwnSubfolder(fileDir: string, mdDir: string, otherMdDirs: string[]): boolean {
  const inside = mdDir === '' ? true : (fileDir === mdDir || fileDir.startsWith(mdDir + '/'));
  if (!inside) return false;
  for (const other of otherMdDirs) {
    if (!other) continue;
    // Se existe outro resumo numa subpasta mais específica que contém este arquivo, ele não pertence a mdDir
    if (fileDir === other || fileDir.startsWith(other + '/')) {
      if (other.length > mdDir.length) return false;
    }
  }
  return true;
}

async function extractSummaryBatchZip(bytes: Uint8Array, fileName: string): Promise<SummaryBatchImportResult | { error: string }> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const entries: { safe: string; entry: JSZip.JSZipObject }[] = [];
    for (const f of Object.values(zip.files)) {
      if (f.dir) continue;
      const safe = sanitizeRelPath(f.name);
      if (!safe || isHiddenPath(safe)) continue;
      entries.push({ safe, entry: f });
    }
    entries.sort((a, b) => a.safe.localeCompare(b.safe));

    let mdEntries = entries.filter((e) => /\.md$/i.test(e.safe));
    if (!mdEntries.length) return { error: 'Nenhum arquivo .md encontrado dentro do .zip.' };

    // Se houver .md em subpastas, ignora um README.md solto na raiz (ou na pasta wrapper única)
    const minDepth = Math.min(...mdEntries.map((e) => e.safe.split('/').length));
    const hasDeeper = mdEntries.some((e) => e.safe.split('/').length > minDepth);
    if (hasDeeper) {
      mdEntries = mdEntries.filter(
        (e) => !(e.safe.split('/').length === minDepth && /^readme\.md$/i.test(e.safe.split('/').pop() || '')),
      );
    }
    mdEntries = mdEntries.slice(0, MAX_BATCH_SUMMARIES);

    const allMdDirs = [...new Set(mdEntries.map((e) => dirOf(e.safe)))];
    const imageEntries = entries.filter((e) => Boolean(IMG_MIME_BY_EXT[extOf(e.safe)]));

    const items: SummaryBatchImportItem[] = [];
    let totalAssets = 0;
    let totalBytes = 0;

    for (const md of mdEntries) {
      const mdDir = dirOf(md.safe);
      const otherDirs = allMdDirs.filter((d) => d !== mdDir);
      const markdown = await md.entry.async('string');
      const assets: SummaryAssetFile[] = [];

      for (const img of imageEntries) {
        if (totalAssets >= MAX_BATCH_ASSETS || totalBytes >= MAX_BATCH_TOTAL_BYTES) break;
        const imgDir = dirOf(img.safe);
        if (!belongsToOwnSubfolder(imgDir, mdDir, otherDirs)) continue;
        const rel = mdDir ? img.safe.slice(mdDir.length + 1) : img.safe;
        const cleanRel = sanitizeRelPath(rel);
        if (!cleanRel) continue;
        const mime = IMG_MIME_BY_EXT[extOf(cleanRel)];
        if (!mime) continue;
        const buf = await img.entry.async('uint8array');
        if (buf.byteLength > MAX_ASSET_BYTES || totalBytes + buf.byteLength > MAX_BATCH_TOTAL_BYTES) continue;
        totalBytes += buf.byteLength;
        totalAssets += 1;
        assets.push({ relPath: cleanRel, dataUrl: `data:${mime};base64,${bytesToBase64(buf)}` });
      }

      const folderName = mdDir ? mdDir.split('/').pop() : undefined;
      items.push({
        fileName: md.safe.split('/').pop() || 'resumo.md',
        folderName,
        markdown,
        assets,
      });
    }

    return { sourceName: fileName, items };
  } catch {
    return { error: 'Não foi possível abrir esse arquivo .zip.' };
  }
}

async function buildSummaryZip(fileName: string, markdown: string, assets: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(`${fileName}.md`, markdown);
  for (const [relPath, dataUrl] of Object.entries(assets)) {
    const clean = sanitizeRelPath(relPath);
    if (!clean || !IMG_MIME_BY_EXT[extOf(clean)]) continue;
    const bytes = dataUrlToBytes(dataUrl);
    if (bytes) zip.file(clean, bytes);
  }
  return zip.generateAsync({ type: 'uint8array' });
}

function openExternalUrlSafe(raw: string) {
  const href = /^https?:/i.test(raw) ? raw : 'https://' + raw;
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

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

// Na prévia, PDFs, áudios e imagens grandes de resumos ficam no cache local (e localStorage)
const FC_LOGS_KEY = 'vertice-flashcard-logs';
const memPdfs = new Map<string, Uint8Array>();
const memAudio = new Map<string, { data: Uint8Array; mime: string }>();
const memSummaryAssets = new Map<string, Record<string, string>>();

function parseWebFlashcardLogsJsonl(raw: string): FlashcardReviewLog[] {
  const byId = new Map<string, FlashcardReviewLog>();
  const order: string[] = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      const obj = JSON.parse(t);
      if (!obj || typeof obj !== 'object') continue;
      if (obj.op === 'del' && typeof obj.id === 'string') {
        byId.delete(obj.id);
        continue;
      }
      if (typeof obj.id !== 'string' || !obj.id) continue;
      if (!byId.has(obj.id)) order.push(obj.id);
      byId.set(obj.id, obj as FlashcardReviewLog);
    } catch {}
  }
  const out: FlashcardReviewLog[] = [];
  for (const id of order) {
    const item = byId.get(id);
    if (item) out.push(item);
  }
  return out;
}

function serializeWebFlashcardLogsJsonl(logs: FlashcardReviewLog[]): string {
  const lines: string[] = [];
  for (const log of logs || []) {
    if (!log || typeof log !== 'object' || typeof log.id !== 'string' || !log.id) continue;
    lines.push(JSON.stringify(log));
  }
  return lines.length ? `${lines.join('\n')}\n` : '';
}

function webReadFlashcardLogsRaw(): string {
  try {
    return localStorage.getItem(FC_LOGS_KEY) || '';
  } catch {
    return '';
  }
}

function webWriteFlashcardLogsRaw(raw: string): void {
  try {
    if (!raw) localStorage.removeItem(FC_LOGS_KEY);
    else localStorage.setItem(FC_LOGS_KEY, raw);
  } catch {}
}

function webLoadSummaryAssets(summaryId: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (DEMO_SUMMARY_ASSETS[summaryId]) Object.assign(out, DEMO_SUMMARY_ASSETS[summaryId]);
  try {
    const raw = localStorage.getItem(SUMMARY_ASSET_PREFIX + summaryId);
    if (raw) Object.assign(out, JSON.parse(raw));
  } catch {}
  const mem = memSummaryAssets.get(summaryId);
  if (mem) Object.assign(out, mem);
  return out;
}

function webSaveSummaryAssets(summaryId: string, assets: SummaryAssetFile[]) {
  if (!VALID_SUMMARY_ID.test(summaryId)) return;
  const cur = webLoadSummaryAssets(summaryId);
  for (const a of assets) {
    const clean = sanitizeRelPath(a.relPath);
    if (!clean || !IMG_MIME_BY_EXT[extOf(clean)]) continue;
    cur[clean] = a.dataUrl;
  }
  memSummaryAssets.set(summaryId, cur);
  try { localStorage.setItem(SUMMARY_ASSET_PREFIX + summaryId, JSON.stringify(cur)); } catch {}
}

function webLoadAllSummaryAssets(): Record<string, Record<string, string>> {
  const all: Record<string, Record<string, string>> = {};
  for (const [id, map] of Object.entries(DEMO_SUMMARY_ASSETS)) {
    all[id] = { ...map };
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(SUMMARY_ASSET_PREFIX)) continue;
      const id = k.slice(SUMMARY_ASSET_PREFIX.length);
      if (!VALID_SUMMARY_ID.test(id)) continue;
      const parsed = JSON.parse(localStorage.getItem(k) || '{}');
      if (parsed && typeof parsed === 'object') all[id] = { ...(all[id] || {}), ...parsed };
    }
  } catch {}
  for (const [id, map] of memSummaryAssets.entries()) {
    all[id] = { ...(all[id] || {}), ...map };
  }
  return all;
}

function webRestoreAllSummaryAssets(allAssets: Record<string, Record<string, string>>) {
  for (const [id, map] of Object.entries(allAssets)) {
    if (!VALID_SUMMARY_ID.test(id) || !map) continue;
    const list = Object.entries(map).map(([relPath, dataUrl]) => ({ relPath, dataUrl }));
    webSaveSummaryAssets(id, list);
  }
}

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
function pickLocalFiles(accept: string, directory = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (accept) input.accept = accept;
    input.multiple = true;
    if (directory) (input as any).webkitdirectory = true;
    input.onchange = () => resolve([...(input.files || [])]);
    input.click();
  });
}

function webLoadAllPdfNotes(pdfs?: { path: string; name: string }[]): { entries: BackupPdfNotesEntry[]; skipped: string[] } {
  const entries: BackupPdfNotesEntry[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  const addFromPath = (p: string, name?: string) => {
    const key = p.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    try {
      const raw = localStorage.getItem('vertice-pdf:' + p);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const fileName = p.split(/[\\/]/).pop() || name || 'documento.pdf';
        entries.push({ path: p, fileName, notes: parsed });
      }
    } catch {
      skipped.push(`Anotações de ${name || p}: falha ao ler`);
    }
  };
  for (const item of pdfs || []) addFromPath(item.path, item.name);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('vertice-pdf:')) continue;
      addFromPath(k.slice('vertice-pdf:'.length));
    }
  } catch {}
  return { entries, skipped };
}

function webRestoreAllPdfNotes(entries: BackupPdfNotesEntry[]): { skipped: string[] } {
  const skipped: string[] = [];
  for (const entry of entries || []) {
    if (!entry?.path || !Array.isArray(entry.notes) || !entry.notes.length) continue;
    try {
      localStorage.setItem('vertice-pdf:' + entry.path, JSON.stringify(entry.notes));
    } catch {
      skipped.push(`Anotações de ${entry.fileName || entry.path}: falha ao gravar`);
    }
  }
  return { skipped };
}

let webLastActivityAt = Date.now();
if (typeof window !== 'undefined' && !w.vertice) {
  const touch = () => { webLastActivityAt = Date.now(); };
  for (const ev of ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'] as const) {
    window.addEventListener(ev, touch, { passive: true });
  }
}

const web: Bridge = {
  native: false,
  platform: 'web',
  async load(): Promise<DataLoadResult> {
    try {
      const s = localStorage.getItem(KEY);
      if (s === null) return { status: 'missing' };
      const parsed = JSON.parse(s);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { status: 'error', error: 'Dados salvos no navegador estão inválidos.' };
      }
      return { status: 'ok', data: parsed };
    } catch (e: any) {
      return { status: 'error', error: String(e?.message || e) };
    }
  },
  async resolveDataRecovery(action) {
    if (action === 'retry') return web.load();
    return { ok: true };
  },
  async save(data) {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) };
    }
  },
  saveSync(data) { try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; } },
  onDownload() { return () => {}; },
  async openDataFolder() { return 'localStorage'; },
  async exportBackup(json, pdfs) {
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      const allAssets = webLoadAllSummaryAssets();
      const prefs = snapshotLocalPrefs();
      const pdfNotesRes = webLoadAllPdfNotes(pdfs);
      const flashcardLogsRaw = webReadFlashcardLogsRaw();
      const hasExtra =
        Object.values(allAssets).some((m) => Object.keys(m).length > 0) ||
        Object.keys(prefs).length > 0 ||
        pdfNotesRes.entries.length > 0 ||
        Boolean(flashcardLogsRaw.trim());
      if (hasExtra) {
        const built = await buildBackupZip(json, allAssets, prefs, pdfNotesRes.entries, {
          flashcardLogsRaw,
        });
        downloadBlob(new Blob([built.bytes.buffer as ArrayBuffer], { type: 'application/zip' }), `vertice-backup-${stamp}.zip`);
        return { ok: true, skipped: [...pdfNotesRes.skipped, ...built.skipped] };
      } else {
        downloadBlob(new Blob([json], { type: 'application/json' }), `vertice-backup-${stamp}.json`);
        return { ok: true, skipped: pdfNotesRes.skipped };
      }
    } catch (err: any) {
      return { ok: false, error: String(err?.message || err || 'Erro desconhecido ao exportar backup.') };
    }
  },
  async importBackup() {
    const f = await pickLocalFile('.zip,.json');
    if (!f) return null;
    if (/\.zip$/i.test(f.name)) {
      return unpackBackupZip(new Uint8Array(await f.arrayBuffer()));
    }
    return { json: await f.text(), allAssets: {}, pdfNotes: [], skipped: [] };
  },
  async applyBackupExtras(prepared) {
    const skipped: string[] = [];
    if (prepared.allAssets && Object.keys(prepared.allAssets).length > 0) {
      webRestoreAllSummaryAssets(prepared.allAssets);
    }
    if (prepared.pdfNotes && prepared.pdfNotes.length > 0) {
      skipped.push(...webRestoreAllPdfNotes(prepared.pdfNotes).skipped);
    }
    if (typeof prepared.flashcardLogsRaw === 'string') {
      const parsed = parseWebFlashcardLogsJsonl(prepared.flashcardLogsRaw);
      webWriteFlashcardLogsRaw(serializeWebFlashcardLogsJsonl(parsed));
    }
    if (prepared.localPrefs) {
      restoreLocalPrefs(prepared.localPrefs);
    }
    return { skipped };
  },
  async pickBackupFolder() { return null; },
  async writeAutoBackup() { return { ok: false, error: 'Disponível apenas no app instalado.' }; },
  async notify(title, body) {
    try {
      if ('Notification' in window) {
        if (Notification.permission === 'default') await Notification.requestPermission();
        if (Notification.permission === 'granted') new Notification(title, { body });
      }
    } catch {}
    return true;
  },
  async external(url) { openExternalUrlSafe(url); return true; },
  async clearWebData() { return true; },
  syncWebKeybindings() {},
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
  async pdfNotesSet(p, n) {
    try {
      if (!n || !n.length) localStorage.removeItem('vertice-pdf:' + p);
      else localStorage.setItem('vertice-pdf:' + p, JSON.stringify(n));
    } catch {}
    return true;
  },
  pdfNotesSetSync(p, n) {
    try {
      if (!n || !n.length) localStorage.removeItem('vertice-pdf:' + p);
      else localStorage.setItem('vertice-pdf:' + p, JSON.stringify(n));
    } catch {}
    return true;
  },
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
  async fcLogsLoad() {
    return parseWebFlashcardLogsJsonl(webReadFlashcardLogsRaw());
  },
  async fcLogsAppend(log) {
    if (!log?.id) return false;
    const prev = webReadFlashcardLogsRaw();
    const sep = prev && !prev.endsWith('\n') ? '\n' : '';
    webWriteFlashcardLogsRaw(`${prev}${sep}${JSON.stringify(log)}\n`);
    return true;
  },
  async fcLogsDelete(id) {
    if (!id) return false;
    const prev = webReadFlashcardLogsRaw();
    const sep = prev && !prev.endsWith('\n') ? '\n' : '';
    webWriteFlashcardLogsRaw(`${prev}${sep}${JSON.stringify({ op: 'del', id })}\n`);
    return true;
  },
  async fcLogsMigrate(logs) {
    const existing = parseWebFlashcardLogsJsonl(webReadFlashcardLogsRaw());
    if (!logs?.length) return existing;
    const seen = new Set(existing.map((l) => l.id));
    const missing = logs.filter((l) => l?.id && !seen.has(l.id));
    if (!missing.length) return existing;
    const merged = [...existing, ...missing].sort((a, b) => (a.reviewedAt || 0) - (b.reviewedAt || 0));
    webWriteFlashcardLogsRaw(serializeWebFlashcardLogsJsonl(merged));
    return merged;
  },
  async fcLogsReplace(logs) {
    webWriteFlashcardLogsRaw(serializeWebFlashcardLogsJsonl(logs || []));
    return true;
  },
  fcImageSaveSync(dataUrl) {
    return typeof dataUrl === 'string' && dataUrl.trim() ? dataUrl.trim() : null;
  },
  async fcImagesLoadAll() {
    return { images: {}, skipped: [] };
  },
  async fcImagesRestoreAll() {
    return { skipped: [] };
  },
  onWebOpen() { return () => {}; },
  onWebKey() { return () => {}; },
  onWebAskAi() { return () => {}; },
  onWebSearchCards() { return () => {}; },
  onWebFlashcard() { return () => {}; },
  onWebSnip() { return () => {}; },
  onContextMenu() { return () => {}; },
  async runContextMenuAction() { return false; },
  captureRect(rect) { return captureRectInBrowser(rect); },
  async askAi(payload, signal) {
    try {
      const res = await fetch('/api/ai/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && typeof data.text === 'string') {
        return { ok: true, text: data.text, model: data.model };
      }
      return {
        ok: false,
        noKey: Boolean(data?.noKey),
        error: typeof data?.error === 'string' && data.error.trim()
          ? data.error
          : 'Não foi possível obter a explicação do Gemini agora.',
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, error: 'Consulta cancelada.' };
      }
      return { ok: false, error: 'Falha de conexão com o serviço de IA. Tente novamente.' };
    }
  },
  async injectAiWebview() {
    return { ok: false, reason: 'not-native' };
  },
  async setTheme() { return true; },
  timerSync() {},
  onTimerAction() { return () => {}; },
  onPowerPause() { return () => {}; },
  async getSystemIdleTime() { return Math.max(0, Math.floor((Date.now() - webLastActivityAt) / 1000)); },
  async summarySaveAssets(summaryId, assets) {
    webSaveSummaryAssets(summaryId, assets);
    return true;
  },
  async summaryLoadAssets(summaryId) {
    return webLoadSummaryAssets(summaryId);
  },
  async summaryDeleteAssets(summaryId) {
    memSummaryAssets.delete(summaryId);
    try { localStorage.removeItem(SUMMARY_ASSET_PREFIX + summaryId); } catch {}
    return true;
  },
  async summaryPickImages() {
    const files = await pickLocalFiles('image/*,.svg,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif');
    const out: SummaryAssetFile[] = [];
    for (const f of files) {
      const mime = IMG_MIME_BY_EXT[extOf(f.name)];
      if (!mime || f.size > MAX_ASSET_BYTES) continue;
      const base = f.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
      const dataUrl = await readAsDataURL(f);
      out.push({ relPath: `imagens/${base}`, dataUrl });
    }
    return out;
  },
  async summaryPickImport(kind) {
    if (kind === 'folder') {
      const files = await pickLocalFiles('', true);
      if (!files.length) return null;
      const mdFiles = files.filter((f) => /\.md$/i.test(f.name));
      if (!mdFiles.length) return { error: 'Nenhum arquivo .md encontrado nessa pasta.' };
      mdFiles.sort((a, b) => ((a as any).webkitRelativePath || a.name).split('/').length - ((b as any).webkitRelativePath || b.name).split('/').length);
      const mdFile = mdFiles[0];
      const mdRel = ((mdFile as any).webkitRelativePath || mdFile.name).replace(/\\/g, '/');
      const mdDir = mdRel.includes('/') ? mdRel.slice(0, mdRel.lastIndexOf('/') + 1) : '';
      const markdown = await mdFile.text();
      const assets: SummaryAssetFile[] = [];
      let totalBytes = 0;
      for (const f of files) {
        if (assets.length >= MAX_IMPORT_FILES || totalBytes >= MAX_IMPORT_TOTAL_BYTES) break;
        const mime = IMG_MIME_BY_EXT[extOf(f.name)];
        if (!mime || f.size > MAX_ASSET_BYTES) continue;
        const relFull = ((f as any).webkitRelativePath || f.name).replace(/\\/g, '/');
        const rel = mdDir && relFull.startsWith(mdDir) ? relFull.slice(mdDir.length) : relFull;
        const clean = sanitizeRelPath(rel);
        if (!clean) continue;
        totalBytes += f.size;
        assets.push({ relPath: clean, dataUrl: await readAsDataURL(f) });
      }
      return { markdown, fileName: mdFile.name, assets };
    }
    const f = await pickLocalFile('.md,.zip,text/markdown,application/zip');
    if (!f) return null;
    if (/\.zip$/i.test(f.name)) {
      return extractSummaryZip(new Uint8Array(await f.arrayBuffer()), f.name);
    }
    return { markdown: await f.text(), fileName: f.name, assets: [] };
  },
  async summaryPickImportBatch(kind) {
    if (kind === 'zip') {
      const f = await pickLocalFile('.zip,application/zip');
      if (!f) return null;
      if (f.size > MAX_BATCH_TOTAL_BYTES) return { error: 'Arquivo .zip muito grande (limite de 150 MB).' };
      return extractSummaryBatchZip(new Uint8Array(await f.arrayBuffer()), f.name);
    }
    const files = await pickLocalFiles('', true);
    if (!files.length) return null;

    const indexed: { safe: string; file: File }[] = [];
    for (const file of files) {
      const rawRel = ((file as any).webkitRelativePath || file.name).replace(/\\/g, '/');
      const safe = sanitizeRelPath(rawRel);
      if (!safe || isHiddenPath(safe)) continue;
      indexed.push({ safe, file });
    }
    indexed.sort((a, b) => a.safe.localeCompare(b.safe));

    let mdFiles = indexed.filter((x) => /\.md$/i.test(x.safe));
    if (!mdFiles.length) return { error: 'Nenhum arquivo .md encontrado nessa pasta ou nas subpastas.' };

    const minDepth = Math.min(...mdFiles.map((e) => e.safe.split('/').length));
    const hasDeeper = mdFiles.some((e) => e.safe.split('/').length > minDepth);
    if (hasDeeper) {
      mdFiles = mdFiles.filter(
        (e) => !(e.safe.split('/').length === minDepth && /^readme\.md$/i.test(e.safe.split('/').pop() || '')),
      );
    }
    mdFiles = mdFiles.slice(0, MAX_BATCH_SUMMARIES);

    const allMdDirs = [...new Set(mdFiles.map((e) => dirOf(e.safe)))];
    const imageFiles = indexed.filter((e) => Boolean(IMG_MIME_BY_EXT[extOf(e.safe)]));
    const rootName = indexed[0]?.safe.split('/')[0] || 'pasta';

    const items: SummaryBatchImportItem[] = [];
    let totalAssets = 0;
    let totalBytes = 0;

    for (const md of mdFiles) {
      const mdDir = dirOf(md.safe);
      const otherDirs = allMdDirs.filter((d) => d !== mdDir);
      const markdown = await md.file.text();
      const assets: SummaryAssetFile[] = [];

      for (const img of imageFiles) {
        if (totalAssets >= MAX_BATCH_ASSETS || totalBytes >= MAX_BATCH_TOTAL_BYTES) break;
        const imgDir = dirOf(img.safe);
        if (!belongsToOwnSubfolder(imgDir, mdDir, otherDirs)) continue;
        const rel = mdDir ? img.safe.slice(mdDir.length + 1) : img.safe;
        const cleanRel = sanitizeRelPath(rel);
        if (!cleanRel) continue;
        if (img.file.size > MAX_ASSET_BYTES || totalBytes + img.file.size > MAX_BATCH_TOTAL_BYTES) continue;
        totalBytes += img.file.size;
        totalAssets += 1;
        assets.push({ relPath: cleanRel, dataUrl: await readAsDataURL(img.file) });
      }

      const folderParts = mdDir ? mdDir.split('/') : [];
      const folderName = folderParts.length > 1 ? folderParts[folderParts.length - 1] : undefined;
      items.push({
        fileName: md.file.name,
        folderName,
        markdown,
        assets,
      });
    }

    return { sourceName: rootName, items };
  },
  async summaryExport({ summaryId, fileName, markdown }) {
    const assets = webLoadSummaryAssets(summaryId);
    if (Object.keys(assets).length > 0) {
      const bytes = await buildSummaryZip(fileName, markdown, assets);
      downloadBlob(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' }), `${fileName}.zip`);
    } else {
      downloadBlob(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), `${fileName}.md`);
    }
    return true;
  },
};

export const bridge: Bridge = w.vertice
  ? {
      native: true,
      ...w.vertice,
      fcLogsLoad: async () => {
        if (typeof w.vertice.fcLogsLoad === 'function') {
          const res = await w.vertice.fcLogsLoad();
          return Array.isArray(res) ? res : [];
        }
        return [];
      },
      fcLogsAppend: (log: FlashcardReviewLog) =>
        typeof w.vertice.fcLogsAppend === 'function' ? w.vertice.fcLogsAppend(log) : Promise.resolve(false),
      fcLogsDelete: (id: string) =>
        typeof w.vertice.fcLogsDelete === 'function' ? w.vertice.fcLogsDelete(id) : Promise.resolve(false),
      fcLogsMigrate: async (logs: FlashcardReviewLog[]) => {
        if (typeof w.vertice.fcLogsMigrate === 'function') {
          const res = await w.vertice.fcLogsMigrate(logs);
          return Array.isArray(res) ? res : logs;
        }
        return logs;
      },
      fcLogsReplace: (logs: FlashcardReviewLog[]) =>
        typeof w.vertice.fcLogsReplace === 'function' ? w.vertice.fcLogsReplace(logs) : Promise.resolve(false),
      fcImageSaveSync: (dataUrl: string) =>
        typeof w.vertice.fcImageSaveSync === 'function' ? w.vertice.fcImageSaveSync(dataUrl) : dataUrl,
      fcImagesLoadAll: async () => {
        if (typeof w.vertice.fcImagesLoadAll === 'function') {
          const res = await w.vertice.fcImagesLoadAll();
          return {
            images: res?.images && typeof res.images === 'object' ? res.images : {},
            skipped: Array.isArray(res?.skipped) ? res.skipped : [],
          };
        }
        return { images: {}, skipped: [] };
      },
      fcImagesRestoreAll: async (images: Record<string, string>) => {
        if (typeof w.vertice.fcImagesRestoreAll === 'function') {
          const res = await w.vertice.fcImagesRestoreAll(images);
          return { skipped: Array.isArray(res?.skipped) ? res.skipped : [] };
        }
        return { skipped: [] };
      },
      onWebAskAi: (fn: (p: WebAskAiPayload) => void) => (w.vertice.onWebAskAi ? w.vertice.onWebAskAi(fn) : () => {}),
      onWebSearchCards: (fn: (p: WebSearchCardsPayload) => void) => (w.vertice.onWebSearchCards ? w.vertice.onWebSearchCards(fn) : () => {}),
      onWebFlashcard: (fn: (p: WebFlashcardPayload) => void) => (w.vertice.onWebFlashcard ? w.vertice.onWebFlashcard(fn) : () => {}),
      onWebSnip: (fn: (p: WebSnipPayload) => void) => (w.vertice.onWebSnip ? w.vertice.onWebSnip(fn) : () => {}),
      onContextMenu: (fn: (p: NativeContextMenuPayload) => void) => (w.vertice.onContextMenu ? w.vertice.onContextMenu(fn) : () => {}),
      runContextMenuAction: (menuId: number, actionId: string) =>
        typeof w.vertice.runContextMenuAction === 'function' ? w.vertice.runContextMenuAction(menuId, actionId) : Promise.resolve(false),
      captureRect: async (rect: CaptureRect) => {
        if (typeof w.vertice.captureRect === 'function') {
          const nativeShot = await w.vertice.captureRect(rect);
          if (nativeShot) return nativeShot;
        }
        return captureRectInBrowser(rect);
      },
      askAi: async () => ({ ok: false, noKey: true, error: 'Use o Modo IA.' }),
      injectAiWebview: async (payload: { webContentsId: number; text?: string; images?: string[]; autoSubmit?: boolean }) => {
        if (typeof w.vertice.injectAiWebview === 'function') return w.vertice.injectAiWebview(payload);
        return { ok: false, reason: 'unavailable' };
      },
      async load(): Promise<DataLoadResult> {
        const res = await w.vertice.load();
        if (res && typeof res === 'object' && typeof res.status === 'string') return res as DataLoadResult;
        if (res === null || res === undefined) return { status: 'missing' };
        return { status: 'ok', data: res };
      },
      async resolveDataRecovery(action: 'retry' | 'unlock') {
        if (typeof w.vertice.resolveDataRecovery === 'function') {
          return w.vertice.resolveDataRecovery(action);
        }
        return action === 'retry' ? bridge.load() : { ok: true };
      },
      onPowerPause: (fn: (payload: PowerPausePayload) => void) =>
        typeof w.vertice.onPowerPause === 'function' ? w.vertice.onPowerPause(fn) : () => {},
      getSystemIdleTime: () =>
        typeof w.vertice.getSystemIdleTime === 'function' ? w.vertice.getSystemIdleTime() : Promise.resolve(0),
      async pdfFromDrop(f: File) { const p = w.vertice.pathForFile(f); return p && p.toLowerCase().endsWith('.pdf') ? p : null; },
      async exportBackup(json: string, pdfs?: { path: string; name: string }[]): Promise<ExportBackupResult> {
        try {
          const rawAssets = await w.vertice.summaryLoadAllAssets?.();
          const allAssets: Record<string, Record<string, string>> =
            rawAssets && typeof rawAssets === 'object' && 'assets' in rawAssets
              ? (rawAssets.assets || {})
              : (rawAssets || {});
          const assetSkipped: string[] =
            rawAssets && typeof rawAssets === 'object' && Array.isArray(rawAssets.skipped)
              ? rawAssets.skipped
              : [];
          const rawNotes = pdfs?.length ? await w.vertice.pdfNotesLoadAll?.(pdfs) : null;
          const pdfNotes: BackupPdfNotesEntry[] = Array.isArray(rawNotes?.entries) ? rawNotes.entries : [];
          const notesSkipped: string[] = Array.isArray(rawNotes?.skipped) ? rawNotes.skipped : [];
          const loadedLogs: FlashcardReviewLog[] = typeof w.vertice.fcLogsLoad === 'function'
            ? (await w.vertice.fcLogsLoad()) || []
            : [];
          const flashcardLogsRaw = serializeWebFlashcardLogsJsonl(loadedLogs);
          const rawFcImgs = typeof w.vertice.fcImagesLoadAll === 'function' ? await w.vertice.fcImagesLoadAll() : null;
          const flashcardImages: Record<string, string> =
            rawFcImgs?.images && typeof rawFcImgs.images === 'object' ? rawFcImgs.images : {};
          const fcImgSkipped: string[] = Array.isArray(rawFcImgs?.skipped) ? rawFcImgs.skipped : [];
          const prefs = snapshotLocalPrefs();
          const hasExtra =
            Object.values(allAssets).some((m) => Object.keys(m).length > 0) ||
            Object.keys(prefs).length > 0 ||
            pdfNotes.length > 0 ||
            Boolean(flashcardLogsRaw.trim()) ||
            Object.keys(flashcardImages).length > 0;
          const normalizeWriteRes = (res: any, skipped: string[]): ExportBackupResult => {
            if (res && typeof res === 'object') {
              return {
                ok: Boolean(res.ok),
                ...(res.canceled ? { canceled: true } : {}),
                ...(res.error ? { error: String(res.error) } : {}),
                skipped,
              };
            }
            return res
              ? { ok: true, skipped }
              : { ok: false, canceled: true, skipped };
          };
          if (hasExtra) {
            const built = await buildBackupZip(json, allAssets, prefs, pdfNotes, {
              flashcardLogsRaw,
              flashcardImages,
            });
            const res = await w.vertice.exportBackup({ ext: 'zip', bytes: built.bytes });
            return normalizeWriteRes(res, [...assetSkipped, ...notesSkipped, ...fcImgSkipped, ...built.skipped]);
          }
          const res = await w.vertice.exportBackup({ ext: 'json', text: json });
          return normalizeWriteRes(res, [...assetSkipped, ...notesSkipped, ...fcImgSkipped]);
        } catch (err: any) {
          return { ok: false, error: String(err?.message || err || 'Erro desconhecido ao exportar backup.') };
        }
      },
      async importBackup(): Promise<PreparedBackup | null> {
        const res = await w.vertice.importBackup();
        if (!res) return null;
        if (typeof res === 'string') return { json: res, allAssets: {}, pdfNotes: [], skipped: [] };
        if (res.ext === 'zip' && res.bytes) {
          return unpackBackupZip(res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes));
        }
        if (typeof res.text === 'string') {
          return { json: res.text, allAssets: {}, pdfNotes: [], skipped: [] };
        }
        return null;
      },
      async applyBackupExtras(prepared: PreparedBackup): Promise<{ skipped: string[] }> {
        const skipped: string[] = [];
        if (prepared.allAssets && Object.keys(prepared.allAssets).length > 0) {
          const res = await w.vertice.summaryRestoreAllAssets?.(prepared.allAssets);
          if (res && typeof res === 'object' && Array.isArray(res.skipped)) {
            skipped.push(...res.skipped);
          }
        }
        if (prepared.pdfNotes && prepared.pdfNotes.length > 0) {
          const res = await w.vertice.pdfNotesRestoreAll?.(prepared.pdfNotes);
          if (res && typeof res === 'object' && Array.isArray(res.skipped)) {
            skipped.push(...res.skipped);
          }
        }
        if (prepared.flashcardImages && Object.keys(prepared.flashcardImages).length > 0) {
          const res = await w.vertice.fcImagesRestoreAll?.(prepared.flashcardImages);
          if (res && typeof res === 'object' && Array.isArray(res.skipped)) {
            skipped.push(...res.skipped);
          }
        }
        if (typeof prepared.flashcardLogsRaw === 'string') {
          const parsedLogs = parseWebFlashcardLogsJsonl(prepared.flashcardLogsRaw);
          await w.vertice.fcLogsReplace?.(parsedLogs);
        }
        if (prepared.localPrefs) {
          restoreLocalPrefs(prepared.localPrefs);
        }
        return { skipped };
      },
      async pickBackupFolder() {
        return typeof w.vertice.backupPickFolder === 'function' ? w.vertice.backupPickFolder() : null;
      },
      async writeAutoBackup({ dir, json, pdfs, maxKeep = 8 }) {
        if (typeof w.vertice.backupWriteAuto !== 'function') {
          return { ok: false, error: 'Recurso indisponível nesta versão.' };
        }
        try {
          const rawAssets = await w.vertice.summaryLoadAllAssets?.();
          const allAssets: Record<string, Record<string, string>> =
            rawAssets && typeof rawAssets === 'object' && 'assets' in rawAssets
              ? (rawAssets.assets || {})
              : (rawAssets || {});
          const assetSkipped: string[] =
            rawAssets && typeof rawAssets === 'object' && Array.isArray(rawAssets.skipped)
              ? rawAssets.skipped
              : [];
          const rawNotes = pdfs?.length ? await w.vertice.pdfNotesLoadAll?.(pdfs) : null;
          const pdfNotes: BackupPdfNotesEntry[] = Array.isArray(rawNotes?.entries) ? rawNotes.entries : [];
          const notesSkipped: string[] = Array.isArray(rawNotes?.skipped) ? rawNotes.skipped : [];
          const loadedLogs: FlashcardReviewLog[] = typeof w.vertice.fcLogsLoad === 'function'
            ? (await w.vertice.fcLogsLoad()) || []
            : [];
          const flashcardLogsRaw = serializeWebFlashcardLogsJsonl(loadedLogs);
          const rawFcImgs = typeof w.vertice.fcImagesLoadAll === 'function' ? await w.vertice.fcImagesLoadAll() : null;
          const flashcardImages: Record<string, string> =
            rawFcImgs?.images && typeof rawFcImgs.images === 'object' ? rawFcImgs.images : {};
          const fcImgSkipped: string[] = Array.isArray(rawFcImgs?.skipped) ? rawFcImgs.skipped : [];
          const prefs = snapshotLocalPrefs();
          const built = await buildBackupZip(json, allAssets, prefs, pdfNotes, {
            flashcardLogsRaw,
            flashcardImages,
          });
          const res = await w.vertice.backupWriteAuto({ dir, bytes: built.bytes, maxKeep });
          return {
            ...res,
            skipped: [...assetSkipped, ...notesSkipped, ...fcImgSkipped, ...built.skipped],
          };
        } catch (err: any) {
          return { ok: false, error: String(err?.message || err || 'Erro desconhecido ao salvar backup semanal.') };
        }
      },
      async summaryPickImport(kind: 'file' | 'folder') {
        const res = await w.vertice.summaryPickImport(kind);
        if (!res) return null;
        if (res.error) return { error: res.error };
        if (res.kind === 'zip' && res.bytes) {
          return extractSummaryZip(res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes), res.fileName || 'resumo.zip');
        }
        return { markdown: res.markdown, fileName: res.fileName, assets: res.assets || [] };
      },
      async summaryPickImportBatch(kind: 'zip' | 'folder') {
        const res = await w.vertice.summaryPickImportBatch(kind);
        if (!res) return null;
        if (res.error) return { error: res.error };
        if (res.kind === 'zip' && res.bytes) {
          return extractSummaryBatchZip(res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes), res.fileName || 'resumos.zip');
        }
        return { sourceName: res.sourceName || 'pasta', items: res.items || [] };
      },
      async summaryExport({ summaryId, fileName, markdown }: { summaryId: string; fileName: string; markdown: string }) {
        const assets: Record<string, string> = (await w.vertice.summaryLoadAssets(summaryId)) || {};
        if (Object.keys(assets).length > 0) {
          const bytes = await buildSummaryZip(fileName, markdown, assets);
          return w.vertice.summaryWriteExport({ defaultName: fileName, ext: 'zip', bytes });
        }
        return w.vertice.summaryWriteExport({ defaultName: fileName, ext: 'md', text: markdown });
      },
    }
  : web;
