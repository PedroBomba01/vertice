import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const excludeAiStudioAssets = {
  name: 'exclude-aistudio-assets',
  closeBundle() {
    fs.rmSync(path.resolve('dist/assets/aistudio'), { recursive: true, force: true });
  },
};

export default defineConfig({
  plugins: [react(), excludeAiStudioAssets],
  base: './',
  server: { port: 3000, host: '0.0.0.0' },
  build: { outDir: 'dist', emptyOutDir: true },
});
