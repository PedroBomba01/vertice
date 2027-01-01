// Cache e resolução de imagens de flashcards (`vertice-fc-img://img/<sha256>.<ext>`)
// para o modo web (celular e navegador). No Electron (Windows), as referências
// nativas continuam sendo resolvidas pelo protocolo registrado no processo principal.

export const FC_IMG_REF_PREFIX = 'vertice-fc-img://img/';
export const FC_IMG_FILE_RE = /^[a-f0-9]{64}\.(png|jpg|jpeg|webp|gif|bmp|avif|svg)$/i;
export const FC_IMG_REF_GLOBAL_RE = /vertice-fc-img:\/\/img\/([a-f0-9]{64}\.(?:png|jpg|jpeg|webp|gif|bmp|avif|svg))/gi;

const FC_IMG_EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
};

const DATA_IMG_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i;

// SHA-256 síncrono em JavaScript puro (FIPS 180-4) para gerar o mesmo hash
// usado pelo Electron (crypto.createHash('sha256')) na deduplicação por conteúdo.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(bytes: Uint8Array): string {
  const len = bytes.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = ((len + 9 + 63) & ~63);
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

function decodeBase64(b64: string): Uint8Array | null {
  try {
    const clean = b64.replace(/\s+/g, '');
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function extractFcImageFileName(ref: string): string | null {
  if (typeof ref !== 'string') return null;
  const trimmed = ref.trim();
  if (!trimmed.startsWith(FC_IMG_REF_PREFIX)) return null;
  const fileName = trimmed.slice(FC_IMG_REF_PREFIX.length);
  return FC_IMG_FILE_RE.test(fileName) ? fileName.toLowerCase() : null;
}

export function dataUrlToFcImageEntry(dataUrl: string): { fileName: string; ref: string; dataUrl: string } | null {
  if (typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  const existing = extractFcImageFileName(trimmed);
  if (existing) {
    const cached = fcImageMemoryCache.get(existing);
    return {
      fileName: existing,
      ref: `${FC_IMG_REF_PREFIX}${existing}`,
      dataUrl: cached || '',
    };
  }
  const m = DATA_IMG_URL_RE.exec(trimmed);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const ext = FC_IMG_EXT_BY_MIME[mime];
  if (!ext) return null;
  const bytes = decodeBase64(m[2]);
  if (!bytes || !bytes.length) return null;
  const hash = sha256Hex(bytes);
  const fileName = `${hash}${ext}`;
  return {
    fileName,
    ref: `${FC_IMG_REF_PREFIX}${fileName}`,
    dataUrl: trimmed,
  };
}

const fcImageMemoryCache = new Map<string, string>();
const listeners = new Set<() => void>();
let cacheVersion = 0;

function emitChange() {
  cacheVersion++;
  for (const fn of listeners) {
    try {
      fn();
    } catch {}
  }
}

export function isNativeRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean((window as unknown as { vertice?: unknown }).vertice);
}

export function setWebFcImageCache(fileName: string, dataUrl: string): void {
  if (!FC_IMG_FILE_RE.test(fileName) || !dataUrl) return;
  const key = fileName.toLowerCase();
  if (fcImageMemoryCache.get(key) === dataUrl) return;
  fcImageMemoryCache.set(key, dataUrl);
  emitChange();
}

export function hydrateWebFcImageCache(images: Record<string, string>): void {
  let changed = false;
  for (const [fileName, dataUrl] of Object.entries(images || {})) {
    if (!FC_IMG_FILE_RE.test(fileName) || typeof dataUrl !== 'string' || !dataUrl) continue;
    const key = fileName.toLowerCase();
    if (fcImageMemoryCache.get(key) !== dataUrl) {
      fcImageMemoryCache.set(key, dataUrl);
      changed = true;
    }
  }
  if (changed) emitChange();
}

export function clearWebFcImageCache(): void {
  if (fcImageMemoryCache.size === 0) return;
  fcImageMemoryCache.clear();
  emitChange();
}

export function getAllWebFcImages(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of fcImageMemoryCache.entries()) {
    out[k] = v;
  }
  return out;
}

export function getWebFcImageVersion(): number {
  return cacheVersion;
}

export function subscribeWebFcImages(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Resolve `vertice-fc-img://img/<sha256>.<ext>` para `data:image/...` no modo web.
 * No Electron, devolve a referência original intacta.
 */
export function resolveFlashcardImageSrc(src: string): string {
  if (!src || isNativeRuntime()) return src;
  const fileName = extractFcImageFileName(src);
  if (!fileName) return src;
  return fcImageMemoryCache.get(fileName) || src;
}

/**
 * Substitui referências `vertice-fc-img://img/...` em HTML de flashcards pelos
 * data URLs restaurados no cache web. No Electron, devolve o HTML intacto.
 */
export function resolveFlashcardImagesInHtml(html: string): string {
  if (!html || isNativeRuntime() || !html.includes(FC_IMG_REF_PREFIX)) return html;
  return html.replace(FC_IMG_REF_GLOBAL_RE, (full, fileName: string) => {
    const resolved = fcImageMemoryCache.get(fileName.toLowerCase());
    return resolved || full;
  });
}
