const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DAILY_BACKUP_RE = /^vertice-data-(\d{4}-\d{2}-\d{2})\.json$/;
const WEEKLY_BACKUP_RE = /^vertice-backup-auto-(\d{4}-\d{2}-\d{2})\.zip$/;
const VALID_SUMMARY_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const SUMMARY_IMG_MIME = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};

function localDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isValidDataObject(val) {
  return Boolean(
    val &&
    typeof val === 'object' &&
    !Array.isArray(val) &&
    (Array.isArray(val.subjects) || typeof val.version === 'number'),
  );
}

function atomicWrite(target, data) {
  const dir = path.dirname(target);
  const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.writeFileSync(tmp, data);
    try {
      fs.renameSync(tmp, target);
    } catch (err) {
      if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) throw err;
      fs.writeFileSync(target, data);
      try { fs.unlinkSync(tmp); } catch {}
    }
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

function pdfKeyFor(p) {
  return crypto.createHash('sha1').update(path.resolve(p).toLowerCase()).digest('hex');
}

function sleep(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureDailyBackup(userDataDir, now = new Date(), maxKeep = 14) {
  const srcFile = path.join(userDataDir, 'vertice-data.json');
  if (!fs.existsSync(srcFile)) return { created: false, reason: 'no-source' };

  const backupsDir = path.join(userDataDir, 'backups');
  const dateStr = localDateKey(now);
  const targetFile = path.join(backupsDir, `vertice-data-${dateStr}.json`);
  if (fs.existsSync(targetFile)) {
    return { created: false, reason: 'already-exists', path: targetFile, date: dateStr };
  }

  let raw;
  try {
    raw = fs.readFileSync(srcFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (!isValidDataObject(parsed)) {
      return { created: false, reason: 'source-invalid' };
    }
  } catch {
    return { created: false, reason: 'source-unreadable' };
  }

  fs.mkdirSync(backupsDir, { recursive: true });
  atomicWrite(targetFile, raw);

  try {
    const existing = fs
      .readdirSync(backupsDir)
      .filter((name) => DAILY_BACKUP_RE.test(name))
      .sort()
      .reverse();
    for (const old of existing.slice(maxKeep)) {
      try {
        fs.unlinkSync(path.join(backupsDir, old));
      } catch {}
    }
  } catch {}

  return { created: true, path: targetFile, date: dateStr };
}

function listDailyBackups(userDataDir) {
  const backupsDir = path.join(userDataDir, 'backups');
  if (!fs.existsSync(backupsDir)) return [];
  try {
    return fs
      .readdirSync(backupsDir)
      .map((name) => {
        const m = DAILY_BACKUP_RE.exec(name);
        if (!m) return null;
        return { name, date: m[1], fullPath: path.join(backupsDir, name) };
      })
      .filter(Boolean)
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch {
    return [];
  }
}

function listRecoverableBackups(userDataDir) {
  const daily = listDailyBackups(userDataDir);
  const backupsDir = path.join(userDataDir, 'backups');
  if (!fs.existsSync(backupsDir)) return daily;
  const seen = new Set(daily.map((b) => b.name));
  const extras = [];
  try {
    for (const name of fs.readdirSync(backupsDir)) {
      if (seen.has(name) || !/\.json$/i.test(name)) continue;
      const fullPath = path.join(backupsDir, name);
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        extras.push({ name, date: localDateKey(st.mtimeMs), fullPath, mtimeMs: st.mtimeMs });
      } catch {}
    }
    extras.sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {}
  return [...daily, ...extras];
}

async function loadDataFile(userDataDir, opts = {}) {
  const retries = typeof opts.retries === 'number' ? Math.max(0, opts.retries) : 3;
  const retryDelayMs = typeof opts.retryDelayMs === 'number' ? Math.max(0, opts.retryDelayMs) : 120;
  const readFileImpl = typeof opts.readFileImpl === 'function'
    ? opts.readFileImpl
    : (p) => fs.readFileSync(p, 'utf8');

  const srcFile = path.join(userDataDir, 'vertice-data.json');
  let lastError = 'Não foi possível ler o arquivo de dados.';
  let missingSource = false;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0 && retryDelayMs > 0) {
      await sleep(retryDelayMs);
    }
    try {
      const raw = readFileImpl(srcFile);
      const parsed = JSON.parse(raw);
      if (!isValidDataObject(parsed)) {
        throw new Error('Estrutura do arquivo vertice-data.json inválida ou incompleta.');
      }
      return { status: 'ok', data: parsed, attempts: attempt + 1 };
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        missingSource = true;
        lastError = 'O arquivo principal (vertice-data.json) não foi encontrado.';
        break;
      }
      lastError = String((err && err.message) || err || 'Erro ao ler vertice-data.json');
    }
  }

  // Não modifica nem apaga o arquivo original; tenta abrir a cópia automática boa mais recente
  const backups = listRecoverableBackups(userDataDir);
  for (const cand of backups) {
    try {
      const raw = fs.readFileSync(cand.fullPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!isValidDataObject(parsed)) continue;
      let mtimeMs = Date.now();
      try {
        mtimeMs = fs.statSync(cand.fullPath).mtimeMs;
      } catch {}
      return {
        status: 'recovered',
        data: parsed,
        backupDate: cand.date,
        backupFile: cand.name,
        backupTimestamp: mtimeMs,
        error: lastError,
        reason: missingSource ? 'missing' : 'read-error',
        attempts: missingSource ? 1 : retries + 1,
      };
    } catch {
      // ignora cópia corrompida e tenta a anterior
    }
  }

  if (missingSource) {
    return { status: 'missing', attempts: 1 };
  }

  return {
    status: 'error',
    error: lastError,
    attempts: retries + 1,
  };
}

function archiveCorruptedDataFile(userDataDir, now = Date.now()) {
  const srcFile = path.join(userDataDir, 'vertice-data.json');
  if (!fs.existsSync(srcFile)) return null;
  const dest = `${srcFile}.corrompido-${now}`;
  try {
    fs.copyFileSync(srcFile, dest);
    return dest;
  } catch {
    return null;
  }
}

function safeSummaryDir(summariesRoot, summaryId) {
  if (typeof summaryId !== 'string' || !VALID_SUMMARY_ID.test(summaryId)) return null;
  const base = path.resolve(summariesRoot);
  const dir = path.resolve(base, summaryId);
  if (!dir.startsWith(base + path.sep)) return null;
  return dir;
}

function safeSummaryAssetPath(baseDir, relPath) {
  if (typeof relPath !== 'string') return null;
  const clean = relPath.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
  if (!clean || clean.includes('\0')) return null;
  const parts = clean.split('/');
  if (parts.some((seg) => !seg || seg === '.' || seg === '..')) return null;
  const ext = path.extname(clean).toLowerCase();
  if (!SUMMARY_IMG_MIME[ext]) return null;
  const full = path.resolve(baseDir, clean);
  if (!full.startsWith(baseDir + path.sep)) return null;
  return { full, rel: parts.join('/'), mime: SUMMARY_IMG_MIME[ext] };
}

function parseDataUrlImageUnlimited(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const m = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;
  return Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
}

function loadAllSummaryAssets(summariesRoot) {
  const root = path.resolve(summariesRoot);
  const assets = {};
  const skipped = [];
  if (!fs.existsSync(root)) return { assets, skipped };

  const walk = (summaryId, dir, baseDir, outMap) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      skipped.push(`resumos/${summaryId}: pasta ilegível (${String((err && err.message) || err)})`);
      return;
    }
    for (const ent of entries) {
      const full = path.resolve(dir, ent.name);
      if (!full.startsWith(baseDir + path.sep)) {
        skipped.push(`resumos/${summaryId}/${ent.name}: caminho inválido`);
        continue;
      }
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      if (ent.isDirectory()) {
        walk(summaryId, full, baseDir, outMap);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        const mime = SUMMARY_IMG_MIME[ext];
        if (!mime) {
          skipped.push(`resumos/${summaryId}/${rel}: formato não suportado`);
          continue;
        }
        try {
          const buf = fs.readFileSync(full);
          outMap[rel] = `data:${mime};base64,${buf.toString('base64')}`;
        } catch (err) {
          skipped.push(`resumos/${summaryId}/${rel}: falha ao ler (${String((err && err.message) || err)})`);
        }
      }
    }
  };

  let topEntries = [];
  try {
    topEntries = fs.readdirSync(root, { withFileTypes: true });
  } catch (err) {
    skipped.push(`resumos: pasta ilegível (${String((err && err.message) || err)})`);
    return { assets, skipped };
  }

  for (const ent of topEntries) {
    if (!ent.isDirectory()) continue;
    if (!VALID_SUMMARY_ID.test(ent.name)) {
      skipped.push(`resumos/${ent.name}: identificador inválido`);
      continue;
    }
    const dir = safeSummaryDir(root, ent.name);
    if (!dir) continue;
    const map = {};
    walk(ent.name, dir, dir, map);
    if (Object.keys(map).length) assets[ent.name] = map;
  }

  return { assets, skipped };
}

function restoreAllSummaryAssets(summariesRoot, allAssets) {
  const skipped = [];
  if (!allAssets || typeof allAssets !== 'object') return { ok: false, skipped };
  const root = path.resolve(summariesRoot);
  fs.mkdirSync(root, { recursive: true });
  for (const [summaryId, map] of Object.entries(allAssets)) {
    const dir = safeSummaryDir(root, summaryId);
    if (!dir || !map || typeof map !== 'object') {
      skipped.push(`resumos/${summaryId}: inválido`);
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    for (const [relPath, dataUrl] of Object.entries(map)) {
      const safe = safeSummaryAssetPath(dir, relPath);
      if (!safe) {
        skipped.push(`resumos/${summaryId}/${relPath}: caminho ou formato inválido`);
        continue;
      }
      const buf = parseDataUrlImageUnlimited(dataUrl);
      if (!buf) {
        skipped.push(`resumos/${summaryId}/${relPath}: imagem inválida`);
        continue;
      }
      try {
        fs.mkdirSync(path.dirname(safe.full), { recursive: true });
        fs.writeFileSync(safe.full, buf);
      } catch (err) {
        skipped.push(`resumos/${summaryId}/${relPath}: falha ao gravar (${String((err && err.message) || err)})`);
      }
    }
  }
  return { ok: true, skipped };
}

function loadAllPdfNotes(notesRoot, pdfList) {
  const entries = [];
  const skipped = [];
  if (!Array.isArray(pdfList) || !pdfList.length) return { entries, skipped };

  const seen = new Set();
  for (const item of pdfList) {
    if (!item || typeof item.path !== 'string' || !item.path.trim()) continue;
    const rawPath = item.path.trim();
    const key = pdfKeyFor(rawPath);
    if (seen.has(key)) continue;
    seen.add(key);

    const noteFile = path.join(notesRoot, key + '.json');
    if (!fs.existsSync(noteFile)) continue;

    const fileName = path.basename(rawPath) || (typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'documento.pdf');
    try {
      const parsed = JSON.parse(fs.readFileSync(noteFile, 'utf8'));
      if (Array.isArray(parsed) && parsed.length > 0) {
        entries.push({ path: rawPath, fileName, notes: parsed });
      }
    } catch (err) {
      skipped.push(`Anotações de ${fileName}: falha ao ler (${String((err && err.message) || err)})`);
    }
  }

  return { entries, skipped };
}

function restoreAllPdfNotes(notesRoot, entries) {
  const skipped = [];
  let restoredCount = 0;
  if (!Array.isArray(entries) || !entries.length) return { ok: true, restoredCount: 0, skipped };

  fs.mkdirSync(notesRoot, { recursive: true });
  for (const entry of entries) {
    if (!entry || typeof entry.path !== 'string' || !entry.path.trim() || !Array.isArray(entry.notes)) {
      skipped.push(`Anotações de PDF: registro inválido`);
      continue;
    }
    if (!entry.notes.length) continue;
    const fileName = typeof entry.fileName === 'string' && entry.fileName.trim()
      ? entry.fileName.trim()
      : path.basename(entry.path.trim());
    try {
      const target = path.join(notesRoot, pdfKeyFor(entry.path.trim()) + '.json');
      atomicWrite(target, JSON.stringify(entry.notes));
      restoredCount++;
    } catch (err) {
      skipped.push(`Anotações de ${fileName}: falha ao gravar (${String((err && err.message) || err)})`);
    }
  }

  return { ok: true, restoredCount, skipped };
}

function writeWeeklyAutoBackup(targetDir, bytes, opts = {}) {
  const maxKeep = typeof opts.maxKeep === 'number' && opts.maxKeep >= 1 ? opts.maxKeep : 8;
  const now = opts.now ?? new Date();
  if (typeof targetDir !== 'string' || !targetDir.trim()) {
    return { ok: false, error: 'Pasta de backup não configurada.' };
  }
  try {
    const dir = path.resolve(targetDir.trim());
    fs.mkdirSync(dir, { recursive: true });
    const dateStr = localDateKey(now);
    const fileName = `vertice-backup-auto-${dateStr}.zip`;
    const filePath = path.join(dir, fileName);
    atomicWrite(filePath, Buffer.from(bytes));

    try {
      const existing = fs
        .readdirSync(dir)
        .filter((name) => WEEKLY_BACKUP_RE.test(name))
        .sort()
        .reverse();
      for (const old of existing.slice(maxKeep)) {
        try {
          fs.unlinkSync(path.join(dir, old));
        } catch {}
      }
    } catch {}

    return { ok: true, filePath, fileName };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

const FLASHCARD_LOGS_FILE = 'flashcard-logs.jsonl';
const FLASHCARD_IMAGES_DIR = 'flashcards-imagens';
const FC_IMG_REF_PREFIX = 'vertice-fc-img://img/';
const FC_IMG_FILE_RE = /^[a-f0-9]{64}\.(png|jpg|jpeg|webp|gif|bmp|avif|svg)$/i;
const FC_IMG_EXT_BY_MIME = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
};
const DATA_IMG_URL_GLOBAL_RE = /data:(image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml));base64,([A-Za-z0-9+/=\s]+)/gi;

function parseFlashcardLogsJsonl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const map = new Map();
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
      if (obj.op === 'del' && typeof obj.id === 'string' && obj.id) {
        map.delete(obj.id);
        continue;
      }
      if (typeof obj.id === 'string' && obj.id && typeof obj.cardId === 'string' && obj.cardId) {
        map.set(obj.id, obj);
      }
    } catch {
      // ignora linha malformada sem perder o resto do histórico
    }
  }
  return Array.from(map.values());
}

function serializeFlashcardLogsJsonl(logs) {
  if (!Array.isArray(logs) || !logs.length) return '';
  const lines = [];
  for (const item of logs) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.cardId !== 'string') continue;
    lines.push(JSON.stringify(item));
  }
  return lines.length ? lines.join('\n') + '\n' : '';
}

function flashcardLogsPath(userDataDir) {
  return path.join(userDataDir, FLASHCARD_LOGS_FILE);
}

function readFlashcardLogs(userDataDir) {
  const file = flashcardLogsPath(userDataDir);
  if (!fs.existsSync(file)) return { logs: [], raw: '' };
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return { logs: parseFlashcardLogsJsonl(raw), raw };
  } catch {
    return { logs: [], raw: '' };
  }
}

function appendFlashcardLog(userDataDir, entry) {
  if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || typeof entry.cardId !== 'string') {
    return false;
  }
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.appendFileSync(flashcardLogsPath(userDataDir), JSON.stringify(entry) + '\n', 'utf8');
  return true;
}

function appendFlashcardLogDelete(userDataDir, logId) {
  if (typeof logId !== 'string' || !logId.trim()) return false;
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.appendFileSync(flashcardLogsPath(userDataDir), JSON.stringify({ op: 'del', id: logId.trim() }) + '\n', 'utf8');
  return true;
}

function migrateFlashcardLogsFromData(userDataDir, legacyLogs) {
  const cur = readFlashcardLogs(userDataDir);
  if (!Array.isArray(legacyLogs) || !legacyLogs.length) return { logs: cur.logs, migratedCount: 0 };
  const existingIds = new Set(cur.logs.map((l) => l.id));
  const toAppend = [];
  for (const l of legacyLogs) {
    if (!l || typeof l !== 'object' || typeof l.id !== 'string' || typeof l.cardId !== 'string') continue;
    if (existingIds.has(l.id)) continue;
    existingIds.add(l.id);
    toAppend.push(l);
  }
  if (toAppend.length > 0) {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.appendFileSync(
      flashcardLogsPath(userDataDir),
      toAppend.map((l) => JSON.stringify(l)).join('\n') + '\n',
      'utf8',
    );
  }
  return { logs: [...cur.logs, ...toAppend], migratedCount: toAppend.length };
}

function replaceFlashcardLogs(userDataDir, rawOrEntries) {
  fs.mkdirSync(userDataDir, { recursive: true });
  const file = flashcardLogsPath(userDataDir);
  if (typeof rawOrEntries === 'string') {
    const clean = rawOrEntries.trim();
    if (!clean) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return { ok: true, count: 0 };
    }
    const normalized = clean.endsWith('\n') ? clean : clean + '\n';
    atomicWrite(file, normalized);
    return { ok: true, count: parseFlashcardLogsJsonl(normalized).length };
  }
  if (Array.isArray(rawOrEntries)) {
    const content = serializeFlashcardLogsJsonl(rawOrEntries);
    if (!content) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return { ok: true, count: 0 };
    }
    atomicWrite(file, content);
    return { ok: true, count: rawOrEntries.length };
  }
  return { ok: false, count: 0 };
}

function flashcardImagesDir(userDataDir) {
  return path.join(userDataDir, FLASHCARD_IMAGES_DIR);
}

function saveFlashcardImage(imagesRoot, dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  if (trimmed.startsWith(FC_IMG_REF_PREFIX)) {
    const fileName = trimmed.slice(FC_IMG_REF_PREFIX.length);
    if (FC_IMG_FILE_RE.test(fileName)) return { ref: trimmed, fileName, created: false };
    return null;
  }
  const m = /^data:(image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const ext = FC_IMG_EXT_BY_MIME[mime];
  if (!ext) return null;
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buf.length) return null;
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const fileName = `${hash}${ext}`;
  fs.mkdirSync(imagesRoot, { recursive: true });
  const target = path.join(imagesRoot, fileName);
  let created = false;
  if (!fs.existsSync(target)) {
    atomicWrite(target, buf);
    created = true;
  }
  return { ref: `${FC_IMG_REF_PREFIX}${fileName}`, fileName, created };
}

function resolveFlashcardImageFile(imagesRoot, fileName) {
  if (typeof fileName !== 'string' || !FC_IMG_FILE_RE.test(fileName)) return null;
  const root = path.resolve(imagesRoot);
  const full = path.resolve(root, fileName);
  if (!full.startsWith(root + path.sep)) return null;
  const ext = path.extname(fileName).toLowerCase();
  const mime = SUMMARY_IMG_MIME[ext];
  if (!mime) return null;
  return { full, fileName, mime };
}

function loadAllFlashcardImages(imagesRoot) {
  const root = path.resolve(imagesRoot);
  const images = {};
  const skipped = [];
  if (!fs.existsSync(root)) return { images, skipped };
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (err) {
    skipped.push(`${FLASHCARD_IMAGES_DIR}: pasta ilegível (${String((err && err.message) || err)})`);
    return { images, skipped };
  }
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    const resolved = resolveFlashcardImageFile(root, ent.name);
    if (!resolved) {
      skipped.push(`${FLASHCARD_IMAGES_DIR}/${ent.name}: nome ou formato inválido`);
      continue;
    }
    try {
      const buf = fs.readFileSync(resolved.full);
      images[resolved.fileName] = `data:${resolved.mime};base64,${buf.toString('base64')}`;
    } catch (err) {
      skipped.push(`${FLASHCARD_IMAGES_DIR}/${ent.name}: falha ao ler (${String((err && err.message) || err)})`);
    }
  }
  return { images, skipped };
}

function restoreAllFlashcardImages(imagesRoot, imageMap) {
  const skipped = [];
  let restoredCount = 0;
  if (!imageMap || typeof imageMap !== 'object') return { ok: true, restoredCount: 0, skipped };
  const root = path.resolve(imagesRoot);
  fs.mkdirSync(root, { recursive: true });
  for (const [fileName, dataUrl] of Object.entries(imageMap)) {
    const resolved = resolveFlashcardImageFile(root, fileName);
    if (!resolved) {
      skipped.push(`${FLASHCARD_IMAGES_DIR}/${fileName}: nome ou formato inválido`);
      continue;
    }
    const buf = parseDataUrlImageUnlimited(dataUrl);
    if (!buf || !buf.length) {
      skipped.push(`${FLASHCARD_IMAGES_DIR}/${fileName}: imagem inválida`);
      continue;
    }
    try {
      atomicWrite(resolved.full, buf);
      restoredCount++;
    } catch (err) {
      skipped.push(`${FLASHCARD_IMAGES_DIR}/${fileName}: falha ao gravar (${String((err && err.message) || err)})`);
    }
  }
  return { ok: true, restoredCount, skipped };
}

function cardHasInlineImage(card) {
  if (!card || typeof card !== 'object') return false;
  const checkStr = (s) => typeof s === 'string' && /data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml);base64,/i.test(s);
  if (checkStr(card.front) || checkStr(card.back) || checkStr(card.extra)) return true;
  if (card.occlusion && checkStr(card.occlusion.image)) return true;
  return false;
}

function externalizeCardImages(imagesRoot, card, stats) {
  if (!card || typeof card !== 'object') return card;
  let changed = false;
  const rewriteField = (s) => {
    if (typeof s !== 'string' || !s.includes('data:image/')) return s;
    const next = s.replace(DATA_IMG_URL_GLOBAL_RE, (full) => {
      const saved = saveFlashcardImage(imagesRoot, full);
      if (!saved) return full;
      if (saved.created && stats) stats.savedFiles++;
      changed = true;
      return saved.ref;
    });
    return next;
  };

  const nextFront = rewriteField(card.front);
  const nextBack = rewriteField(card.back);
  const nextExtra = rewriteField(card.extra);
  let nextOcclusion = card.occlusion;
  if (card.occlusion && typeof card.occlusion.image === 'string' && card.occlusion.image.includes('data:image/')) {
    const saved = saveFlashcardImage(imagesRoot, card.occlusion.image);
    if (saved) {
      if (saved.created && stats) stats.savedFiles++;
      changed = true;
      nextOcclusion = { ...card.occlusion, image: saved.ref };
    }
  }

  if (!changed) return card;
  if (stats) stats.migratedCards++;
  return {
    ...card,
    front: nextFront,
    back: nextBack,
    ...(card.extra !== undefined ? { extra: nextExtra } : {}),
    ...(card.occlusion !== undefined ? { occlusion: nextOcclusion } : {}),
  };
}

function migrateFlashcardImagesInData(userDataDir, data, opts = {}) {
  if (!data || typeof data !== 'object') {
    return { changed: false, migratedCards: 0, savedFiles: 0, backupPath: null, data };
  }
  const cards = Array.isArray(data.flashcards) ? data.flashcards : [];
  const trash = Array.isArray(data.trash) ? data.trash : [];
  const needsMigration =
    cards.some(cardHasInlineImage) ||
    trash.some((t) => t && t.kind === 'flashcard' && cardHasInlineImage(t.card));

  if (!needsMigration) {
    return { changed: false, migratedCards: 0, savedFiles: 0, backupPath: null, data };
  }

  let backupPath = null;
  const srcFile = path.join(userDataDir, 'vertice-data.json');
  if (fs.existsSync(srcFile)) {
    const backupsDir = path.join(userDataDir, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const stamp = opts.timestamp ?? Date.now();
    backupPath = path.join(backupsDir, `vertice-data-pre-imagens-${stamp}.json`);
    fs.copyFileSync(srcFile, backupPath);
  }

  const imagesRoot = flashcardImagesDir(userDataDir);
  const stats = { migratedCards: 0, savedFiles: 0 };
  const nextCards = cards.map((c) => externalizeCardImages(imagesRoot, c, stats));
  const nextTrash = trash.map((t) => {
    if (t && t.kind === 'flashcard' && t.card) {
      return { ...t, card: externalizeCardImages(imagesRoot, t.card, stats) };
    }
    return t;
  });

  const nextData = {
    ...data,
    flashcards: nextCards,
    ...(Array.isArray(data.trash) ? { trash: nextTrash } : {}),
  };

  return {
    changed: stats.migratedCards > 0,
    migratedCards: stats.migratedCards,
    savedFiles: stats.savedFiles,
    backupPath,
    data: nextData,
  };
}

module.exports = {
  DAILY_BACKUP_RE,
  WEEKLY_BACKUP_RE,
  FLASHCARD_LOGS_FILE,
  FLASHCARD_IMAGES_DIR,
  FC_IMG_REF_PREFIX,
  FC_IMG_FILE_RE,
  localDateKey,
  isValidDataObject,
  atomicWrite,
  pdfKeyFor,
  ensureDailyBackup,
  listDailyBackups,
  loadDataFile,
  archiveCorruptedDataFile,
  loadAllSummaryAssets,
  restoreAllSummaryAssets,
  loadAllPdfNotes,
  restoreAllPdfNotes,
  writeWeeklyAutoBackup,
  parseFlashcardLogsJsonl,
  serializeFlashcardLogsJsonl,
  flashcardLogsPath,
  readFlashcardLogs,
  appendFlashcardLog,
  appendFlashcardLogDelete,
  migrateFlashcardLogsFromData,
  replaceFlashcardLogs,
  flashcardImagesDir,
  saveFlashcardImage,
  resolveFlashcardImageFile,
  loadAllFlashcardImages,
  restoreAllFlashcardImages,
  migrateFlashcardImagesInData,
};
