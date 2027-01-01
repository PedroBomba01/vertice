// Preparação de metadados para sincronização futura (sem ativar sync):
// garante que cada item tenha `id`, `updatedAt` (data de alteração) e `deletedAt`
// (marca de exclusão: null quando ativo, timestamp quando excluído), com cópia
// de segurança obrigatória antes de migrar dados antigos.

import type { Data, SyncEntityType, SyncMeta, SyncTombstone } from './types';
import { uid } from './util';

export const CURRENT_SYNC_SCHEMA_VERSION = 1;

type SyncRecord = { id?: string } & SyncMeta & Record<string, unknown>;

function isValidTs(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function inferUpdatedAt(item: SyncRecord, fallbackNow: number): number {
  const candidates = [
    item.updatedAt,
    item.doneAt,
    item.lastReviewAt,
    item.lastReadAt,
    item.openedAt,
    item.createdAt,
    item.addedAt,
    item.reviewedAt,
    item.at,
    item.start,
    item.deletedAt,
  ];
  for (const c of candidates) {
    if (isValidTs(c)) return c;
  }
  return fallbackNow;
}

function recordNeedsMeta(item: SyncRecord): boolean {
  if (typeof item.id !== 'string' || !item.id.trim()) return true;
  if (!isValidTs(item.updatedAt)) return true;
  if (item.deletedAt !== null && !isValidTs(item.deletedAt)) return true;
  return false;
}

function normalizeRecord<T extends SyncRecord>(
  item: T,
  fallbackNow: number,
  counter: { count: number },
  preserveDeletedAt?: number,
): T {
  const needsId = typeof item.id !== 'string' || !item.id.trim();
  const needsUpdated = !isValidTs(item.updatedAt);
  const targetDeletedAt =
    preserveDeletedAt !== undefined
      ? preserveDeletedAt
      : isValidTs(item.deletedAt)
        ? item.deletedAt
        : null;
  const needsDeleted = item.deletedAt !== targetDeletedAt;

  if (!needsId && !needsUpdated && !needsDeleted) {
    return item;
  }

  counter.count++;
  return {
    ...item,
    id: needsId ? uid() : item.id,
    updatedAt: needsUpdated ? inferUpdatedAt(item, fallbackNow) : item.updatedAt,
    deletedAt: targetDeletedAt,
  };
}

function listNeedsMeta(list: unknown): boolean {
  if (!Array.isArray(list)) return false;
  for (const item of list) {
    if (item && typeof item === 'object' && recordNeedsMeta(item as SyncRecord)) return true;
  }
  return false;
}

export function needsSyncMigration(data: Data): boolean {
  if ((data.syncSchemaVersion ?? 0) < CURRENT_SYNC_SCHEMA_VERSION) return true;
  if (!Array.isArray(data.syncTombstones)) return true;
  if (listNeedsMeta(data.subjects)) return true;
  for (const s of data.subjects || []) {
    if (listNeedsMeta(s.topics)) return true;
  }
  if (listNeedsMeta(data.tasks)) return true;
  if (listNeedsMeta(data.sessions)) return true;
  if (listNeedsMeta(data.stations)) return true;
  if (listNeedsMeta(data.playlists)) return true;
  for (const pl of data.playlists || []) {
    if (listNeedsMeta(pl.tracks)) return true;
  }
  if (listNeedsMeta(data.pdfs)) return true;
  if (listNeedsMeta(data.essays)) return true;
  if (listNeedsMeta(data.essayThemes)) return true;
  if (listNeedsMeta(data.questions)) return true;
  if (listNeedsMeta(data.questionLogs)) return true;
  if (listNeedsMeta(data.summaries)) return true;
  if (listNeedsMeta(data.flashcards)) return true;
  if (listNeedsMeta(data.flashcardLogs)) return true;
  if (listNeedsMeta(data.trash)) return true;
  return false;
}

export interface MigrateSyncOptions {
  now?: number;
  /** Deve salvar uma cópia de segurança dos dados antes da migração. Se retornar false ou lançar erro, a migração é cancelada. */
  createBackup: (snapshot: Data) => Promise<boolean> | boolean;
}

export interface MigrateSyncResult {
  data: Data;
  migrated: boolean;
  backupCreated: boolean;
  itemsUpdated: number;
  error?: string;
}

export async function migrateDataForSync(
  rawData: Data,
  opts: MigrateSyncOptions,
): Promise<MigrateSyncResult> {
  if (!needsSyncMigration(rawData)) {
    return { data: rawData, migrated: false, backupCreated: false, itemsUpdated: 0 };
  }

  let snapshot: Data;
  try {
    snapshot = JSON.parse(JSON.stringify(rawData)) as Data;
  } catch (err) {
    return {
      data: rawData,
      migrated: false,
      backupCreated: false,
      itemsUpdated: 0,
      error: `Falha ao preparar cópia de segurança antes da migração: ${String((err as Error)?.message || err)}`,
    };
  }

  try {
    const backedUp = await opts.createBackup(snapshot);
    if (!backedUp) {
      return {
        data: rawData,
        migrated: false,
        backupCreated: false,
        itemsUpdated: 0,
        error: 'Não foi possível criar a cópia de segurança antes da migração.',
      };
    }
  } catch (err) {
    return {
      data: rawData,
      migrated: false,
      backupCreated: false,
      itemsUpdated: 0,
      error: `Erro na cópia de segurança antes da migração: ${String((err as Error)?.message || err)}`,
    };
  }

  const now = opts.now ?? Date.now();
  const counter = { count: 0 };

  const subjects = (rawData.subjects || []).map((s) => {
    const normSubj = normalizeRecord(s as unknown as SyncRecord, now, counter) as unknown as typeof s;
    const topics = (normSubj.topics || []).map((t) =>
      normalizeRecord(t as unknown as SyncRecord, now, counter) as unknown as typeof t,
    );
    return { ...normSubj, topics };
  });

  const playlists = (rawData.playlists || []).map((pl) => {
    const normPl = normalizeRecord(pl as unknown as SyncRecord, now, counter) as unknown as typeof pl;
    const tracks = (normPl.tracks || []).map((tr) =>
      normalizeRecord(tr as unknown as SyncRecord, now, counter) as unknown as typeof tr,
    );
    return { ...normPl, tracks };
  });

  const normalizeArray = <T>(arr: T[] | undefined): T[] =>
    (arr || []).map((item) => normalizeRecord(item as unknown as SyncRecord, now, counter) as unknown as T);

  const trash = (rawData.trash || []).map((item) => {
    const delAt = isValidTs(item.deletedAt) ? item.deletedAt : now;
    return normalizeRecord(item as unknown as SyncRecord, now, counter, delAt) as unknown as typeof item;
  });

  const migratedData: Data = {
    ...rawData,
    syncSchemaVersion: CURRENT_SYNC_SCHEMA_VERSION,
    syncTombstones: Array.isArray(rawData.syncTombstones) ? [...rawData.syncTombstones] : [],
    subjects,
    tasks: normalizeArray(rawData.tasks),
    sessions: normalizeArray(rawData.sessions),
    stations: normalizeArray(rawData.stations),
    playlists,
    pdfs: normalizeArray(rawData.pdfs),
    essays: normalizeArray(rawData.essays),
    essayThemes: normalizeArray(rawData.essayThemes),
    questions: normalizeArray(rawData.questions),
    questionLogs: normalizeArray(rawData.questionLogs),
    summaries: normalizeArray(rawData.summaries),
    flashcards: normalizeArray(rawData.flashcards),
    flashcardLogs: normalizeArray(rawData.flashcardLogs),
    trash,
  };

  return {
    data: migratedData,
    migrated: true,
    backupCreated: true,
    itemsUpdated: counter.count,
  };
}

function diffCollection<T extends { id: string; updatedAt?: number; deletedAt?: number | null }>(
  entity: SyncEntityType,
  prevList: T[] | undefined,
  nextList: T[] | undefined,
  now: number,
  tombstonesMap: Map<string, SyncTombstone>,
): T[] | undefined {
  if (prevList === nextList) return nextList;
  if (!Array.isArray(nextList)) return nextList;

  const prevById = new Map<string, T>();
  for (const item of prevList || []) {
    if (item?.id) prevById.set(item.id, item);
  }

  const nextIds = new Set<string>();
  let touched = false;

  const stamped = nextList.map((item) => {
    const id = typeof item.id === 'string' && item.id.trim() ? item.id : uid();
    nextIds.add(id);
    // Se um item voltou (ex.: restaurado da lixeira), remove o tombstone antigo e atualiza updatedAt
    const tombKey = `${entity}:${id}`;
    const wasTombstoned = tombstonesMap.has(tombKey);
    if (wasTombstoned) tombstonesMap.delete(tombKey);

    const prevItem = prevById.get(id);
    if (!wasTombstoned && prevItem === item && isValidTs(item.updatedAt) && item.deletedAt === null) {
      return item;
    }

    const changed = wasTombstoned || !prevItem || prevItem !== item;
    if (!changed && isValidTs(item.updatedAt) && item.deletedAt === null) {
      return item;
    }

    touched = true;
    const nextUpdatedAt = wasTombstoned
      ? now
      : changed
        ? (isValidTs(item.updatedAt) && item.updatedAt !== prevItem?.updatedAt ? item.updatedAt : now)
        : (isValidTs(item.updatedAt) ? item.updatedAt : now);

    return {
      ...item,
      id,
      updatedAt: nextUpdatedAt,
      deletedAt: null,
    };
  });

  for (const prevItem of prevList || []) {
    if (prevItem?.id && !nextIds.has(prevItem.id)) {
      tombstonesMap.set(`${entity}:${prevItem.id}`, {
        id: prevItem.id,
        entity,
        updatedAt: now,
        deletedAt: now,
      });
    }
  }

  return touched ? stamped : nextList;
}

/**
 * Carimba `updatedAt` em itens criados/editados e registra `deletedAt` em
 * `syncTombstones` quando itens são excluídos. Rápido: só inspeciona listas que mudaram.
 */
export function stampSyncChanges(prev: Data, next: Data, now = Date.now()): Data {
  const tombstonesMap = new Map<string, SyncTombstone>();
  for (const tb of next.syncTombstones || prev.syncTombstones || []) {
    if (tb?.id && tb?.entity) {
      tombstonesMap.set(`${tb.entity}:${tb.id}`, tb);
    }
  }
  const initialSize = tombstonesMap.size;
  const initialSnapshot = Array.from(tombstonesMap.values());

  let subjects = next.subjects;
  if (prev.subjects !== next.subjects) {
    const prevSubjMap = new Map((prev.subjects || []).map((s) => [s.id, s]));
    const stampedSubjs = diffCollection('subject', prev.subjects, next.subjects, now, tombstonesMap) || [];
    subjects = stampedSubjs.map((s) => {
      const prevSubj = prevSubjMap.get(s.id);
      const stampedTopics = diffCollection('topic', prevSubj?.topics, s.topics, now, tombstonesMap) || [];
      return stampedTopics === s.topics ? s : { ...s, topics: stampedTopics };
    });
    // Se uma matéria inteira foi removida, registra tombstones dos seus assuntos também
    const nextSubjIds = new Set(subjects.map((s) => s.id));
    for (const oldS of prev.subjects || []) {
      if (!nextSubjIds.has(oldS.id)) {
        for (const oldT of oldS.topics || []) {
          if (oldT.id) {
            tombstonesMap.set(`topic:${oldT.id}`, {
              id: oldT.id,
              entity: 'topic',
              updatedAt: now,
              deletedAt: now,
            });
          }
        }
      }
    }
  }

  let playlists = next.playlists;
  if (prev.playlists !== next.playlists && Array.isArray(next.playlists)) {
    const prevPlMap = new Map((prev.playlists || []).map((p) => [p.id, p]));
    const stampedPls = diffCollection('playlist', prev.playlists, next.playlists, now, tombstonesMap) || [];
    playlists = stampedPls.map((pl) => {
      const prevPl = prevPlMap.get(pl.id);
      const stampedTracks = diffCollection('playlistTrack', prevPl?.tracks, pl.tracks, now, tombstonesMap) || [];
      return stampedTracks === pl.tracks ? pl : { ...pl, tracks: stampedTracks };
    });
  }

  const tasks = diffCollection('task', prev.tasks, next.tasks, now, tombstonesMap) || [];
  const sessions = diffCollection('session', prev.sessions, next.sessions, now, tombstonesMap) || [];
  const stations = diffCollection('station', prev.stations, next.stations, now, tombstonesMap) || [];
  const pdfs = diffCollection('pdf', prev.pdfs, next.pdfs, now, tombstonesMap);
  const essays = diffCollection('essay', prev.essays, next.essays, now, tombstonesMap);
  const essayThemes = diffCollection('essayTheme', prev.essayThemes, next.essayThemes, now, tombstonesMap);
  const questions = diffCollection('question', prev.questions, next.questions, now, tombstonesMap);
  const questionLogs = diffCollection('questionLog', prev.questionLogs, next.questionLogs, now, tombstonesMap);
  const summaries = diffCollection('summary', prev.summaries, next.summaries, now, tombstonesMap);
  const flashcards = diffCollection('flashcard', prev.flashcards, next.flashcards, now, tombstonesMap);
  const flashcardLogs = diffCollection('flashcardLog', prev.flashcardLogs, next.flashcardLogs, now, tombstonesMap);

  const nextTombstones = Array.from(tombstonesMap.values());
  const tombstonesChanged =
    nextTombstones.length !== initialSize ||
    nextTombstones.some((t, i) => initialSnapshot[i]?.id !== t.id || initialSnapshot[i]?.deletedAt !== t.deletedAt);

  const nothingChanged =
    subjects === next.subjects &&
    playlists === next.playlists &&
    tasks === next.tasks &&
    sessions === next.sessions &&
    stations === next.stations &&
    pdfs === next.pdfs &&
    essays === next.essays &&
    essayThemes === next.essayThemes &&
    questions === next.questions &&
    questionLogs === next.questionLogs &&
    summaries === next.summaries &&
    flashcards === next.flashcards &&
    flashcardLogs === next.flashcardLogs &&
    !tombstonesChanged &&
    next.syncSchemaVersion === CURRENT_SYNC_SCHEMA_VERSION;

  if (nothingChanged) return next;

  return {
    ...next,
    syncSchemaVersion: CURRENT_SYNC_SCHEMA_VERSION,
    syncTombstones: nextTombstones,
    subjects,
    playlists,
    tasks,
    sessions,
    stations,
    pdfs,
    essays,
    essayThemes,
    questions,
    questionLogs,
    summaries,
    flashcards,
    flashcardLogs,
  };
}
