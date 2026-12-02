import { describe, expect, it } from 'vitest';
import { createMemoryScanFs, createRegistry } from '../src/index.js';
import { fakeAdapter } from './helpers.js';

const scanFs = createMemoryScanFs({ '/p/a/package.json': '{}', '/p/a/tsconfig.json': '{}' });
const entries = [
  { name: 'package.json', kind: 'file' as const },
  { name: 'tsconfig.json', kind: 'file' as const },
];
const opts = { platform: 'darwin' as const, scanFs };

describe('registry', () => {
  it('picks highest confidence', async () => {
    const reg = createRegistry([fakeAdapter('a', { confidence: 'low' }), fakeAdapter('b', { confidence: 'high' })]);
    const r = await reg.detectFolder('/p/a', entries, opts);
    expect(r.primaryAdapterId).toBe('b');
    expect(r.detections).toHaveLength(2);
    expect(Object.keys(r.suggestions).sort()).toEqual(['a', 'b']);
  });
  it('ties: more marker files, then registration order', async () => {
    const one = fakeAdapter('one');
    const two = fakeAdapter('two', { signatureFiles: ['package.json', 'tsconfig.json'] });
    expect((await createRegistry([one, two]).detectFolder('/p/a', entries, opts)).primaryAdapterId).toBe('two');
    const x = fakeAdapter('x');
    const y = fakeAdapter('y');
    expect((await createRegistry([x, y]).detectFolder('/p/a', entries, opts)).primaryAdapterId).toBe('x');
  });
  it('isolates throwing adapters', async () => {
    const bad = fakeAdapter('bad', {
      detect: async () => {
        throw new Error('boom');
      },
    });
    const r = await createRegistry([bad, fakeAdapter('ok')]).detectFolder('/p/a', entries, opts);
    expect(r.primaryAdapterId).toBe('ok');
    expect(r.errors).toEqual([{ adapterId: 'bad', message: 'boom' }]);
  });
  it('times out hanging adapters and aborts the signal', async () => {
    let aborted = false;
    const slow = fakeAdapter('slow', {
      detect: (ctx) =>
        new Promise(() => {
          ctx.signal.addEventListener('abort', () => (aborted = true));
        }),
    });
    const r = await createRegistry([slow, fakeAdapter('ok')]).detectFolder('/p/a', entries, { ...opts, timeoutMs: 30 });
    expect(r.primaryAdapterId).toBe('ok');
    expect(r.errors[0]?.adapterId).toBe('slow');
    expect(r.errors[0]?.message).toMatch(/timeout/);
    expect(aborted).toBe(true);
  });
  it('returns null primary when nothing matches', async () => {
    const r = await createRegistry([fakeAdapter('a', { marker: 'x.toml' })]).detectFolder('/p/a', entries, opts);
    expect(r.primaryAdapterId).toBeNull();
    expect(r.detections).toEqual([]);
  });
});
