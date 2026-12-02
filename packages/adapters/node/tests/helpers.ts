import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DetectContext, DirEntry, ReadonlyFs } from '@devpanel/detector';

export const fixturesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const MAX_BYTES = 1024 * 1024;

function kindOf(d: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }): DirEntry['kind'] {
  if (d.isSymbolicLink()) return 'symlink';
  if (d.isFile()) return 'file';
  if (d.isDirectory()) return 'dir';
  return 'other';
}

export async function makeContext(fixture: string): Promise<DetectContext> {
  const root = path.join(fixturesRoot, fixture);
  const resolve = (rel: string): string | null => {
    const abs = path.resolve(root, rel);
    return abs === root || abs.startsWith(root + path.sep) ? abs : null;
  };
  const list = async (rel: string): Promise<DirEntry[]> => {
    const abs = resolve(rel);
    if (!abs) return [];
    try {
      const items = await fs.readdir(abs, { withFileTypes: true });
      return items.map((d) => ({ name: d.name, kind: kindOf(d) }));
    } catch {
      return [];
    }
  };
  const readText = async (rel: string): Promise<string | null> => {
    const abs = resolve(rel);
    if (!abs) return null;
    try {
      const st = await fs.stat(abs);
      if (!st.isFile() || st.size > MAX_BYTES) return null;
      return await fs.readFile(abs, 'utf8');
    } catch {
      return null;
    }
  };
  const readonlyFs: ReadonlyFs = {
    readText,
    async readJson<T = unknown>(rel: string) {
      const t = await readText(rel);
      if (t === null) return null;
      try {
        return JSON.parse(t) as T;
      } catch {
        return null;
      }
    },
    async exists(rel) {
      const abs = resolve(rel);
      if (!abs) return false;
      try {
        await fs.access(abs);
        return true;
      } catch {
        return false;
      }
    },
    list,
  };
  return {
    folderPath: root,
    entries: await list('.'),
    fs: readonlyFs,
    platform: 'darwin',
    signal: new AbortController().signal,
  };
}
