import { defineConfig } from 'vitest/config';

// Real PTYs: node-pty must live on a main thread (forks, never worker threads), and test files run
// one after another so process-tree/ps assertions and timing-sensitive scenarios do not interfere.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    pool: 'forks',
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 30_000,
  },
});
