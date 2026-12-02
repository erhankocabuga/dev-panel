import type { ScanFs } from './scan-fs.js';
import type { DirEntry, ReadonlyFs } from './types.js';

export interface ReadonlyFsOptions {
  maxBytes?: number;
  /** Compare paths case-insensitively (Windows). */
  caseInsensitive?: boolean;
}

/** Returns normalized segments, or null when the path is absolute or escapes. */
function parseRel(rel: string): string[] | null {
  if (rel.startsWith('/') || rel.includes('\\') || /^[a-zA-Z]:/.test(rel) || rel.includes('\0')) return null;
  const out: string[] = [];
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out;
}

export function createReadonlyFs(
  scanFs: ScanFs,
  folderPath: string,
  options: ReadonlyFsOptions = {},
): ReadonlyFs {
  const maxBytes = options.maxBytes ?? 1024 * 1024;
  const ci = options.caseInsensitive ?? false;
  const sep = folderPath.includes('\\') && !folderPath.includes('/') ? '\\' : '/';
  const norm = (p: string) => (ci ? p.toLowerCase() : p);
  let rootReal: Promise<string> | undefined;
  const getRoot = () => (rootReal ??= scanFs.realpath(folderPath));

  /** Resolve to a real path inside the folder, or null. */
  async function resolveInside(rel: string): Promise<string | null> {
    const parts = parseRel(rel);
    if (!parts) return null;
    try {
      const root = await getRoot();
      const full = parts.length ? folderPath.replace(/[\\/]+$/, '') + sep + parts.join(sep) : folderPath;
      const real = await scanFs.realpath(full);
      const r = norm(real);
      const b = norm(root);
      if (r === b || r.startsWith(b.endsWith(sep) ? b : b + sep)) return real;
      return null;
    } catch {
      return null;
    }
  }

  async function readText(rel: string): Promise<string | null> {
    const real = await resolveInside(rel);
    if (!real) return null;
    try {
      const st = await scanFs.stat(real);
      if (!st || !st.isFile || st.size > maxBytes) return null;
      return await scanFs.readFile(real);
    } catch {
      return null;
    }
  }

  return {
    readText,
    async readJson<T = unknown>(rel: string) {
      const text = await readText(rel);
      if (text === null) return null;
      try {
        return JSON.parse(text.replace(/^﻿/, '')) as T;
      } catch {
        return null;
      }
    },
    async exists(rel) {
      return (await resolveInside(rel)) !== null;
    },
    async list(rel): Promise<DirEntry[]> {
      const real = await resolveInside(rel);
      if (!real) return [];
      try {
        return await scanFs.readdir(real);
      } catch {
        return [];
      }
    },
  };
}
