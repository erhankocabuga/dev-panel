import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNodeScanFs, createRegistry, createScanService } from '../src/index.js';
import { fakeAdapter } from './helpers.js';

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'devpanel-perf-'));
  for (let i = 0; i < 200; i++) {
    const p = join(root, `proj-${String(i).padStart(3, '0')}`);
    mkdirSync(join(p, 'src'), { recursive: true });
    writeFileSync(join(p, 'package.json'), '{"name":"x"}');
    if (i % 10 === 0) {
      for (let d = 0; d < 20; d++)
        for (let e = 0; e < 5; e++) mkdirSync(join(p, 'node_modules', `pkg${d}`, `sub${e}`, 'lib'), { recursive: true });
    }
  }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('scan performance (AC-3)', () => {
  it('cold scan of 200 folders < 1000ms', async () => {
    const svc = createScanService({
      scanFs: createNodeScanFs(),
      registry: createRegistry([fakeAdapter('node')]),
      platform: 'darwin',
    });
    const r = await svc.scan({ root });
    expect(r.folders).toHaveLength(200);
    expect(r.folders.every((f) => f.recognized)).toBe(true);
    expect(r.durationMs).toBeLessThan(1000);
  });
});
