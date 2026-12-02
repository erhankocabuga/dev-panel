import type { Detection, Platform, ProfileSuggestion } from '@devpanel/shared';
import { sha256Hex } from '@devpanel/shared/node';
import type { DetectFolderResult, Registry } from './registry.js';
import type { ScanFs } from './scan-fs.js';
import type { DirEntry } from './types.js';

export interface ScannedFolder {
  path: string;
  name: string;
  recognized: boolean;
  signature: string;
  detections: Detection[];
  primaryAdapterId: string | null;
  suggestions: Record<string, ProfileSuggestion[]>;
  errors: { adapterId: string; message: string }[];
  fromCache: boolean;
}

export interface CacheEntry {
  signature: string;
  result: DetectFolderResult;
}

export interface ScanOptions {
  root: string;
  maxDepth?: number;
  extraIgnores?: readonly string[];
  isUnsupportedPath?: (path: string) => boolean;
  cache?: Record<string, CacheEntry>;
}

export interface ScanResult {
  folders: ScannedFolder[];
  durationMs: number;
}

export interface ScanService {
  scan(options: ScanOptions): Promise<ScanResult>;
}

export const DEFAULT_IGNORES = [
  'node_modules', 'bin', 'obj', '.git', 'dist', 'build', 'out', 'target',
  '.venv', 'venv', '__pycache__', '.next', '.idea', '.vs',
] as const;

const MARKER_NAMES = new Set([
  'package.json', 'pyproject.toml', 'requirements.txt', 'Pipfile', 'uv.lock', 'poetry.lock',
  'manage.py', 'setup.py', '.devpanel.json',
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb',
]);
const MARKER_EXTS = ['.sln', '.slnx', '.csproj'];

export function toCacheEntry(f: ScannedFolder): CacheEntry {
  return {
    signature: f.signature,
    result: {
      detections: f.detections,
      primaryAdapterId: f.primaryAdapterId,
      suggestions: f.suggestions,
      errors: f.errors,
    },
  };
}

function limiter(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

export function createScanService(deps: {
  scanFs: ScanFs;
  registry: Registry;
  platform: Platform;
  concurrency?: number;
  timeoutMs?: number;
}): ScanService {
  const { scanFs, registry, platform } = deps;
  const adapterMarkers = new Set(registry.adapters.flatMap((a) => a.signatureFiles ?? []));

  const isMarker = (name: string) =>
    MARKER_NAMES.has(name) ||
    adapterMarkers.has(name) ||
    MARKER_EXTS.some((e) => name.toLowerCase().endsWith(e));

  return {
    async scan(opts) {
      const started = performance.now();
      const maxDepth = opts.maxDepth ?? 2;
      const ignores = new Set<string>([...DEFAULT_IGNORES, ...(opts.extraIgnores ?? [])].map((s) => s.toLowerCase()));
      const cache = opts.cache ?? {};
      const run = limiter(deps.concurrency ?? 16);
      const sep = opts.root.includes('\\') && !opts.root.includes('/') ? '\\' : '/';
      const join = (a: string, b: string) => a.replace(/[\\/]+$/, '') + sep + b;

      const candidatesOf = (parent: string, entries: readonly DirEntry[]) =>
        entries
          .filter((e) => e.kind === 'dir' && !e.name.startsWith('.') && !ignores.has(e.name.toLowerCase()))
          .map((e) => ({ name: e.name, path: join(parent, e.name) }))
          .filter((c) => !opts.isUnsupportedPath?.(c.path));

      async function signatureOf(path: string, entries: readonly DirEntry[]): Promise<string> {
        const files = entries.filter((e) => e.kind !== 'dir' && isMarker(e.name)).sort((a, b) => (a.name < b.name ? -1 : 1));
        const parts = await Promise.all(
          files.map(async (e) => {
            const st = await scanFs.stat(join(path, e.name));
            return st ? `${e.name}|${st.mtimeMs}|${st.size}` : `${e.name}|-`;
          }),
        );
        return sha256Hex(parts.join('\n')).slice(0, 16);
      }

      interface Analyzed {
        folder: ScannedFolder;
        entries: DirEntry[];
      }

      const analyze = (path: string, name: string): Promise<Analyzed | null> =>
        run(async () => {
          let entries: DirEntry[];
          try {
            entries = await scanFs.readdir(path);
          } catch {
            return null;
          }
          const signature = await signatureOf(path, entries);
          const hit = cache[path];
          let result: DetectFolderResult;
          let fromCache = false;
          if (hit && hit.signature === signature) {
            result = hit.result;
            fromCache = true;
          } else {
            result = await registry.detectFolder(path, entries, { platform, scanFs, timeoutMs: deps.timeoutMs ?? 500 });
          }
          return {
            entries,
            folder: {
              path,
              name,
              recognized: result.detections.length > 0,
              signature,
              detections: result.detections,
              primaryAdapterId: result.primaryAdapterId,
              suggestions: result.suggestions,
              errors: result.errors,
              fromCache,
            },
          };
        });

      async function visit(path: string, name: string, depth: number): Promise<ScannedFolder[]> {
        const a = await analyze(path, name);
        if (!a) return [];
        if (a.folder.recognized) return [a.folder];
        let children: ScannedFolder[] = [];
        if (depth < maxDepth) {
          const nested = await Promise.all(
            candidatesOf(path, a.entries).map((c) => visit(c.path, c.name, depth + 1)),
          );
          children = nested.flat().filter((f) => f.recognized);
        }
        if (children.length > 0) return children;
        return depth === 1 ? [a.folder] : [];
      }

      let rootEntries: DirEntry[] = [];
      try {
        rootEntries = await scanFs.readdir(opts.root);
      } catch {
        rootEntries = [];
      }
      const lists = await Promise.all(
        candidatesOf(opts.root, rootEntries).map((c) => visit(c.path, c.name, 1)),
      );
      const folders = lists.flat().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      return { folders, durationMs: performance.now() - started };
    },
  };
}
