'use strict';

const fs = require('fs');
const crypto = require('crypto');

const DEFAULT_API_BASE = 'https://api.github.com';
const DEFAULT_WEB_BASE = 'https://github.com';
const DEFAULT_RAW_BASE = 'https://raw.githubusercontent.com';
const ASSET_NAME_RE = /^Vertice-Setup-.*\.exe$/i;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function normalizeVersion(v) {
  return String(v || '').trim().replace(/^v/i, '');
}

function newer(a, b) {
  const pa = normalizeVersion(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = normalizeVersion(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return true;
    if ((pa[i] || 0) < (pb[i] || 0)) return false;
  }
  return false;
}

function extractTagFromUrl(url) {
  const m = String(url || '').match(/\/releases\/tag\/([^/?#]+)/i);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

function extractInstallerFromExpandedHtml(html, webBase) {
  const re = /href="([^"]*\/releases\/download\/[^"]*?(Vertice-Setup-[^"/?#]+\.exe))"/i;
  const m = String(html || '').match(re);
  if (!m) return null;
  const href = m[1];
  const name = m[2];
  const url = /^https?:\/\//i.test(href) ? href : `${webBase.replace(/\/$/, '')}${href.startsWith('/') ? '' : '/'}${href}`;
  return { name, url };
}

function parseSha256Text(text, expectedFileName) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const targetLower = expectedFileName ? String(expectedFileName).trim().toLowerCase() : '';

  if (targetLower) {
    for (const line of lines) {
      if (line.toLowerCase().includes(targetLower)) {
        const m = line.match(/\b([a-f0-9]{64})\b/i);
        if (m) return m[1].toLowerCase();
      }
    }
  }
  for (const line of lines) {
    const m = line.match(/^(?:SHA256\s*\([^)]*\)\s*=\s*)?([a-f0-9]{64})(?:\s+|$)/i) || line.match(/\b([a-f0-9]{64})\b/i);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

async function verifyFileSha256(filePath, expectedHex) {
  const expected = String(expectedHex || '').trim().toLowerCase();
  if (!SHA256_HEX_RE.test(expected)) {
    return { ok: false, expected, actual: null, error: 'Hash SHA-256 esperado inválido.' };
  }
  try {
    const actual = await computeFileSha256(filePath);
    return { ok: actual === expected, expected, actual };
  } catch (err) {
    return { ok: false, expected, actual: null, error: String((err && err.message) || err) };
  }
}

async function fetchAssetSha256({ fetchImpl, shaUrl, expectedFileName, appVersion }) {
  if (!shaUrl) return null;
  const ua = `Vertice-App/${appVersion || '1.0.0'}`;
  try {
    const res = await fetchImpl(shaUrl, {
      headers: { 'User-Agent': ua },
      redirect: 'follow',
    });
    if (!res.ok) return null;
    const text = await res.text();
    return parseSha256Text(text, expectedFileName);
  } catch {
    return null;
  }
}

function formatGitHubError(status, rateRemaining) {
  if (status === 404) return 'Nenhuma versão publicada ainda.';
  if (status === 403 || status === 429) {
    if (String(rateRemaining) === '0' || status === 429) {
      return 'Limite temporário do GitHub atingido nesta rede. Tente de novo em alguns minutos ou baixe direto no GitHub.';
    }
    return 'O GitHub recusou a consulta automática (403). Tente de novo em instantes ou baixe direto no GitHub.';
  }
  return `GitHub respondeu ${status}`;
}

/**
 * Resolve a última release via github.com (sem passar pelo limite de 60 req/h da api.github.com).
 * Retorna { tag, version, notes, asset: { name, url, size, sha256, sha256Url } | null } ou lança erro.
 */
async function resolveLatestViaWeb({ fetchImpl, repo, appVersion, webBase = DEFAULT_WEB_BASE, rawBase = DEFAULT_RAW_BASE }) {
  const ua = `Vertice-App/${appVersion || '1.0.0'}`;
  const latestUrl = `${webBase.replace(/\/$/, '')}/${repo}/releases/latest`;
  const res = await fetchImpl(latestUrl, {
    headers: {
      'User-Agent': ua,
      Accept: 'application/json',
    },
    redirect: 'follow',
  });

  if (res.status === 404) {
    throw new Error('Nenhuma versão publicada ainda.');
  }
  if (!res.ok) {
    throw new Error(formatGitHubError(res.status, res.headers && res.headers.get && res.headers.get('x-ratelimit-remaining')));
  }

  let tag = '';
  const contentType = String((res.headers && res.headers.get && res.headers.get('content-type')) || '').toLowerCase();
  if (contentType.includes('application/json')) {
    try {
      const data = await res.json();
      if (data && typeof data.tag_name === 'string') tag = data.tag_name.trim();
    } catch {
      // ignora erro de parse e tenta extrair da URL redirecionada
    }
  }
  if (!tag) {
    tag = extractTagFromUrl(res.url);
  }
  if (!tag && res.headers && res.headers.get) {
    tag = extractTagFromUrl(res.headers.get('location'));
  }
  if (!tag) {
    throw new Error('Não foi possível identificar a versão mais recente no GitHub.');
  }

  const version = normalizeVersion(tag);
  if (!newer(version, appVersion)) {
    return { tag, version, notes: '', asset: null };
  }

  // Descobre o instalador direto pela convenção Vertice-Setup-X.Y.Z.exe (sem bater na api.github.com)
  const expectedName = `Vertice-Setup-${version}.exe`;
  let assetName = expectedName;
  let assetUrl = `${webBase.replace(/\/$/, '')}/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(expectedName)}`;
  let assetSize = 0;

  try {
    const head = await fetchImpl(assetUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': ua },
      redirect: 'follow',
    });
    if (head.ok) {
      const len = Number((head.headers && head.headers.get && head.headers.get('content-length')) || 0);
      if (Number.isFinite(len) && len > 0) assetSize = len;
    } else if (head.status === 404) {
      // Fallback: lista de assets da página da release
      const expRes = await fetchImpl(`${webBase.replace(/\/$/, '')}/${repo}/releases/expanded_assets/${encodeURIComponent(tag)}`, {
        headers: { 'User-Agent': ua, Accept: 'text/html' },
        redirect: 'follow',
      });
      if (expRes.ok) {
        const html = await expRes.text();
        const found = extractInstallerFromExpandedHtml(html, webBase);
        if (found) {
          assetName = found.name;
          assetUrl = found.url;
        } else {
          return { tag, version, notes: '', asset: null };
        }
      } else {
        return { tag, version, notes: '', asset: null };
      }
    }
  } catch {
    // Se HEAD falhar por proxy/firewall, seguimos tentando baixar o URL direto no fluxo principal
  }

  const sha256Url = `${assetUrl}.sha256`;
  const sha256 = await fetchAssetSha256({
    fetchImpl,
    shaUrl: sha256Url,
    expectedFileName: assetName,
    appVersion,
  });

  // Notas da versão via raw.githubusercontent.com (best-effort, também sem limite da API REST)
  let notes = '';
  try {
    const notesRes = await fetchImpl(`${rawBase.replace(/\/$/, '')}/${repo}/${encodeURIComponent(tag)}/release-notes.md`, {
      headers: { 'User-Agent': ua },
      redirect: 'follow',
    });
    if (notesRes.ok) {
      notes = String(await notesRes.text()).trim().slice(0, 2000);
    }
  } catch {
    // Notas são opcionais
  }

  return {
    tag,
    version,
    notes,
    asset: { name: assetName, url: assetUrl, size: assetSize, sha256, sha256Url },
  };
}

/**
 * Resolve a última release via API REST do GitHub (usado quando VERTICE_UPDATE_API está customizado ou como fallback).
 */
async function resolveLatestViaApi({ fetchImpl, repo, appVersion, apiBase = DEFAULT_API_BASE }) {
  const ua = `Vertice-App/${appVersion || '1.0.0'}`;
  const res = await fetchImpl(`${apiBase.replace(/\/$/, '')}/repos/${repo}/releases/latest`, {
    headers: {
      'User-Agent': ua,
      Accept: 'application/vnd.github+json',
    },
  });
  if (!res.ok) {
    throw new Error(formatGitHubError(res.status, res.headers && res.headers.get && res.headers.get('x-ratelimit-remaining')));
  }
  const rel = await res.json();
  const tag = String(rel.tag_name || '').trim();
  const version = normalizeVersion(tag);
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const found = assets.find((a) => ASSET_NAME_RE.test(String(a.name || '')));
  let asset = null;
  if (found) {
    const name = String(found.name);
    const shaAsset =
      assets.find((a) => String(a.name || '').toLowerCase() === `${name.toLowerCase()}.sha256`) ||
      assets.find((a) => /\.sha256$/i.test(String(a.name || '')));
    const sha256Url = shaAsset ? String(shaAsset.browser_download_url || '') : null;
    const sha256 = sha256Url
      ? await fetchAssetSha256({ fetchImpl, shaUrl: sha256Url, expectedFileName: name, appVersion })
      : null;
    asset = {
      name,
      url: String(found.browser_download_url || ''),
      size: Number(found.size) || 0,
      sha256,
      sha256Url,
    };
  }
  return {
    tag,
    version,
    notes: String(rel.body || '').slice(0, 2000),
    asset,
  };
}

/**
 * Consulta a última release com tolerância a 403/rate-limit:
 * - Quando usando GitHub padrão, consulta primeiro github.com/releases/latest (sem limite de 60 req/h da API REST).
 * - Se falhar, faz fallback para api.github.com.
 * - Quando VERTICE_UPDATE_API está customizado (ex.: testes locais), usa diretamente a API informada.
 */
async function fetchLatestRelease({
  fetchImpl,
  repo,
  appVersion,
  apiBase = DEFAULT_API_BASE,
  webBase = DEFAULT_WEB_BASE,
  rawBase = DEFAULT_RAW_BASE,
  customApi = false,
}) {
  if (customApi || (apiBase && apiBase !== DEFAULT_API_BASE)) {
    return resolveLatestViaApi({ fetchImpl, repo, appVersion, apiBase });
  }

  let webErr = null;
  try {
    return await resolveLatestViaWeb({ fetchImpl, repo, appVersion, webBase, rawBase });
  } catch (e) {
    webErr = e;
  }

  try {
    return await resolveLatestViaApi({ fetchImpl, repo, appVersion, apiBase });
  } catch (apiErr) {
    throw apiErr || webErr;
  }
}

module.exports = {
  DEFAULT_API_BASE,
  DEFAULT_WEB_BASE,
  DEFAULT_RAW_BASE,
  ASSET_NAME_RE,
  SHA256_HEX_RE,
  normalizeVersion,
  newer,
  extractTagFromUrl,
  extractInstallerFromExpandedHtml,
  parseSha256Text,
  computeFileSha256,
  verifyFileSha256,
  fetchAssetSha256,
  formatGitHubError,
  resolveLatestViaWeb,
  resolveLatestViaApi,
  fetchLatestRelease,
};
