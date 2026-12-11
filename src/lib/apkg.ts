import JSZip from 'jszip';
import { decompress as zstdDecompress } from 'fzstd';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { stripHtmlToText } from './fsrs';
import {
  extractDeckHierarchy,
  resolveAnkiNoteFields,
  type DetectedAnkiDeck,
  type ImportedCardDraft,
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

function readDecksMap(db: InstanceType<SqlJsStatic['Database']>): Map<string, string> {
  const map = new Map<string, string>();

  // Schema moderno do Anki (collection.anki21b / schema v18): tabela `decks`
  if (hasTable(db, 'decks')) {
    try {
      const res = db.exec('SELECT id, name FROM decks');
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

function readModelsMap(
  db: InstanceType<SqlJsStatic['Database']>,
): Map<string, { name: string; isCloze: boolean; fieldNames: string[] }> {
  const map = new Map<string, { name: string; isCloze: boolean; fieldNames: string[] }>();

  // Schema moderno (schema v18): tabelas `notetypes` e `fields`
  if (hasTable(db, 'notetypes')) {
    try {
      const fieldsByNtid = new Map<string, { ord: number; name: string }[]>();
      if (hasTable(db, 'fields')) {
        const fRes = db.exec('SELECT ntid, ord, name FROM fields');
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

      const res = db.exec('SELECT id, name FROM notetypes');
      if (res.length) {
        for (const row of res[0].values) {
          const id = String(row[0] ?? '');
          const name = String(row[1] ?? '').trim();
          const flds = (fieldsByNtid.get(id) || [])
            .sort((a, b) => a.ord - b.ord)
            .map((f) => f.name);
          if (id) {
            map.set(id, { name, isCloze: /cloze|omiss/i.test(name), fieldNames: flds });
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
          { name?: string; type?: number; flds?: { name?: string; ord?: number }[] }
        >;
        for (const [id, obj] of Object.entries(parsed)) {
          const name = String(obj?.name || '').trim();
          const isCloze = obj?.type === 1 || /cloze|omiss/i.test(name);
          const fieldNames = Array.isArray(obj?.flds)
            ? [...obj.flds]
                .sort((a, b) => (a.ord ?? 0) - (b.ord ?? 0))
                .map((f) => String(f?.name || '').trim())
            : [];
          if (id) map.set(id, { name, isCloze, fieldNames });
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
 * os formatos clássicos (collection.anki21 e collection.anki2).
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

    // Mapear cada nota (nid) ao baralho (did) do seu primeiro card
    const noteDeckMap = new Map<string, string>();
    if (hasTable(db, 'cards')) {
      const cardRows = db.exec('SELECT nid, did FROM cards');
      if (cardRows.length) {
        for (const row of cardRows[0].values) {
          const nid = String(row[0] ?? '');
          const did = String(row[1] ?? '');
          if (nid && did && !noteDeckMap.has(nid)) {
            noteDeckMap.set(nid, did);
          }
        }
      }
    }

    const noteRows = db.exec('SELECT id, guid, mid, tags, flds FROM notes');
    const cards: ImportedCardDraft[] = [];
    let skippedCount = 0;

    if (noteRows.length) {
      for (const row of noteRows[0].values) {
        const nid = String(row[0] ?? '');
        const guid = String(row[1] ?? '').trim() || undefined;
        const mid = String(row[2] ?? '');
        const rawTags = String(row[3] ?? '').trim();
        const rawFlds = String(row[4] ?? '');

        const fields = rawFlds.split('\x1f');
        const model = modelMap.get(mid);
        const resolved = resolveAnkiNoteFields(fields, {
          fieldNames: model?.fieldNames,
          isHtml: true,
        });

        if (!resolved || isAnkiStubNote(stripHtmlToText(resolved.front))) {
          skippedCount++;
          continue;
        }

        const did = noteDeckMap.get(nid);
        const deckPath = did ? deckMap.get(did) : undefined;
        const tags = rawTags
          ? Array.from(new Set(rawTags.split(/\s+/).map((t) => t.trim()).filter(Boolean)))
          : [];

        cards.push({
          kind: resolved.kind,
          header: resolved.header,
          front: resolved.front,
          back: resolved.back,
          extra: resolved.extra,
          tags,
          deckPath: deckPath || undefined,
          noteType: model?.name || undefined,
          guid,
        });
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
      skippedCount,
    };
  } finally {
    db.close();
  }
}
