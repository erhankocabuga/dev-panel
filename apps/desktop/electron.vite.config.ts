import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Workspace packages ship TypeScript sources, so they must be bundled, not externalized.
const workspace = [
  '@devpanel/shared',
  '@devpanel/protocol',
  '@devpanel/detector',
  '@devpanel/platform',
  '@devpanel/profiles',
  '@devpanel/host',
  '@devpanel/host-client',
  '@devpanel/adapter-node',
  '@devpanel/adapter-dotnet',
  '@devpanel/adapter-python',
];

export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: [...workspace, 'zod'] },
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          // Terminal Host entry, launched as a detached ELECTRON_RUN_AS_NODE process.
          host: resolve(__dirname, '../../packages/host/src/entry.ts'),
        },
        external: ['node-pty'],
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: { exclude: [...workspace, 'zod'] },
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
        // Sandboxed preloads must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } },
    },
  },
});
