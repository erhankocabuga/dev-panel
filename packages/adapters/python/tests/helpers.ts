import { promises as nodefs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DetectContext, DirEntry, ReadonlyFs } from '@devpanel/detector';

const MAX = 1024 * 1024;
export const fixturesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures');

function confined(root: string, rel: string): string | null {
  const abs = path.resolve(root, rel);
  return abs === root || abs.startsWith(root + path.sep) ? abs : null;
}

function makeFs(root: string): ReadonlyFs {
  return {
    async readText(rel) {
      const abs = confined(root, rel);
      if (!abs) return null;
      try {
        const st = await nodefs.stat(abs);
        if (!st.isFile() || st.size > MAX) return null;
        return await nodefs.readFile(abs, 'utf8');
      } catch {
        return null;
      }
    },
    async readJson<T>(rel: string) {
      const t = await this.readText(rel);
      if (t === null) return null;
      try {
        return JSON.parse(t) as T;
      } catch {
        return null;
      }
    },
    async exists(rel) {
      const abs = confined(root, rel);
      if (!abs) return false;
      try {
        await nodefs.stat(abs);
        return true;
      } catch {
        return false;
      }
    },
    async list(rel) {
      const abs = confined(root, rel);
      if (!abs) return [];
      return listDir(abs);
    },
  };
}

async function listDir(abs: string): Promise<DirEntry[]> {
  const ents = await nodefs.readdir(abs, { withFileTypes: true });
  return ents.map((e) => ({
    name: e.name,
    kind: e.isSymbolicLink() ? 'symlink' : e.isDirectory() ? 'dir' : e.isFile() ? 'file' : 'other',
  }));
}

export async function makeContext(
  fixture: string,
  platform: 'darwin' | 'win32' = 'darwin',
): Promise<DetectContext> {
  const root = path.join(fixturesDir, fixture);
  return {
    folderPath: root,
    entries: await listDir(root),
    fs: makeFs(root),
    platform,
    signal: new AbortController().signal,
  };
}
