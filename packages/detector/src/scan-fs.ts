import * as nodeFs from 'node:fs/promises';
import type { DirEntry } from './types.js';

export interface ScanStat {
  readonly mtimeMs: number;
  readonly size: number;
  readonly isFile: boolean;
  readonly isDir: boolean;
  readonly isSymlink: boolean;
}

/** Low-level async file system used by the scanner. `stat` does not follow symlinks. */
export interface ScanFs {
  readdir(path: string): Promise<DirEntry[]>;
  /** lstat semantics; null when the path does not exist. */
  stat(path: string): Promise<ScanStat | null>;
  readFile(path: string): Promise<string>;
  realpath(path: string): Promise<string>;
}

function kindOf(d: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }): DirEntry['kind'] {
  if (d.isSymbolicLink()) return 'symlink';
  if (d.isDirectory()) return 'dir';
  if (d.isFile()) return 'file';
  return 'other';
}

export function createNodeScanFs(): ScanFs {
  return {
    async readdir(path) {
      const items = await nodeFs.readdir(path, { withFileTypes: true });
      return items.map((d) => ({ name: d.name, kind: kindOf(d) }));
    },
    async stat(path) {
      try {
        const s = await nodeFs.lstat(path);
        return {
          mtimeMs: s.mtimeMs,
          size: s.size,
          isFile: s.isFile(),
          isDir: s.isDirectory(),
          isSymlink: s.isSymbolicLink(),
        };
      } catch {
        return null;
      }
    },
    readFile: (path) => nodeFs.readFile(path, 'utf8'),
    realpath: (path) => nodeFs.realpath(path),
  };
}

export type MemoryNode =
  | string
  | { type: 'file'; content: string; mtimeMs?: number }
  | { type: 'dir' }
  | { type: 'symlink'; target: string };

/** Keys are absolute `/`-separated paths; missing parent directories are implied. */
export type MemoryTree = Record<string, MemoryNode>;

function splitPath(p: string): string[] {
  return p.split('/').filter((s) => s !== '' && s !== '.');
}

export interface MemoryScanFs extends ScanFs {
  /** Number of readdir calls per path (for tests). */
  readonly readdirCalls: string[];
}

export function createMemoryScanFs(tree: MemoryTree): MemoryScanFs {
  const nodes = new Map<string, Exclude<MemoryNode, string> | { type: 'file'; content: string; mtimeMs?: number }>();
  const dirs = new Set<string>(['/']);
  const key = (parts: string[]) => '/' + parts.join('/');
  for (const [p, n] of Object.entries(tree)) {
    const parts = splitPath(p);
    for (let i = 1; i < parts.length; i++) dirs.add(key(parts.slice(0, i)));
    const node = typeof n === 'string' ? ({ type: 'file', content: n } as const) : n;
    if (node.type === 'dir') dirs.add(key(parts));
    else nodes.set(key(parts), node);
  }

  /** Resolve symlinks in all components (and the last one when followLast). */
  function resolve(path: string, followLast: boolean): string {
    let pending = splitPath(path);
    let resolved: string[] = [];
    let hops = 0;
    while (pending.length > 0) {
      const seg = pending.shift() as string;
      if (seg === '..') {
        resolved.pop();
        continue;
      }
      const next = [...resolved, seg];
      const node = nodes.get(key(next));
      if (node?.type === 'symlink' && (followLast || pending.length > 0)) {
        if (++hops > 40) throw Object.assign(new Error('ELOOP'), { code: 'ELOOP' });
        const target = node.target;
        if (target.startsWith('/')) resolved = [];
        pending = [...splitPath(target), ...pending];
        continue;
      }
      resolved = next;
    }
    return key(resolved);
  }

  const enoent = (p: string) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
  const exists = (k: string) => dirs.has(k) || nodes.has(k);
  const readdirCalls: string[] = [];

  return {
    readdirCalls,
    async readdir(path) {
      readdirCalls.push(path);
      const real = resolve(path, true);
      if (!dirs.has(real)) throw enoent(path);
      const prefix = real === '/' ? '/' : real + '/';
      const out = new Map<string, DirEntry['kind']>();
      for (const d of dirs) {
        if (d !== real && d.startsWith(prefix) && !d.slice(prefix.length).includes('/'))
          out.set(d.slice(prefix.length), 'dir');
      }
      for (const [k, n] of nodes) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
          out.set(k.slice(prefix.length), n.type === 'symlink' ? 'symlink' : 'file');
      }
      return [...out].map(([name, kind]) => ({ name, kind }));
    },
    async stat(path) {
      const k = resolve(path, false);
      const n = nodes.get(k);
      if (n) {
        return {
          mtimeMs: n.type === 'file' ? (n.mtimeMs ?? 1) : 1,
          size: n.type === 'file' ? Buffer.byteLength(n.content) : 0,
          isFile: n.type === 'file',
          isDir: false,
          isSymlink: n.type === 'symlink',
        };
      }
      if (dirs.has(k)) return { mtimeMs: 1, size: 0, isFile: false, isDir: true, isSymlink: false };
      return null;
    },
    async readFile(path) {
      const k = resolve(path, true);
      const n = nodes.get(k);
      if (!n || n.type !== 'file') throw enoent(path);
      return n.content;
    },
    async realpath(path) {
      const k = resolve(path, true);
      if (!exists(k)) throw enoent(path);
      return k;
    },
  };
}
