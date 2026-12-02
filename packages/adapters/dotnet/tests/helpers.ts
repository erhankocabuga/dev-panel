import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DetectContext, DirEntry, ReadonlyFs } from '@devpanel/detector';

const MAX_BYTES = 1024 * 1024;
export const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

function confinedFs(root: string): ReadonlyFs {
  const resolve = (rel: string): string => {
    const abs = path.resolve(root, rel);
    if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error(`path escapes folder: ${rel}`);
    return abs;
  };
  const readText = async (rel: string): Promise<string | null> => {
    try {
      const abs = resolve(rel);
      const st = await fsp.stat(abs);
      if (!st.isFile() || st.size > MAX_BYTES) return null;
      return await fsp.readFile(abs, 'utf8');
    } catch {
      return null;
    }
  };
  return {
    readText,
    async readJson<T>(rel: string) {
      const t = await readText(rel);
      if (t === null) return null;
      try {
        return JSON.parse(t) as T;
      } catch {
        return null;
      }
    },
    async exists(rel) {
      try {
        await fsp.access(resolve(rel));
        return true;
      } catch {
        return false;
      }
    },
    async list(rel) {
      const ents = await fsp.readdir(resolve(rel), { withFileTypes: true });
      return ents.map(
        (e): DirEntry => ({
          name: e.name,
          kind: e.isSymbolicLink() ? 'symlink' : e.isDirectory() ? 'dir' : e.isFile() ? 'file' : 'other',
        }),
      );
    },
  };
}

export async function fixtureContext(name: string): Promise<DetectContext> {
  const folderPath = path.join(fixturesDir, name);
  const fs = confinedFs(folderPath);
  return {
    folderPath,
    entries: await fs.list(''),
    fs,
    platform: 'darwin',
    signal: new AbortController().signal,
  };
}
