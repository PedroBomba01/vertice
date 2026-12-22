import JSZip from 'jszip';
import { decompress as zstdDecompress } from 'fzstd';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { stripHtmlToText } from './fsrs';
import {
  detectLeadingHeaderColumn,
  extractDeckHierarchy,
  resolveAnkiNoteFields,
  type DetectedAnkiDeck,
  type ImportedCardDraft,
  type ImportedCardScheduling,
  type ParsedAnkiImport,
} from './ankiTransfer';

let sqlPromise: Promise<SqlJsStatic> | null = null;

async function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    sqlPromise = (async () => {
      if (typeof window !== 'undefined') {
        const wasmMod = await import('sql.js/dist/sql-wasm.wasm?url');
        return initSqlJs({ locateFile: () => wasmMod.default });
      }
      return initSqlJs();
    })();
  }
  return sqlPromise;
}

export function isZipBuffer(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
}

function isZstdBuffer(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd;
}

function isSqliteBuffer(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  const header = 'SQLite format 3\0';
  for (let i = 0; i < header.length; i++) {
    if (bytes[i] !== header.charCodeAt(i)) return false;
  }
  return true;
}

function hasTable(db: InstanceType<SqlJsStatic['Database']>, name: string): boolean {
  const res = db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name='${name.replace(/'/g, "''")}'`);
  return Boolean(res.length && res[0].values.length);
}

// =============================================================================
// Leitor minimalista de Protobuf (para schema v18 do Anki: notetypes, templates, media)
// =============================================================================

interface ProtoField {
  fieldNumber: number;
  wireType: number;
  varint?: number;
  bytes?: Uint8Array;
}

function readProtobufFields(buf: Uint8Array): ProtoField[] {
  const out: ProtoField[] = [];
  let pos = 0;
  const len = buf.length;

  const readVarint = (): number | null => {
    let result = 0;
    let shift = 0;
    while (pos < len) {
      const b = buf[pos++];
      if (shift < 49) {
        result += (b & 0x7f) * Math.pow(2, shift);
      }
      if ((b & 0x80) === 0) return result;
      shift += 7;
      if (shift > 70) return null;
    }
    return null;
  };

  while (pos < len) {
    const tag = readVarint();
    if (tag === null || tag === 0) break;
    const fieldNumber = Math.floor(tag / 8);
    const wireType = tag & 7;

    if (wireType === 0) {
      const val = readVarint();
      if (val === null) break;
      out.push({ fieldNumber, wireType, varint: val });
    } else if (wireType === 1) {
      if (pos + 8 > len) break;
      pos += 8;
    } else if (wireType === 2) {
      const size = readVarint();
      if (size === null || size < 0 || pos + size > len) break;
      out.push({ fieldNumber, wireType, bytes: buf.subarray(pos, pos + size) });
      pos += size;
    } else if (wireType === 5) {
      if (pos + 4 > len) break;
      pos += 4;
    } else {
      break;
    }
  }
  return out;
}

const utf8Decoder = new TextDecoder('utf-8');

function decodeNotetypeConfigIsCloze(raw: unknown): boolean {
  if (!(raw instanceof Uint8Array) || raw.length === 0) return false;
  const fields = readProtobufFields(raw);
  // anki.notetypes.Notetype.Config: field 1 = kind (0 = normal, 1 = cloze)
  const kindField = fields.find((f) => f.fieldNumber === 1 && f.wireType === 0);
  return kindField?.varint === 1;
}

function decodeTemplateConfig(raw: unknown): { qfmt: string; afmt: string } {
  if (!(raw instanceof Uint8Array) || raw.length === 0) return { qfmt: '', afmt: '' };
  const fields = readProtobufFields(raw);
  // anki.notetypes.Notetype.Template.Config: field 1 = q_format, field 2 = a_format
  let qfmt = '';
  let afmt = '';
  for (const f of fields) {
    if (f.wireType !== 2 || !f.bytes) continue;
    if (f.fieldNumber === 1) qfmt = utf8Decoder.decode(f.bytes);
    else if (f.fieldNumber === 2) afmt = utf8Decoder.decode(f.bytes);
  }
  return { qfmt, afmt };
}

// =============================================================================
// Extração segura de imagens embutidas no .apkg (clássico JSON + Anki 23.10+ zstd/protobuf)
// =============================================================================

const MAX_SINGLE_MEDIA_BYTES = 2 * 1024 * 1024; // 2 MB por imagem
const MAX_TOTAL_MEDIA_BYTES = 40 * 1024 * 1024; // 40 MB por importação

function detectSafeImageMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  // PNG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  // WEBP (RIFF....WEBP)
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(bin);
}

async function readApkgMediaManifest(zip: JSZip): Promise<Map<string, string>> {
  // Mapeia nome_do_arquivo (ex.: "paste-123.png") -> chave numérica no ZIP (ex.: "0")
  const byName = new Map<string, string>();
  const mediaEntry = zip.file('media');
  if (!mediaEntry) return byName;

  try {
    const raw = await mediaEntry.async('uint8array');
    if (!raw.length) return byName;
    const data = isZstdBuffer(raw) ? zstdDecompress(raw) : raw;
    if (!data.length) return byName;

    // Formato clássico: JSON { "0": "img1.png", ... }
    let firstNonWs = 0;
    while (firstNonWs < data.length && (data[firstNonWs] === 0x20 || data[firstNonWs] === 0x09 || data[firstNonWs] === 0x0a || data[firstNonWs] === 0x0d)) {
      firstNonWs++;
    }
    if (data[firstNonWs] === 0x7b /* '{' */) {
      const jsonText = utf8Decoder.decode(data);
      const parsed = JSON.parse(jsonText) as Record<string, string>;
      for (const [zipKey, fileName] of Object.entries(parsed)) {
        if (typeof fileName === 'string' && fileName.trim()) {
          const clean = fileName.trim();
          byName.set(clean, zipKey);
          byName.set(clean.toLowerCase(), zipKey);
        }
      }
      return byName;
    }

    // Formato moderno (Anki 23.10+): Protobuf MediaEntries { repeated MediaEntry entries = 1; }
    // onde o índice 0-based de cada MediaEntry corresponde ao arquivo "0", "1", ... no ZIP
    const entries = readProtobufFields(data).filter((f) => f.fieldNumber === 1 && f.wireType === 2 && f.bytes);
    for (let i = 0; i < entries.length; i++) {
      const sub = readProtobufFields(entries[i].bytes!);
      const nameField = sub.find((f) => f.fieldNumber === 1 && f.wireType === 2 && f.bytes);
      if (!nameField?.bytes) continue;
      const clean = utf8Decoder.decode(nameField.bytes).trim();
      if (!clean) continue;
      const zipKey = String(i);
      byName.set(clean, zipKey);
      byName.set(clean.toLowerCase(), zipKey);
    }
  } catch {
    // mídia corrompida/ausente não impede importação dos textos
  }

  return byName;
}

async function createApkgImageInliner(zip: JSZip): Promise<(html: string) => Promise<string>> {
  const manifest = await readApkgMediaManifest(zip);
  if (manifest.size === 0) {
    return async (html: string) => html;
  }

  const dataUrlCache = new Map<string, string | null>();
  let totalDecodedBytes = 0;

  const loadImageDataUrl = async (rawSrc: string): Promise<string | null> => {
    const trimmed = rawSrc.trim();
    if (!trimmed || /^data:image\//i.test(trimmed) || /^https?:\/\//i.test(trimmed)) return null;

    let decodedName = trimmed;
    try {
      decodedName = decodeURIComponent(trimmed);
    } catch {
      // mantém trimmed
    }

    const zipKey =
      manifest.get(trimmed) ??
      manifest.get(decodedName) ??
      manifest.get(trimmed.toLowerCase()) ??
      manifest.get(decodedName.toLowerCase());
    if (!zipKey) return null;

    if (dataUrlCache.has(zipKey)) return dataUrlCache.get(zipKey) ?? null;

    if (totalDecodedBytes >= MAX_TOTAL_MEDIA_BYTES) {
      dataUrlCache.set(zipKey, null);
      return null;
    }

    const file = zip.file(zipKey);
    if (!file) {
      dataUrlCache.set(zipKey, null);
      return null;
    }

    try {
      const rawBytes = await file.async('uint8array');
      const imgBytes = isZstdBuffer(rawBytes) ? zstdDecompress(rawBytes) : rawBytes;
      if (!imgBytes.length || imgBytes.length > MAX_SINGLE_MEDIA_BYTES) {
        dataUrlCache.set(zipKey, null);
        return null;
      }
      const mime = detectSafeImageMime(imgBytes);
      if (!mime) {
        dataUrlCache.set(zipKey, null);
        return null;
      }
      totalDecodedBytes += imgBytes.length;
      const url = `data:${mime};base64,${bytesToBase64(imgBytes)}`;
      dataUrlCache.set(zipKey, url);
      return url;
    } catch {
      dataUrlCache.set(zipKey, null);
      return null;
    }
  };

  return async (html: string): Promise<string> => {
    if (!html || !/<img\b/i.test(html)) return html;

    const imgRe = /<img\b([^>]*)>/gi;
    const matches: { start: number; end: number; full: string; attrs: string; src: string }[] = [];
    let m: RegExpExecArray | null;
    while ((m = imgRe.exec(html)) !== null) {
      const attrs = m[1] || '';
      const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim();
      if (src && !/^data:image\//i.test(src)) {
        matches.push({ start: m.index, end: m.index + m[0].length, full: m[0], attrs, src });
      }
    }
    if (!matches.length) return html;

    let out = '';
    let last = 0;
    for (const item of matches) {
      out += html.slice(last, item.start);
      const dataUrl = await loadImageDataUrl(item.src);
      if (dataUrl) {
        const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(item.attrs);
        const alt = (altMatch?.[1] ?? altMatch?.[2] ?? 'Imagem').replace(/[&<>"']/g, '');
        out += `<img class="fc-img" src="${dataUrl}" alt="${alt}">`;
      } else {
        out += item.full;
      }
      last = item.end;
    }
    out += html.slice(last);
    return out;
  };
}

// =============================================================================
// Leitura de baralhos, modelos, templates e cartões (IDs 64-bit sempre como TEXT)
// =============================================================================

interface ApkgTemplate {
  ord: number;
  name: string;
  qfmt: string;
  afmt: string;
}

interface ApkgModel {
  name: string;
  isCloze: boolean;
  fieldNames: string[];
  templates: Map<number, ApkgTemplate>;
}

function readDecksMap(db: InstanceType<SqlJsStatic['Database']>): Map<string, string> {
  const map = new Map<string, string>();

  // Schema moderno do Anki (collection.anki21b / schema v18): tabela `decks`
  if (hasTable(db, 'decks')) {
    try {
      const res = db.exec('SELECT CAST(id AS TEXT), name FROM decks');
      if (res.length) {
        for (const row of res[0].values) {
          const id = String(row[0] ?? '');
          const name = String(row[1] ?? '').replace(/\x1f/g, '::').trim();
          if (id && name) map.set(id, name);
        }
      }
    } catch {
      // fallback abaixo
    }
  }

  // Schema clássico do Anki (collection.anki2 / collection.anki21): JSON em `col.decks`
  if (map.size === 0 && hasTable(db, 'col')) {
    try {
      const res = db.exec('SELECT decks FROM col LIMIT 1');
      const rawJson = res[0]?.values?.[0]?.[0];
      if (typeof rawJson === 'string' && rawJson.trim()) {
        const parsed = JSON.parse(rawJson) as Record<string, { name?: string }>;
        for (const [id, obj] of Object.entries(parsed)) {
          const name = String(obj?.name || '').replace(/\x1f/g, '::').trim();
          if (id && name) map.set(id, name);
        }
      }
    } catch {
      // ignora
    }
  }

  return map;
}

function readModelsMap(db: InstanceType<SqlJsStatic['Database']>): Map<string, ApkgModel> {
  const map = new Map<string, ApkgModel>();

  // Schema moderno (schema v18): tabelas `notetypes`, `fields` e `templates`
  if (hasTable(db, 'notetypes')) {
    try {
      const fieldsByNtid = new Map<string, { ord: number; name: string }[]>();
      if (hasTable(db, 'fields')) {
        const fRes = db.exec('SELECT CAST(ntid AS TEXT), ord, name FROM fields');
        if (fRes.length) {
          for (const row of fRes[0].values) {
            const ntid = String(row[0] ?? '');
            const ord = Number(row[1] ?? 0);
            const name = String(row[2] ?? '').trim();
            if (!ntid) continue;
            const list = fieldsByNtid.get(ntid) || [];
            list.push({ ord, name });
            fieldsByNtid.set(ntid, list);
          }
        }
      }

      const templatesByNtid = new Map<string, Map<number, ApkgTemplate>>();
      if (hasTable(db, 'templates')) {
        try {
          const tRes = db.exec('SELECT CAST(ntid AS TEXT), ord, name, config FROM templates');
          if (tRes.length) {
            for (const row of tRes[0].values) {
              const ntid = String(row[0] ?? '');
              const ord = Number(row[1] ?? 0);
              const name = String(row[2] ?? '').trim();
              const { qfmt, afmt } = decodeTemplateConfig(row[3]);
              if (!ntid) continue;
              let tMap = templatesByNtid.get(ntid);
              if (!tMap) {
                tMap = new Map();
                templatesByNtid.set(ntid, tMap);
              }
              tMap.set(ord, { ord, name, qfmt, afmt });
            }
          }
        } catch {
          // ignora se coluna config não existir
        }
      }

      let res: ReturnType<typeof db.exec> = [];
      try {
        res = db.exec('SELECT CAST(id AS TEXT), name, config FROM notetypes');
      } catch {
        res = db.exec('SELECT CAST(id AS TEXT), name FROM notetypes');
      }
      if (res.length) {
        for (const row of res[0].values) {
          const id = String(row[0] ?? '');
          const name = String(row[1] ?? '').trim();
          const configBlob = row[2];
          const flds = (fieldsByNtid.get(id) || [])
            .sort((a, b) => a.ord - b.ord)
            .map((f) => f.name);
          const templates = templatesByNtid.get(id) || new Map<number, ApkgTemplate>();
          const hasClozeTemplate = Array.from(templates.values()).some((t) => /\{\{\s*cloze:/i.test(t.qfmt));
          const isCloze =
            decodeNotetypeConfigIsCloze(configBlob) || hasClozeTemplate || /cloze|omiss/i.test(name);
          if (id) {
            map.set(id, { name, isCloze, fieldNames: flds, templates });
          }
        }
      }
    } catch {
      // fallback abaixo
    }
  }

  // Schema clássico: JSON em `col.models`
  if (map.size === 0 && hasTable(db, 'col')) {
    try {
      const res = db.exec('SELECT models FROM col LIMIT 1');
      const rawJson = res[0]?.values?.[0]?.[0];
      if (typeof rawJson === 'string' && rawJson.trim()) {
        const parsed = JSON.parse(rawJson) as Record<
          string,
          {
            name?: string;
            type?: number;
            flds?: { name?: string; ord?: number }[];
            tmpls?: { name?: string; ord?: number; qfmt?: string; afmt?: string }[];
          }
        >;
        for (const [id, obj] of Object.entries(parsed)) {
          const name = String(obj?.name || '').trim();
          const fieldNames = Array.isArray(obj?.flds)
            ? [...obj.flds]
                .sort((a, b) => (a.ord ?? 0) - (b.ord ?? 0))
                .map((f) => String(f?.name || '').trim())
            : [];
          const templates = new Map<number, ApkgTemplate>();
          if (Array.isArray(obj?.tmpls)) {
            for (let i = 0; i < obj.tmpls.length; i++) {
              const t = obj.tmpls[i];
              const ord = typeof t?.ord === 'number' ? t.ord : i;
              templates.set(ord, {
                ord,
                name: String(t?.name || '').trim(),
                qfmt: String(t?.qfmt || ''),
                afmt: String(t?.afmt || ''),
              });
            }
          }
          const hasClozeTemplate = Array.from(templates.values()).some((t) => /\{\{\s*cloze:/i.test(t.qfmt));
          const isCloze = obj?.type === 1 || hasClozeTemplate || /cloze|omiss/i.test(name);
          if (id) map.set(id, { name, isCloze, fieldNames, templates });
        }
      }
    } catch {
      // ignora
    }
  }

  return map;
}

function isAnkiStubNote(frontText: string): boolean {
  const low = frontText.toLowerCase();
  return (
    low.includes('please update to the latest anki version') ||
    low.includes('atualize para a versão mais recente do anki')
  );
}

/**
 * Decodifica pacotes nativos do Anki (.apkg e .colpkg), suportando tanto
 * o formato moderno compactado com Zstandard (collection.anki21b) quanto
 * os formatos clássicos (collection.anki21 e collection.anki2), incluindo
 * templates reais dos cartões (`qfmt`/`afmt`), múltiplos cartões (`ord`) e imagens embutidas.
 */
export async function parseApkgFile(buffer: ArrayBuffer | Uint8Array): Promise<ParsedAnkiImport> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!isZipBuffer(bytes)) {
    return {
      cards: [],
      format: 'apkg',
      detectedDecks: [],
      hasDeckColumn: false,
      skippedCount: 0,
      error: 'O arquivo selecionado não é um pacote .apkg válido do Anki.',
    };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return {
      cards: [],
      format: 'apkg',
      detectedDecks: [],
      hasDeckColumn: false,
      skippedCount: 0,
      error: 'Não foi possível abrir o arquivo .apkg (arquivo corrompido ou formato não suportado).',
    };
  }

  // Ordem de prioridade: anki21b (moderno, zstd) -> anki21 -> anki2
  const entry21b = zip.file('collection.anki21b');
  const entry21 = zip.file('collection.anki21');
  const entry2 = zip.file('collection.anki2');

  let dbBytes: Uint8Array | null = null;
  try {
    if (entry21b) {
      const compressed = await entry21b.async('uint8array');
      dbBytes = isSqliteBuffer(compressed) ? compressed : zstdDecompress(compressed);
    } else if (entry21) {
      dbBytes = await entry21.async('uint8array');
    } else if (entry2) {
      dbBytes = await entry2.async('uint8array');
    }
  } catch (err) {
    return {
      cards: [],
      format: 'apkg',
      detectedDecks: [],
      hasDeckColumn: false,
      skippedCount: 0,
      error: `Falha ao descompactar a base de dados do Anki: ${err instanceof Error ? err.message : 'erro desconhecido'}.`,
    };
  }

  if (!dbBytes || !isSqliteBuffer(dbBytes)) {
    return {
      cards: [],
      format: 'apkg',
      detectedDecks: [],
      hasDeckColumn: false,
      skippedCount: 0,
      error: 'Nenhuma base de dados válida do Anki (collection.anki2/21/21b) foi encontrada neste .apkg.',
    };
  }

  const inlineImages = await createApkgImageInliner(zip);
  const SQL = await getSqlJs();
  const db = new SQL.Database(dbBytes);

  try {
    if (!hasTable(db, 'notes')) {
      return {
        cards: [],
        format: 'apkg',
        detectedDecks: [],
        hasDeckColumn: false,
        skippedCount: 0,
        error: 'Este arquivo .apkg não contém a tabela de notas do Anki.',
      };
    }

    const deckMap = readDecksMap(db);
    const modelMap = readModelsMap(db);

    const MS_DAY = 24 * 60 * 60 * 1000;
    const nowMs = Date.now();
    let colCrtSec = Math.floor(nowMs / 1000);
    if (hasTable(db, 'col')) {
      try {
        const crtRes = db.exec('SELECT crt FROM col LIMIT 1');
        const v = Number(crtRes[0]?.values?.[0]?.[0]);
        if (Number.isFinite(v) && v > 0) colCrtSec = v;
      } catch {
        // usa data atual como fallback
      }
    }

    const convertAnkiScheduling = (row: {
      type: number;
      queue: number;
      due: number;
      ivl: number;
      factor: number;
      reps: number;
      lapses: number;
    }): ImportedCardScheduling | undefined => {
      const hasProgress =
        row.reps > 0 ||
        row.lapses > 0 ||
        row.ivl !== 0 ||
        row.type === 1 ||
        row.type === 2 ||
        row.type === 3;
      if (!hasProgress) return undefined;

      const state =
        row.type === 2
          ? 'review'
          : row.type === 3
            ? 'relearning'
            : row.type === 1
              ? 'learning'
              : 'new';

      const scheduledDays = row.ivl > 0 ? Math.max(1, Math.round(row.ivl)) : 0;
      let dueAt = nowMs;
      if (state === 'review') {
        if (Number.isFinite(row.due) && row.due >= -36500 && row.due <= 365000) {
          dueAt = (colCrtSec + row.due * 86400) * 1000;
        } else {
          dueAt = nowMs + scheduledDays * MS_DAY;
        }
      } else if (state === 'learning' || state === 'relearning') {
        if (Number.isFinite(row.due) && row.due > 1_000_000_000) {
          dueAt = row.due * 1000;
        } else if (Number.isFinite(row.due) && row.due > 0 && row.due < 365000) {
          dueAt = (colCrtSec + row.due * 86400) * 1000;
        } else if (row.ivl < 0) {
          dueAt = nowMs + Math.abs(row.ivl) * 1000;
        }
      }

      const stability = scheduledDays > 0 ? Number(Math.max(0.4, scheduledDays).toFixed(4)) : undefined;
      const difficulty =
        Number.isFinite(row.factor) && row.factor >= 1000
          ? Number(Math.max(1, Math.min(10, 10 - (row.factor - 1300) / 200)).toFixed(4))
          : undefined;

      return {
        state,
        dueAt,
        scheduledDays,
        reps: Math.max(0, Math.round(row.reps)),
        lapses: Math.max(0, Math.round(row.lapses)),
        stability,
        difficulty,
      };
    };

    // Mapear cada nota (nid) aos seus cartões reais ({ did, ord, scheduling }), usando odid para baralhos filtrados
    interface ApkgCardRow {
      did: string;
      ord: number;
      scheduling?: ImportedCardScheduling;
    }
    const cardsByNid = new Map<string, ApkgCardRow[]>();
    if (hasTable(db, 'cards')) {
      let cardRows: ReturnType<typeof db.exec> = [];
      let hasSchedCols = false;
      try {
        cardRows = db.exec(
          'SELECT CAST(nid AS TEXT), CAST(CASE WHEN odid != 0 THEN odid ELSE did END AS TEXT), ord, type, queue, due, ivl, factor, reps, lapses FROM cards ORDER BY ord ASC',
        );
        hasSchedCols = true;
      } catch {
        try {
          cardRows = db.exec(
            'SELECT CAST(nid AS TEXT), CAST(did AS TEXT), ord, type, queue, due, ivl, factor, reps, lapses FROM cards ORDER BY ord ASC',
          );
          hasSchedCols = true;
        } catch {
          try {
            cardRows = db.exec(
              'SELECT CAST(nid AS TEXT), CAST(CASE WHEN odid != 0 THEN odid ELSE did END AS TEXT), ord FROM cards ORDER BY ord ASC',
            );
          } catch {
            try {
              cardRows = db.exec('SELECT CAST(nid AS TEXT), CAST(did AS TEXT), ord FROM cards ORDER BY ord ASC');
            } catch {
              cardRows = db.exec('SELECT CAST(nid AS TEXT), CAST(did AS TEXT), 0 FROM cards');
            }
          }
        }
      }
      if (cardRows.length) {
        for (const row of cardRows[0].values) {
          const nid = String(row[0] ?? '');
          const did = String(row[1] ?? '');
          const ord = Number(row[2] ?? 0);
          if (!nid) continue;
          const scheduling = hasSchedCols
            ? convertAnkiScheduling({
                type: Number(row[3] ?? 0),
                queue: Number(row[4] ?? 0),
                due: Number(row[5] ?? 0),
                ivl: Number(row[6] ?? 0),
                factor: Number(row[7] ?? 0),
                reps: Number(row[8] ?? 0),
                lapses: Number(row[9] ?? 0),
              })
            : undefined;
          let list = cardsByNid.get(nid);
          if (!list) {
            list = [];
            cardsByNid.set(nid, list);
          }
          list.push({ did, ord, scheduling });
        }
      }
    }

    let noteRows: ReturnType<typeof db.exec> = [];
    let hasGuidCol = false;
    try {
      noteRows = db.exec('SELECT CAST(id AS TEXT), guid, CAST(mid AS TEXT), tags, flds FROM notes');
      hasGuidCol = true;
    } catch {
      noteRows = db.exec('SELECT CAST(id AS TEXT), CAST(mid AS TEXT), tags, flds FROM notes');
    }
    const rawNotes: { nid: string; guid?: string; mid: string; rawTags: string; fields: string[] }[] = [];
    const fieldsByModel = new Map<string, string[][]>();

    if (noteRows.length) {
      for (const row of noteRows[0].values) {
        const nid = String(row[0] ?? '');
        const guid = hasGuidCol ? (String(row[1] ?? '').trim() || undefined) : undefined;
        const mid = String((hasGuidCol ? row[2] : row[1]) ?? '');
        const rawTags = String((hasGuidCol ? row[3] : row[2]) ?? '').trim();
        const rawFlds = String((hasGuidCol ? row[4] : row[3]) ?? '');
        const fields = rawFlds.split('\x1f');
        rawNotes.push({ nid, guid, mid, rawTags, fields });
        let sample = fieldsByModel.get(mid);
        if (!sample) {
          sample = [];
          fieldsByModel.set(mid, sample);
        }
        if (sample.length < 200) sample.push(fields);
      }
    }

    // Detectar estatisticamente coluna de cabeçalho repetida por modelo (ex.: "Ortografia" na col 0)
    const leadingHeaderByModel = new Map<string, number>();
    for (const [mid, sampleRows] of fieldsByModel.entries()) {
      leadingHeaderByModel.set(mid, detectLeadingHeaderColumn(sampleRows));
    }

    const cards: ImportedCardDraft[] = [];
    let skippedCount = 0;
    let hasScheduling = false;

    for (const note of rawNotes) {
      const model = modelMap.get(note.mid);
      const leadingHeaderIndex = leadingHeaderByModel.get(note.mid) ?? -1;

      // Resolver imagens embutidas nos campos antes de normalizar
      const fieldsWithImages = await Promise.all(note.fields.map((f) => inlineImages(f)));

      const tags = note.rawTags
        ? Array.from(new Set(note.rawTags.split(/\s+/).map((t) => t.trim()).filter(Boolean)))
        : [];

      const noteCards = cardsByNid.get(note.nid) || [];

      if (model?.isCloze) {
        // Para notas Cloze, o Vértice gera automaticamente c1, c2, ... a partir da nota; emitir 1 rascunho por nota
        const firstCard = noteCards[0];
        const tpl = model.templates.get(0) ?? Array.from(model.templates.values())[0];
        const resolved = resolveAnkiNoteFields(fieldsWithImages, {
          fieldNames: model.fieldNames,
          qfmt: tpl?.qfmt,
          afmt: tpl?.afmt,
          isClozeModel: true,
          leadingHeaderIndex,
          isHtml: true,
        });

        if (!resolved || isAnkiStubNote(stripHtmlToText(resolved.front))) {
          skippedCount++;
          continue;
        }

        const schedulingByCloze: Record<number, ImportedCardScheduling> = {};
        for (const nc of noteCards) {
          if (nc.scheduling) {
            schedulingByCloze[nc.ord + 1] = nc.scheduling;
            hasScheduling = true;
          }
        }
        const deckPath = firstCard?.did ? deckMap.get(firstCard.did) : undefined;
        cards.push({
          kind: resolved.kind,
          header: resolved.header,
          front: resolved.front,
          back: resolved.back,
          extra: resolved.extra,
          tags,
          deckPath: deckPath || undefined,
          noteType: model.name || undefined,
          guid: note.guid,
          schedulingByCloze: Object.keys(schedulingByCloze).length ? schedulingByCloze : undefined,
        });
        continue;
      }

      // Para notas Básicas / Multi-card: iterar pelos `ord` ativos da tabela `cards` (usando o template exato de cada card!)
      const activeCardTargets: { did?: string; ord: number; scheduling?: ImportedCardScheduling }[] = [];
      if (noteCards.length > 0) {
        const seenOrd = new Set<number>();
        for (const nc of noteCards) {
          if (seenOrd.has(nc.ord)) continue;
          seenOrd.add(nc.ord);
          activeCardTargets.push({ did: nc.did, ord: nc.ord, scheduling: nc.scheduling });
        }
      } else {
        activeCardTargets.push({ ord: 0 });
      }

      let emittedForNote = 0;
      for (const target of activeCardTargets) {
        const tpl = model?.templates.get(target.ord) ?? (target.ord === 0 ? model?.templates.get(0) : undefined);
        const resolved = resolveAnkiNoteFields(fieldsWithImages, {
          fieldNames: model?.fieldNames,
          qfmt: tpl?.qfmt,
          afmt: tpl?.afmt,
          isClozeModel: false,
          leadingHeaderIndex,
          isHtml: true,
        });

        if (!resolved || isAnkiStubNote(stripHtmlToText(resolved.front))) {
          continue;
        }

        let schedulingByCloze: Record<number, ImportedCardScheduling> | undefined;
        if (resolved.kind === 'cloze') {
          const map: Record<number, ImportedCardScheduling> = {};
          for (const nc of noteCards) {
            if (nc.scheduling) {
              map[nc.ord + 1] = nc.scheduling;
              hasScheduling = true;
            }
          }
          if (Object.keys(map).length) schedulingByCloze = map;
        } else if (target.scheduling) {
          hasScheduling = true;
        }

        const deckPath = target.did ? deckMap.get(target.did) : undefined;
        cards.push({
          kind: resolved.kind,
          header: resolved.header,
          front: resolved.front,
          back: resolved.back,
          extra: resolved.extra,
          tags,
          deckPath: deckPath || undefined,
          noteType: model?.name || undefined,
          guid: note.guid
            ? (resolved.kind !== 'cloze' && activeCardTargets.length > 1 ? `${note.guid}#${target.ord}` : note.guid)
            : undefined,
          scheduling: resolved.kind === 'cloze' ? undefined : target.scheduling,
          schedulingByCloze,
        });
        emittedForNote++;

        // Se o campo já se revelou Cloze (mesmo em modelo sem flag Cloze), não duplicar por ord
        if (resolved.kind === 'cloze') break;
      }

      if (emittedForNote === 0) {
        skippedCount++;
      }
    }

    const deckPaths = cards.map((c) => c.deckPath).filter((p): p is string => Boolean(p));
    const hierarchy = extractDeckHierarchy(deckPaths);
    const deckCounts = new Map<string, number>();

    for (const c of cards) {
      if (c.deckPath) {
        const h = hierarchy.get(c.deckPath);
        if (h) {
          c.deckSubject = h.subject;
          c.deckTopic = h.topic;
        }
        deckCounts.set(c.deckPath, (deckCounts.get(c.deckPath) || 0) + 1);
      }
    }

    const detectedDecks: DetectedAnkiDeck[] = Array.from(deckCounts.entries())
      .map(([deckPath, count]) => ({
        deckPath,
        suggestedSubject: hierarchy.get(deckPath)?.subject || deckPath,
        count,
      }))
      .sort((a, b) => a.suggestedSubject.localeCompare(b.suggestedSubject, 'pt-BR', { sensitivity: 'base' }));

    return {
      cards,
      format: 'apkg',
      detectedDecks,
      hasDeckColumn: detectedDecks.length > 0,
      hasScheduling,
      skippedCount,
    };
  } finally {
    db.close();
  }
}
