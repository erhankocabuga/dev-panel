import { describe, expect, it } from 'vitest';
import { createMemoryScanFs, createReadonlyFs } from '../src/index.js';

const fs = createMemoryScanFs({
  '/p/proj/package.json': '{"a":1}',
  '/p/proj/bad.json': '{oops',
  '/p/proj/big.txt': 'x'.repeat(100),
  '/p/proj/src/a.txt': 'hi',
  '/p/proj/linkout': { type: 'symlink', target: '/p/secret' },
  '/p/proj/linkin': { type: 'symlink', target: '/p/proj/src' },
  '/p/secret/s.txt': 'secret',
  '/p/other/o.txt': 'other',
});

describe('createReadonlyFs', () => {
  const r = createReadonlyFs(fs, '/p/proj', { maxBytes: 50 });
  it('reads files and json', async () => {
    expect(await r.readText('src/a.txt')).toBe('hi');
    expect(await r.readJson('package.json')).toEqual({ a: 1 });
    expect(await r.exists('src')).toBe(true);
    expect((await r.list('src')).map((e) => e.name)).toEqual(['a.txt']);
  });
  it('returns null for missing, bad json, oversized', async () => {
    expect(await r.readText('nope.txt')).toBeNull();
    expect(await r.readJson('bad.json')).toBeNull();
    expect(await r.readText('big.txt')).toBeNull();
  });
  it('rejects .. escapes and absolute paths', async () => {
    expect(await r.readText('../secret/s.txt')).toBeNull();
    expect(await r.readText('src/../../other/o.txt')).toBeNull();
    expect(await r.readText('/p/secret/s.txt')).toBeNull();
    expect(await r.readText('C:/x')).toBeNull();
    expect(await r.exists('..')).toBe(false);
    expect(await r.list('..')).toEqual([]);
    expect(await r.readText('src/../package.json')).toBe('{"a":1}');
  });
  it('rejects symlinks escaping the folder but allows inner ones', async () => {
    expect(await r.readText('linkout/s.txt')).toBeNull();
    expect(await r.exists('linkout')).toBe(false);
    expect(await r.readText('linkin/a.txt')).toBe('hi');
  });
});
