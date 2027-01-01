// Persistência em IndexedDB para o modo web (celular e navegador),
// com migração segura do localStorage (verifica a cópia antes de apagar o antigo),
// solicitação de armazenamento persistente e aviso claro quando faltar espaço.

export type WebDbStoreName = 'kv' | 'flashcardImages' | 'summaryAssets' | 'pdfNotes';

const ALL_STORES: WebDbStoreName[] = ['kv', 'flashcardImages', 'summaryAssets', 'pdfNotes'];

export const WEB_DB_NAME = 'vertice-web-db';
export const WEB_DB_VERSION = 1;
export const WEB_DATA_KEY = 'vertice-data';
export const WEB_FC_LOGS_KEY = 'vertice-flashcard-logs';
export const WEB_SUMMARY_ASSET_PREFIX = 'vertice-summary-assets:';
export const WEB_PDF_NOTES_PREFIX = 'vertice-pdf:';

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface NavigatorStorageLike {
  persist?: () => Promise<boolean>;
  persisted?: () => Promise<boolean>;
  estimate?: () => Promise<{ usage?: number; quota?: number }>;
}

export interface WebDbBackend {
  get<T = unknown>(store: WebDbStoreName, key: string): Promise<T | undefined>;
  put<T = unknown>(store: WebDbStoreName, key: string, value: T): Promise<void>;
  delete(store: WebDbStoreName, key: string): Promise<void>;
  getAllEntries<T = unknown>(store: WebDbStoreName): Promise<Array<[string, T]>>;
  clear(store: WebDbStoreName): Promise<void>;
}

export interface WebWriteResult {
  ok: boolean;
  error?: string;
  quotaExceeded?: boolean;
}

export interface WebMigrationResult {
  migrated: boolean;
  verified: boolean;
  keysMigrated: number;
  keysRemoved: number;
  quotaExceeded?: boolean;
  error?: string;
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    const msg = String(err || '');
    return /quota|storage.*full|no space|disk full/i.test(msg);
  }
  const e = err as { name?: string; code?: number; message?: string };
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  if (e.code === 22 || e.code === 1014) return true;
  return /quota|storage.*full|no space|disk full/i.test(String(e.message || ''));
}

export function createIndexedDbBackend(dbName = WEB_DB_NAME): WebDbBackend {
  let dbPromise: Promise<IDBDatabase> | null = null;

  const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB indisponível neste navegador.'));
        return;
      }
      const req = indexedDB.open(dbName, WEB_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of ALL_STORES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name);
          }
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('Falha ao abrir IndexedDB.'));
      };
    });
    return dbPromise;
  };

  const withStore = async <R>(
    storeName: WebDbStoreName,
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<R> | Promise<R>,
  ): Promise<R> => {
    const db = await openDb();
    return new Promise<R>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let reqResult: R;
      let hasResult = false;
      tx.onabort = () => reject(tx.error || new Error('Transação abortada no IndexedDB.'));
      tx.onerror = () => reject(tx.error || new Error('Erro na transação do IndexedDB.'));
      tx.oncomplete = () => resolve(reqResult);

      try {
        const out = run(store);
        if (out && typeof (out as Promise<R>).then === 'function') {
          (out as Promise<R>)
            .then((v) => {
              reqResult = v;
              hasResult = true;
            })
            .catch(reject);
        } else {
          const req = out as IDBRequest<R>;
          req.onsuccess = () => {
            reqResult = req.result;
            hasResult = true;
          };
          req.onerror = () => reject(req.error || new Error('Erro na operação do IndexedDB.'));
        }
      } catch (err) {
        if (!hasResult) reject(err);
      }
    });
  };

  return {
    get<T = unknown>(storeName: WebDbStoreName, key: string): Promise<T | undefined> {
      return withStore<T | undefined>(storeName, 'readonly', (store) => store.get(key));
    },
    put<T = unknown>(storeName: WebDbStoreName, key: string, value: T): Promise<void> {
      return withStore<IDBValidKey>(storeName, 'readwrite', (store) => store.put(value, key)).then(() => undefined);
    },
    delete(storeName: WebDbStoreName, key: string): Promise<void> {
      return withStore<undefined>(storeName, 'readwrite', (store) => store.delete(key)).then(() => undefined);
    },
    async getAllEntries<T = unknown>(storeName: WebDbStoreName): Promise<Array<[string, T]>> {
      const db = await openDb();
      return new Promise<Array<[string, T]>>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const entries: Array<[string, T]> = [];
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          entries.push([String(cursor.key), cursor.value as T]);
          cursor.continue();
        };
        req.onerror = () => reject(req.error || new Error('Erro ao listar IndexedDB.'));
        tx.oncomplete = () => resolve(entries);
        tx.onerror = () => reject(tx.error || new Error('Erro ao finalizar leitura do IndexedDB.'));
      });
    },
    clear(storeName: WebDbStoreName): Promise<void> {
      return withStore<undefined>(storeName, 'readwrite', (store) => store.clear()).then(() => undefined);
    },
  };
}

export function createMemoryWebDbBackend(opts?: {
  quotaBytes?: number;
  failNextWrite?: boolean;
  corruptReadKey?: string;
}): WebDbBackend & { setQuotaBytes: (n: number | undefined) => void; setFailWrites: (v: boolean) => void } {
  const stores: Record<WebDbStoreName, Map<string, unknown>> = {
    kv: new Map(),
    flashcardImages: new Map(),
    summaryAssets: new Map(),
    pdfNotes: new Map(),
  };
  let quotaBytes = opts?.quotaBytes;
  let failWrites = Boolean(opts?.failNextWrite);

  const estimateUsedBytes = (): number => {
    let total = 0;
    for (const s of Object.values(stores)) {
      for (const [k, v] of s.entries()) {
        total += k.length * 2 + JSON.stringify(v ?? null).length * 2;
      }
    }
    return total;
  };

  return {
    setQuotaBytes(n) {
      quotaBytes = n;
    },
    setFailWrites(v) {
      failWrites = v;
    },
    async get<T = unknown>(store: WebDbStoreName, key: string): Promise<T | undefined> {
      if (opts?.corruptReadKey && key === opts.corruptReadKey && stores[store].has(key)) {
        return { corrupted: true } as unknown as T;
      }
      const val = stores[store].get(key);
      return val === undefined ? undefined : (structuredClone(val) as T);
    },
    async put<T = unknown>(store: WebDbStoreName, key: string, value: T): Promise<void> {
      if (failWrites) {
        const err = new Error('QuotaExceededError: espaço insuficiente no armazenamento local.');
        err.name = 'QuotaExceededError';
        throw err;
      }
      const nextSize = estimateUsedBytes() + key.length * 2 + JSON.stringify(value ?? null).length * 2;
      if (typeof quotaBytes === 'number' && nextSize > quotaBytes) {
        const err = new Error('QuotaExceededError: espaço insuficiente no armazenamento local.');
        err.name = 'QuotaExceededError';
        throw err;
      }
      stores[store].set(key, structuredClone(value));
    },
    async delete(store: WebDbStoreName, key: string): Promise<void> {
      stores[store].delete(key);
    },
    async getAllEntries<T = unknown>(store: WebDbStoreName): Promise<Array<[string, T]>> {
      return Array.from(stores[store].entries()).map(([k, v]) => [k, structuredClone(v) as T]);
    },
    async clear(store: WebDbStoreName): Promise<void> {
      stores[store].clear();
    },
  };
}

export interface WebStorageOptions {
  storage?: StorageLike | null;
  navigatorStorage?: NavigatorStorageLike | null;
  onQuotaError?: (message: string) => void;
}

const QUOTA_WARNING_MSG = 'Sem espaço suficiente no aparelho para salvar seus dados. Exporte um backup e libere espaço.';

function deepEqualJson(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function createWebStorage(backend: WebDbBackend, options: WebStorageOptions = {}) {
  let persistRequested = false;
  let lastQuotaWarnAt = 0;

  const getLegacyStorage = (): StorageLike | null => {
    if (options.storage !== undefined) return options.storage;
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  };

  const getNavigatorStorage = (): NavigatorStorageLike | null => {
    if (options.navigatorStorage !== undefined) return options.navigatorStorage;
    try {
      return typeof navigator !== 'undefined' && navigator.storage ? navigator.storage : null;
    } catch {
      return null;
    }
  };

  const notifyQuotaIfNeeded = (err: unknown): boolean => {
    if (!isQuotaExceededError(err)) return false;
    const now = Date.now();
    if (now - lastQuotaWarnAt > 15_000) {
      lastQuotaWarnAt = now;
      options.onQuotaError?.(QUOTA_WARNING_MSG);
    }
    return true;
  };

  async function requestPersistence(): Promise<boolean> {
    if (persistRequested) return false;
    persistRequested = true;
    const ns = getNavigatorStorage();
    if (!ns?.persist) return false;
    try {
      return Boolean(await ns.persist());
    } catch {
      return false;
    }
  }

  async function checkSpaceWarning(): Promise<{ low: boolean; usage?: number; quota?: number }> {
    const ns = getNavigatorStorage();
    if (!ns?.estimate) return { low: false };
    try {
      const est = await ns.estimate();
      const usage = est.usage ?? 0;
      const quota = est.quota ?? 0;
      if (quota > 0 && usage / quota >= 0.9) {
        options.onQuotaError?.('O armazenamento do navegador está quase cheio. Exporte um backup para não perder dados.');
        return { low: true, usage, quota };
      }
      return { low: false, usage, quota };
    } catch {
      return { low: false };
    }
  }

  /**
   * Migra dados legados do localStorage para o IndexedDB.
   * Só apaga as chaves antigas do localStorage depois de reler do IndexedDB e
   * confirmar que cada item foi copiado fielmente.
   */
  async function migrateFromLocalStorage(): Promise<WebMigrationResult> {
    const ls = getLegacyStorage();
    if (!ls) {
      return { migrated: false, verified: true, keysMigrated: 0, keysRemoved: 0 };
    }

    const legacyKeys: string[] = [];
    try {
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (!k) continue;
        if (
          k === WEB_DATA_KEY ||
          k === WEB_FC_LOGS_KEY ||
          k.startsWith(WEB_SUMMARY_ASSET_PREFIX) ||
          k.startsWith(WEB_PDF_NOTES_PREFIX)
        ) {
          legacyKeys.push(k);
        }
      }
    } catch {
      return { migrated: false, verified: false, keysMigrated: 0, keysRemoved: 0 };
    }

    if (!legacyKeys.length) {
      return { migrated: false, verified: true, keysMigrated: 0, keysRemoved: 0 };
    }

    type VerificationCheck = {
      legacyKey: string;
      verify: () => Promise<boolean>;
    };

    const checks: VerificationCheck[] = [];
    let keysMigrated = 0;

    try {
      for (const key of legacyKeys) {
        const raw = ls.getItem(key);
        if (raw === null) continue;

        if (key === WEB_DATA_KEY) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(raw);
          } catch {
            // Não apaga um JSON corrompido do localStorage
            continue;
          }
          const existing = await backend.get('kv', 'main');
          if (existing === undefined) {
            await backend.put('kv', 'main', parsed);
            keysMigrated++;
            checks.push({
              legacyKey: key,
              verify: async () => deepEqualJson(await backend.get('kv', 'main'), parsed),
            });
          } else {
            checks.push({
              legacyKey: key,
              verify: async () => (await backend.get('kv', 'main')) !== undefined,
            });
          }
        } else if (key === WEB_FC_LOGS_KEY) {
          const existing = await backend.get<string>('kv', 'flashcard-logs-jsonl');
          if (!existing || !existing.trim()) {
            await backend.put('kv', 'flashcard-logs-jsonl', raw);
            keysMigrated++;
            checks.push({
              legacyKey: key,
              verify: async () => (await backend.get<string>('kv', 'flashcard-logs-jsonl')) === raw,
            });
          } else {
            checks.push({
              legacyKey: key,
              verify: async () => Boolean(await backend.get<string>('kv', 'flashcard-logs-jsonl')),
            });
          }
        } else if (key.startsWith(WEB_SUMMARY_ASSET_PREFIX)) {
          const summaryId = key.slice(WEB_SUMMARY_ASSET_PREFIX.length);
          if (!summaryId) continue;
          let parsed: Record<string, string>;
          try {
            const obj = JSON.parse(raw);
            if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
            parsed = obj as Record<string, string>;
          } catch {
            continue;
          }
          const existing = (await backend.get<Record<string, string>>('summaryAssets', summaryId)) || {};
          const merged = { ...parsed, ...existing };
          await backend.put('summaryAssets', summaryId, merged);
          keysMigrated++;
          checks.push({
            legacyKey: key,
            verify: async () => deepEqualJson(await backend.get('summaryAssets', summaryId), merged),
          });
        } else if (key.startsWith(WEB_PDF_NOTES_PREFIX)) {
          const pdfPath = key.slice(WEB_PDF_NOTES_PREFIX.length);
          if (!pdfPath) continue;
          let parsed: unknown[];
          try {
            const arr = JSON.parse(raw);
            if (!Array.isArray(arr)) continue;
            parsed = arr;
          } catch {
            continue;
          }
          const existing = await backend.get<unknown[]>('pdfNotes', pdfPath);
          const toStore = Array.isArray(existing) && existing.length > 0 ? existing : parsed;
          if (!existing) {
            await backend.put('pdfNotes', pdfPath, toStore);
            keysMigrated++;
          }
          checks.push({
            legacyKey: key,
            verify: async () => deepEqualJson(await backend.get('pdfNotes', pdfPath), toStore),
          });
        }
      }

      // Conferência obrigatória de cada item antes de remover qualquer chave do localStorage
      for (const check of checks) {
        const ok = await check.verify();
        if (!ok) {
          return {
            migrated: false,
            verified: false,
            keysMigrated,
            keysRemoved: 0,
            error: `Falha ao conferir a cópia de ${check.legacyKey} no IndexedDB.`,
          };
        }
      }

      // Todos os itens conferidos com sucesso: agora pode apagar o antigo
      let keysRemoved = 0;
      for (const check of checks) {
        try {
          ls.removeItem(check.legacyKey);
          keysRemoved++;
        } catch {}
      }

      return {
        migrated: keysMigrated > 0 || keysRemoved > 0,
        verified: true,
        keysMigrated,
        keysRemoved,
      };
    } catch (err) {
      const quotaExceeded = notifyQuotaIfNeeded(err);
      return {
        migrated: false,
        verified: false,
        keysMigrated,
        keysRemoved: 0,
        quotaExceeded,
        error: String((err as Error)?.message || err),
      };
    }
  }

  async function loadMainData(): Promise<unknown | null> {
    const val = await backend.get('kv', 'main');
    return val === undefined ? null : val;
  }

  async function saveMainData(data: unknown): Promise<WebWriteResult> {
    try {
      await backend.put('kv', 'main', data);
      return { ok: true };
    } catch (err) {
      const quotaExceeded = notifyQuotaIfNeeded(err);
      return {
        ok: false,
        quotaExceeded,
        error: quotaExceeded ? QUOTA_WARNING_MSG : String((err as Error)?.message || err),
      };
    }
  }

  async function savePreMigrationBackup(key: string, data: unknown): Promise<boolean> {
    try {
      const existing = await backend.get<{ data: unknown }>('kv', `backup:${key}`);
      if (existing && existing.data !== undefined) {
        return true;
      }
      await backend.put('kv', `backup:${key}`, { savedAt: Date.now(), data });
      const check = await backend.get<{ data: unknown }>('kv', `backup:${key}`);
      return Boolean(check && check.data !== undefined);
    } catch (err) {
      notifyQuotaIfNeeded(err);
      return false;
    }
  }

  async function loadPreMigrationBackup(key: string): Promise<unknown | null> {
    const entry = await backend.get<{ data: unknown }>('kv', `backup:${key}`);
    return entry ? entry.data : null;
  }

  async function loadFlashcardLogsRaw(): Promise<string> {
    const val = await backend.get<string>('kv', 'flashcard-logs-jsonl');
    return typeof val === 'string' ? val : '';
  }

  async function saveFlashcardLogsRaw(raw: string): Promise<WebWriteResult> {
    try {
      if (!raw) await backend.delete('kv', 'flashcard-logs-jsonl');
      else await backend.put('kv', 'flashcard-logs-jsonl', raw);
      return { ok: true };
    } catch (err) {
      const quotaExceeded = notifyQuotaIfNeeded(err);
      return { ok: false, quotaExceeded, error: String((err as Error)?.message || err) };
    }
  }

  async function loadAllFlashcardImages(): Promise<Record<string, string>> {
    const entries = await backend.getAllEntries<string>('flashcardImages');
    const out: Record<string, string> = {};
    for (const [fileName, dataUrl] of entries) {
      if (typeof dataUrl === 'string' && dataUrl) out[fileName] = dataUrl;
    }
    return out;
  }

  async function saveFlashcardImage(fileName: string, dataUrl: string): Promise<WebWriteResult> {
    try {
      await backend.put('flashcardImages', fileName.toLowerCase(), dataUrl);
      return { ok: true };
    } catch (err) {
      const quotaExceeded = notifyQuotaIfNeeded(err);
      return { ok: false, quotaExceeded, error: String((err as Error)?.message || err) };
    }
  }

  async function saveAllFlashcardImages(images: Record<string, string>): Promise<{ skipped: string[]; quotaExceeded: boolean }> {
    const skipped: string[] = [];
    let quotaExceeded = false;
    for (const [fileName, dataUrl] of Object.entries(images || {})) {
      if (!fileName || typeof dataUrl !== 'string' || !dataUrl) continue;
      const res = await saveFlashcardImage(fileName, dataUrl);
      if (!res.ok) {
        if (res.quotaExceeded) quotaExceeded = true;
        skipped.push(`flashcards-imagens/${fileName}: falha ao salvar no navegador`);
      }
    }
    return { skipped, quotaExceeded };
  }

  async function loadSummaryAssets(summaryId: string): Promise<Record<string, string>> {
    const val = await backend.get<Record<string, string>>('summaryAssets', summaryId);
    return val && typeof val === 'object' ? { ...val } : {};
  }

  async function saveSummaryAssets(summaryId: string, assets: Record<string, string>): Promise<WebWriteResult> {
    try {
      await backend.put('summaryAssets', summaryId, assets);
      return { ok: true };
    } catch (err) {
      const quotaExceeded = notifyQuotaIfNeeded(err);
      return { ok: false, quotaExceeded, error: String((err as Error)?.message || err) };
    }
  }

  async function deleteSummaryAssets(summaryId: string): Promise<boolean> {
    try {
      await backend.delete('summaryAssets', summaryId);
      return true;
    } catch {
      return false;
    }
  }

  async function loadAllSummaryAssets(): Promise<Record<string, Record<string, string>>> {
    const entries = await backend.getAllEntries<Record<string, string>>('summaryAssets');
    const out: Record<string, Record<string, string>> = {};
    for (const [id, map] of entries) {
      if (map && typeof map === 'object') out[id] = { ...map };
    }
    return out;
  }

  async function loadPdfNotes(pdfPath: string): Promise<unknown[] | null> {
    const val = await backend.get<unknown[]>('pdfNotes', pdfPath);
    return Array.isArray(val) ? val : null;
  }

  async function savePdfNotes(pdfPath: string, notes: unknown[]): Promise<WebWriteResult> {
    try {
      if (!notes || !notes.length) await backend.delete('pdfNotes', pdfPath);
      else await backend.put('pdfNotes', pdfPath, notes);
      return { ok: true };
    } catch (err) {
      const quotaExceeded = notifyQuotaIfNeeded(err);
      return { ok: false, quotaExceeded, error: String((err as Error)?.message || err) };
    }
  }

  async function loadAllPdfNotes(): Promise<Record<string, unknown[]>> {
    const entries = await backend.getAllEntries<unknown[]>('pdfNotes');
    const out: Record<string, unknown[]> = {};
    for (const [p, notes] of entries) {
      if (Array.isArray(notes) && notes.length) out[p] = notes;
    }
    return out;
  }

  async function clearAll(): Promise<boolean> {
    try {
      for (const s of ALL_STORES) {
        await backend.clear(s);
      }
      return true;
    } catch {
      return false;
    }
  }

  return {
    requestPersistence,
    checkSpaceWarning,
    migrateFromLocalStorage,
    loadMainData,
    saveMainData,
    savePreMigrationBackup,
    loadPreMigrationBackup,
    loadFlashcardLogsRaw,
    saveFlashcardLogsRaw,
    loadAllFlashcardImages,
    saveFlashcardImage,
    saveAllFlashcardImages,
    loadSummaryAssets,
    saveSummaryAssets,
    deleteSummaryAssets,
    loadAllSummaryAssets,
    loadPdfNotes,
    savePdfNotes,
    loadAllPdfNotes,
    clearAll,
  };
}

let quotaListener: ((msg: string) => void) | null = null;
export function onWebStorageQuotaError(fn: (msg: string) => void): () => void {
  quotaListener = fn;
  return () => {
    if (quotaListener === fn) quotaListener = null;
  };
}

let singleton: ReturnType<typeof createWebStorage> | null = null;
export function getWebStorage() {
  if (!singleton) {
    const backend = typeof indexedDB !== 'undefined'
      ? createIndexedDbBackend()
      : createMemoryWebDbBackend();
    singleton = createWebStorage(backend, {
      onQuotaError: (msg) => quotaListener?.(msg),
    });
  }
  return singleton;
}
