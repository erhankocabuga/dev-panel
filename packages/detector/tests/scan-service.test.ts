import { describe, expect, it } from 'vitest';
import {
  createMemoryScanFs,
  createRegistry,
  createScanService,
  toCacheEntry,
  type MemoryTree,
} from '../src/index.js';
import { fakeAdapter } from './helpers.js';

function setup(tree: MemoryTree) {
  const scanFs = createMemoryScanFs(tree);
  const adapter = fakeAdapter('node');
  const svc = createScanService({ scanFs, registry: createRegistry([adapter]), platform: 'darwin' });
  return { scanFs, adapter, svc };
}

describe('ScanService', () => {
  it('finds depth-1 projects and grouping folders, never descends into recognized', async () => {
    const { svc } = setup({
      '/r/app/package.json': '{}',
      '/r/app/inner/package.json': '{}',
      '/r/client-x/api/package.json': '{}',
      '/r/client-x/web/package.json': '{}',
      '/r/client-x/docs/readme.md': '',
      '/r/empty/deep/deeper/package.json': '{}',
      '/r/empty/x.txt': '',
    });
    const { folders } = await svc.scan({ root: '/r' });
    expect(folders.map((f) => [f.path, f.recognized])).toEqual([
      ['/r/app', true],
      ['/r/client-x/api', true],
      ['/r/client-x/web', true],
      ['/r/empty', false],
    ]);
    expect(folders[1]?.name).toBe('api');
  });
  it('respects maxDepth', async () => {
    const { svc } = setup({ '/r/g/a/package.json': '{}' });
    expect((await svc.scan({ root: '/r', maxDepth: 1 })).folders.map((f) => f.path)).toEqual(['/r/g']);
    expect((await svc.scan({ root: '/r', maxDepth: 2 })).folders.map((f) => f.path)).toEqual(['/r/g/a']);
  });
  it('ignores default, dot and extra directories', async () => {
    const { svc } = setup({
      '/r/node_modules/package.json': '{}',
      '/r/.hidden/package.json': '{}',
      '/r/skipme/package.json': '{}',
      '/r/g/dist/package.json': '{}',
      '/r/g/.git/package.json': '{}',
      '/r/ok/package.json': '{}',
    });
    const { folders } = await svc.scan({ root: '/r', extraIgnores: ['skipme'] });
    expect(folders.map((f) => f.path)).toEqual(['/r/g', '/r/ok']);
    expect(folders[0]?.recognized).toBe(false);
  });
  it('does not follow symlinked directories and honors isUnsupportedPath', async () => {
    const { svc } = setup({
      '/ext/proj/package.json': '{}',
      '/r/link': { type: 'symlink', target: '/ext/proj' },
      '/r/real/package.json': '{}',
      '/r/wsl/package.json': '{}',
    });
    const { folders } = await svc.scan({ root: '/r', isUnsupportedPath: (p) => p.endsWith('/wsl') });
    expect(folders.map((f) => f.path)).toEqual(['/r/real']);
  });
  it('only readdirs candidate folders', async () => {
    const { svc, scanFs } = setup({ '/r/a/package.json': '{}', '/r/a/src/x.ts': '' });
    await svc.scan({ root: '/r' });
    expect(scanFs.readdirCalls).toEqual(['/r', '/r/a']);
  });
  it('reuses cache when signature unchanged, redetects when changed', async () => {
    const tree: MemoryTree = { '/r/a/package.json': { type: 'file', content: '{}', mtimeMs: 5 } };
    const { svc, adapter } = setup(tree);
    const first = await svc.scan({ root: '/r' });
    expect(adapter.calls.detect).toBe(1);
    expect(first.folders[0]?.fromCache).toBe(false);
    const cache = Object.fromEntries(first.folders.map((f) => [f.path, toCacheEntry(f)]));
    const second = await svc.scan({ root: '/r', cache });
    expect(adapter.calls.detect).toBe(1);
    expect(second.folders[0]?.fromCache).toBe(true);
    expect(second.folders[0]?.primaryAdapterId).toBe('node');

    const changed = setup({ '/r/a/package.json': { type: 'file', content: '{}', mtimeMs: 6 } });
    const third = await changed.svc.scan({ root: '/r', cache });
    expect(third.folders[0]?.fromCache).toBe(false);
    expect(changed.adapter.calls.detect).toBe(1);
  });
});
