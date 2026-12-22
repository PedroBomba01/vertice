import JSZip from 'jszip';
import type { Data, Settings } from './types';

export interface BackupPdfNotesEntry {
  path: string;
  fileName: string;
  notes: any[];
}

export interface PreparedBackup {
  json: string;
  allAssets: Record<string, Record<string, string>>;
  pdfNotes: BackupPdfNotesEntry[];
  flashcardLogsRaw?: string;
  flashcardImages?: Record<string, string>;
  localPrefs?: Record<string, string>;
  skipped: string[];
}

export const WEEKLY_BACKUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

const VALID_SUMMARY_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const VALID_FC_IMG_FILE = /^[a-f0-9]{64}\.(png|jpg|jpeg|webp|gif|bmp|avif|svg)$/i;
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

export function collectPdfEntriesForBackup(data: Pick<Data, 'pdfs' | 'trash'>): { path: string; name: string }[] {
  const out: { path: string; name: string }[] = [];
  const seen = new Set<string>();
  const add = (p?: string, name?: string) => {
    if (!p || !p.trim()) return;
    const key = p.trim().toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ path: p.trim(), name: (name || '').trim() });
  };
  for (const doc of data.pdfs || []) add(doc.path, doc.name);
  for (const item of data.trash || []) {
    if (item.kind === 'pdf') add(item.doc.path, item.doc.name);
  }
  return out;
}

export interface BackupExtraPayload {
  flashcardLogsRaw?: string;
  flashcardImages?: Record<string, string>;
}

export async function buildBackupZip(
  json: string,
  allAssets: Record<string, Record<string, string>>,
  localPrefs?: Record<string, string>,
  pdfNotes?: BackupPdfNotesEntry[],
  extras?: BackupExtraPayload,
): Promise<{ bytes: Uint8Array; skipped: string[] }> {
  const zip = new JSZip();
  const skipped: string[] = [];

  zip.file('vertice-data.json', json);
  if (localPrefs && Object.keys(localPrefs).length > 0) {
    zip.file('vertice-prefs.json', JSON.stringify(localPrefs, null, 2));
  }
  if (Array.isArray(pdfNotes) && pdfNotes.length > 0) {
    const validNotes = pdfNotes.filter(
      (entry) => entry && typeof entry.path === 'string' && entry.path.trim() && Array.isArray(entry.notes) && entry.notes.length > 0,
    );
    if (validNotes.length > 0) {
      zip.file('vertice-pdf-notes.json', JSON.stringify(validNotes, null, 2));
    }
  }
  if (extras?.flashcardLogsRaw && extras.flashcardLogsRaw.trim()) {
    const raw = extras.flashcardLogsRaw.endsWith('\n') ? extras.flashcardLogsRaw : `${extras.flashcardLogsRaw}\n`;
    zip.file('flashcard-logs.jsonl', raw);
  }
  if (extras?.flashcardImages && typeof extras.flashcardImages === 'object') {
    for (const [fileName, dataUrl] of Object.entries(extras.flashcardImages)) {
      if (!VALID_FC_IMG_FILE.test(fileName)) {
        skipped.push(`flashcards-imagens/${fileName}: nome ou formato inválido`);
        continue;
      }
      const bytes = dataUrlToBytes(dataUrl);
      if (!bytes) {
        skipped.push(`flashcards-imagens/${fileName}: imagem inválida`);
        continue;
      }
      zip.file(`flashcards-imagens/${fileName}`, bytes);
    }
  }
  for (const [summaryId, map] of Object.entries(allAssets || {})) {
    if (!VALID_SUMMARY_ID.test(summaryId)) {
      skipped.push(`resumos/${summaryId}: identificador inválido`);
      continue;
    }
    if (!map || typeof map !== 'object') continue;
    for (const [relPath, dataUrl] of Object.entries(map)) {
      const clean = sanitizeRelPath(relPath);
      if (!clean || !IMG_MIME_BY_EXT[extOf(clean)]) {
        skipped.push(`resumos/${summaryId}/${relPath}: formato ou caminho inválido`);
        continue;
      }
      const bytes = dataUrlToBytes(dataUrl);
      if (!bytes) {
        skipped.push(`resumos/${summaryId}/${clean}: imagem inválida`);
        continue;
      }
      zip.file(`resumos/${summaryId}/${clean}`, bytes);
    }
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return { bytes, skipped };
}

export async function unpackBackupZip(bytes: Uint8Array): Promise<PreparedBackup | null> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const skipped: string[] = [];
    const dataEntry =
      zip.file('vertice-data.json') ||
      Object.values(zip.files).find(
        (f) => !f.dir && /\.json$/i.test(f.name) && f.name !== 'vertice-prefs.json' && f.name !== 'vertice-pdf-notes.json',
      );
    if (!dataEntry) return null;
    const json = await dataEntry.async('string');

    let localPrefs: Record<string, string> | undefined;
    const prefsEntry = zip.file('vertice-prefs.json');
    if (prefsEntry) {
      try {
        const parsed = JSON.parse(await prefsEntry.async('string'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          localPrefs = parsed as Record<string, string>;
        }
      } catch {
        skipped.push('vertice-prefs.json: arquivo de preferências ilegível');
      }
    }

    let flashcardLogsRaw: string | undefined;
    const fcLogsEntry = zip.file('flashcard-logs.jsonl');
    if (fcLogsEntry) {
      try {
        flashcardLogsRaw = await fcLogsEntry.async('string');
      } catch {
        skipped.push('flashcard-logs.jsonl: histórico de revisões ilegível');
      }
    }

    const pdfNotes: BackupPdfNotesEntry[] = [];
    const pdfNotesEntry = zip.file('vertice-pdf-notes.json');
    if (pdfNotesEntry) {
      try {
        const parsed = JSON.parse(await pdfNotesEntry.async('string'));
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (
              item &&
              typeof item === 'object' &&
              typeof item.path === 'string' &&
              item.path.trim() &&
              Array.isArray(item.notes)
            ) {
              const fileName =
                typeof item.fileName === 'string' && item.fileName.trim()
                  ? item.fileName.trim()
                  : item.path.split(/[\\/]/).pop() || 'documento.pdf';
              pdfNotes.push({ path: item.path.trim(), fileName, notes: item.notes });
            } else {
              skipped.push('vertice-pdf-notes.json: anotação de PDF inválida ignorada');
            }
          }
        }
      } catch {
        skipped.push('vertice-pdf-notes.json: anotações de PDF ilegíveis');
      }
    }

    const allAssets: Record<string, Record<string, string>> = {};
    const flashcardImages: Record<string, string> = {};
    for (const ent of Object.values(zip.files)) {
      if (ent.dir) continue;
      const safe = sanitizeRelPath(ent.name);
      if (!safe) continue;
      if (safe.startsWith('flashcards-imagens/')) {
        const parts = safe.split('/');
        const fileName = parts.length === 2 ? parts[1] : '';
        if (!fileName || !VALID_FC_IMG_FILE.test(fileName)) {
          skipped.push(`${safe}: imagem de flashcard inválida`);
          continue;
        }
        const mime = IMG_MIME_BY_EXT[extOf(fileName)];
        if (!mime) {
          skipped.push(`${safe}: formato não suportado`);
          continue;
        }
        try {
          const buf = await ent.async('uint8array');
          flashcardImages[fileName] = `data:${mime};base64,${bytesToBase64(buf)}`;
        } catch {
          skipped.push(`${safe}: falha ao extrair imagem`);
        }
        continue;
      }
      if (!safe.startsWith('resumos/')) continue;
      const parts = safe.split('/');
      if (parts.length < 3) {
        skipped.push(`${safe}: caminho de imagem inválido`);
        continue;
      }
      const summaryId = parts[1];
      if (!VALID_SUMMARY_ID.test(summaryId)) {
        skipped.push(`${safe}: identificador de resumo inválido`);
        continue;
      }
      const rel = parts.slice(2).join('/');
      const mime = IMG_MIME_BY_EXT[extOf(rel)];
      if (!mime) {
        skipped.push(`${safe}: formato não suportado`);
        continue;
      }
      try {
        const buf = await ent.async('uint8array');
        allAssets[summaryId] = allAssets[summaryId] || {};
        allAssets[summaryId][rel] = `data:${mime};base64,${bytesToBase64(buf)}`;
      } catch {
        skipped.push(`${safe}: falha ao extrair imagem`);
      }
    }

    return {
      json,
      allAssets,
      localPrefs,
      pdfNotes,
      ...(flashcardLogsRaw !== undefined ? { flashcardLogsRaw } : {}),
      ...(Object.keys(flashcardImages).length > 0 ? { flashcardImages } : {}),
      skipped,
    };
  } catch {
    return null;
  }
}

export interface RestoreBackupDeps {
  confirm: () => Promise<boolean>;
  applyExtras: (prepared: PreparedBackup) => Promise<{ skipped: string[] }>;
  replaceData: (parsed: Record<string, unknown>) => void | Promise<void>;
  reloadStorage?: () => void;
}

export type RestoreBackupOutcome =
  | { status: 'invalid' }
  | { status: 'canceled' }
  | { status: 'restored'; skipped: string[] };

/**
 * Valida o backup, solicita confirmação ANTES de qualquer escrita e só aplica
 * imagens, anotações de PDF, preferências e dados depois da confirmação.
 */
export async function executeBackupRestore(
  prepared: PreparedBackup,
  deps: RestoreBackupDeps,
): Promise<RestoreBackupOutcome> {
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(prepared.json);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray((raw as any).subjects)) {
      return { status: 'invalid' };
    }
    parsed = raw as Record<string, unknown>;
  } catch {
    return { status: 'invalid' };
  }

  const confirmed = await deps.confirm();
  if (!confirmed) {
    return { status: 'canceled' };
  }

  const extraRes = await deps.applyExtras(prepared);
  await deps.replaceData(parsed);
  deps.reloadStorage?.();

  return {
    status: 'restored',
    skipped: [...(prepared.skipped || []), ...(extraRes?.skipped || [])],
  };
}

export function isWeeklyBackupDue(
  settings: Pick<Settings, 'autoBackupEnabled' | 'autoBackupDir' | 'autoBackupLastAt'>,
  now = Date.now(),
): boolean {
  if (!settings.autoBackupEnabled) return false;
  if (!settings.autoBackupDir || !settings.autoBackupDir.trim()) return false;
  if (!settings.autoBackupLastAt || !Number.isFinite(settings.autoBackupLastAt)) return true;
  return now - settings.autoBackupLastAt >= WEEKLY_BACKUP_INTERVAL_MS;
}

export function formatBackupDateBr(dateKey?: string | null): string {
  if (!dateKey) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!m) return dateKey;
  return `${m[3]}/${m[2]}/${m[1]}`;
}
