import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Browser-only preview of the renderer with the in-memory mock API (src/renderer/dev/mockApi.ts).
const root = resolve(import.meta.dirname, 'src/renderer');

export default defineConfig({
  root,
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: resolve(import.meta.dirname, 'out/preview'), emptyOutDir: true },
  server: { port: 5199 },
});
