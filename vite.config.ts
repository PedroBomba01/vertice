import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function walkFiles(dir: string, rootDir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, rootDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      out.push(rel);
    }
  }
  return out;
}

const excludeAiStudioAssetsAndBuildSw = {
  name: 'vertice-build-postprocess',
  closeBundle() {
    const distDir = path.resolve('dist');
    fs.rmSync(path.join(distDir, 'assets/aistudio'), { recursive: true, force: true });

    const swPath = path.join(distDir, 'sw.js');
    if (!fs.existsSync(swPath)) return;

    const files = walkFiles(distDir, distDir)
      .filter((rel) => rel !== 'sw.js' && !rel.startsWith('assets/aistudio/') && !rel.startsWith('pdfjs/') && !rel.endsWith('.map'))
      .sort();

    const hash = crypto.createHash('sha256');
    for (const rel of files) {
      hash.update(rel);
      hash.update(fs.readFileSync(path.join(distDir, rel)));
    }
    const cacheName = `vertice-pwa-${hash.digest('hex').slice(0, 12)}`;
    const precacheUrls = ['./', ...files.map((rel) => `./${rel}`)];

    const template = fs.readFileSync(swPath, 'utf8');
    const rendered = template
      .replace("'__VERTICE_CACHE_NAME__'", JSON.stringify(cacheName))
      .replace('__VERTICE_PRECACHE_URLS__', JSON.stringify(precacheUrls));
    fs.writeFileSync(swPath, rendered, 'utf8');
  },
};

export default defineConfig({
  plugins: [react(), excludeAiStudioAssetsAndBuildSw],
  base: process.env.VITE_BASE || './',
  server: { port: 3000, host: '0.0.0.0' },
  build: { outDir: 'dist', emptyOutDir: true },
});
