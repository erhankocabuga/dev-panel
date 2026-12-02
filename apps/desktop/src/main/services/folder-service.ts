import { EventEmitter } from 'node:events';
import { basename } from 'node:path';
import { realpath, stat } from 'node:fs/promises';
import type { CacheEntry, Registry, ScanFs, ScanService } from '@devpanel/detector';
import { AppError, type FolderView, type Platform, type Settings } from '@devpanel/shared';
import { folderIdFromNormalizedPath } from '@devpanel/shared/node';
import type { PlatformAdapter } from '@devpanel/platform';
import type { JsonStore } from '../stores/json-store.js';
import type { FolderRecord, FoldersFile } from '../stores/folder-store.js';

export interface ProfileSummary {
  profileCount: number;
  defaultProfileId: string | null;
  warnings: string[];
}

export interface FolderServiceDeps {
  store: JsonStore<typeof FoldersFile>;
  scan: ScanService;
  registry: Registry;
  scanFs: ScanFs;
  platform: PlatformAdapter;
  settings: () => Settings;
  summarize: (folderId: string, record: FolderRecord) => Promise<ProfileSummary>;
  liveSessionIds: (folderId: string) => string[];
  log: (msg: string) => void;
}

/** Owns folder discovery + metadata (FR-D*). Emits `changed` with fresh views. */
export class FolderService extends EventEmitter {
  /** Folder ids found in the current root by the last scan (plus manual folders). */
  private visible = new Set<string>();
  private lastScanAt = 0;
  private scanning: Promise<void> | null = null;

  constructor(private readonly deps: FolderServiceDeps) {
    super();
  }

  idFor(path: string): string {
    return folderIdFromNormalizedPath(this.deps.platform.fs.normalizeForId(path));
  }

  record(folderId: string): FolderRecord {
    const r = this.deps.store.get().folders[folderId];
    if (!r) throw new AppError('FOLDER_NOT_FOUND', 'Folder not found');
    return r;
  }

  /** Cached list first: views from folders.json before any scan ran. */
  async primeFromCache(): Promise<void> {
    const file = await this.deps.store.load();
    const roots = this.deps.settings().roots;
    for (const [id, r] of Object.entries(file.folders)) {
      if (r.manuallyAdded || roots.some((root) => isInside(root, r.path))) this.visible.add(id);
    }
  }

  /** Throttled rescan used on window focus (at most once per 30 s). */
  rescanIfStale(minIntervalMs = 30_000): void {
    if (Date.now() - this.lastScanAt >= minIntervalMs) void this.rescan().catch(() => {});
  }

  rescan(): Promise<void> {
    // Until the welcome screen is done no folder is read (macOS would ask for Desktop/Documents access).
    if (!this.deps.settings().ui.welcomed) return Promise.resolve();
    if (!this.scanning) {
      this.scanning = this.doRescan().finally(() => {
        this.scanning = null;
      });
    }
    return this.scanning;
  }

  private async doRescan(): Promise<void> {
    this.lastScanAt = Date.now();
    const settings = this.deps.settings();
    const root = settings.roots[0];
    const file = await this.deps.store.load();
    const byPath = new Map(Object.values(file.folders).map((r) => [r.path, r] as const));
    const cache: Record<string, CacheEntry> = {};
    for (const r of Object.values(file.folders)) {
      if (r.cache) {
        cache[r.path] = {
          signature: r.cache.signature,
          result: { detections: r.cache.detections, primaryAdapterId: r.cache.primaryAdapterId, suggestions: r.cache.suggestions, errors: [] },
        };
      }
    }
    const now = new Date().toISOString();
    const next: FoldersFile = { schemaVersion: 1, folders: { ...file.folders } };
    const visible = new Set<string>();

    if (root && (await isDir(root))) {
      const realRoot = await realpath(root);
      try {
        const res = await this.deps.scan.scan({
          root: realRoot,
          maxDepth: settings.scan.maxDepth,
          extraIgnores: settings.scan.extraIgnores,
          isUnsupportedPath: (p) => this.deps.platform.fs.isUnsupportedPath(p),
          cache,
        });
        this.deps.log(`scan ${realRoot}: ${res.folders.length} folders in ${Math.round(res.durationMs)} ms`);
        for (const f of res.folders) {
          for (const e of f.errors) this.deps.log(`adapter ${e.adapterId} failed for ${f.path}: ${e.message}`);
          const id = this.idFor(f.path);
          const prev = next.folders[id] ?? byPath.get(f.path);
          next.folders[id] = {
            path: f.path,
            name: f.name,
            pinned: prev?.pinned ?? false,
            hidden: prev?.hidden ?? false,
            manuallyAdded: prev?.manuallyAdded ?? false,
            defaultProfileId: prev?.defaultProfileId ?? null,
            preferredSolution: prev?.preferredSolution ?? null,
            lastSeenAt: now,
            cache: {
              signature: f.signature,
              recognized: f.recognized,
              detections: f.detections,
              primaryAdapterId: f.primaryAdapterId,
              suggestions: f.suggestions,
            },
          };
          visible.add(id);
        }
      } catch (err) {
        this.deps.log(`scan failed: ${(err as Error).stack ?? String(err)}`);
        throw new AppError('SCAN_FAILED', `Scanning ${root} failed`);
      }
    }

    // Manually added folders (FR-D9) are re-detected individually.
    for (const [id, r] of Object.entries(next.folders)) {
      if (!r.manuallyAdded || visible.has(id)) continue;
      if (!(await isDir(r.path))) continue;
      next.folders[id] = { ...r, lastSeenAt: now, cache: await this.detectSingle(r.path) };
      visible.add(id);
    }

    await this.deps.store.set(next);
    this.visible = visible;
    await this.emitChanged();
  }

  private async detectSingle(path: string): Promise<FolderRecord['cache']> {
    const entries = await this.deps.scanFs.readdir(path);
    const res = await this.deps.registry.detectFolder(path, entries, { platform: this.deps.platform.id as Platform, scanFs: this.deps.scanFs });
    return {
      signature: '',
      recognized: res.detections.length > 0,
      detections: res.detections,
      primaryAdapterId: res.primaryAdapterId,
      suggestions: res.suggestions,
    };
  }

  async addManual(path: string): Promise<FolderView> {
    const real = await realpath(path);
    const id = this.idFor(real);
    const cache = await this.detectSingle(real);
    await this.deps.store.update((f) => {
      const prev = f.folders[id];
      return {
        ...f,
        folders: {
          ...f.folders,
          [id]: {
            path: real,
            name: basename(real),
            // A folder the user added on purpose is marked as a favourite.
            pinned: true,
            hidden: false,
            manuallyAdded: true,
            defaultProfileId: prev?.defaultProfileId ?? null,
            preferredSolution: prev?.preferredSolution ?? null,
            lastSeenAt: new Date().toISOString(),
            cache,
          },
        },
      };
    });
    this.visible.add(id);
    await this.emitChanged();
    return (await this.view(id))!;
  }

  /** Forgets every folder record (scanned and manual). Run with an empty root so a rescan finds nothing. */
  async clearAll(): Promise<void> {
    await this.deps.store.set({ schemaVersion: 1, folders: {} });
    this.visible = new Set();
    await this.emitChanged();
  }

  async patch(folderId: string, patch: Partial<Pick<FolderRecord, 'pinned' | 'hidden' | 'defaultProfileId' | 'preferredSolution'>>): Promise<void> {
    this.record(folderId);
    await this.deps.store.update((f) => ({ ...f, folders: { ...f.folders, [folderId]: { ...f.folders[folderId]!, ...patch } } }));
    await this.emitChanged();
  }

  async view(folderId: string): Promise<FolderView | null> {
    const r = this.deps.store.get().folders[folderId];
    if (!r) return null;
    const summary = await this.deps.summarize(folderId, r);
    const detections = r.cache?.detections ?? [];
    const primary = detections.find((d) => d.adapterId === r.cache?.primaryAdapterId) ?? null;
    const solutions = detections.flatMap((d) => (Array.isArray(d.facts['solutions']) ? (d.facts['solutions'] as string[]) : []));
    return {
      id: folderId,
      name: r.name,
      path: r.path,
      pinned: r.pinned,
      hidden: r.hidden,
      recognized: r.cache?.recognized ?? false,
      primary: primary ? { runtime: primary.runtime, frameworks: primary.frameworks } : null,
      detections,
      hasSolution: solutions.length > 0,
      solutions,
      profileCount: summary.profileCount,
      defaultProfileId: summary.defaultProfileId,
      liveSessionIds: this.deps.liveSessionIds(folderId),
      warnings: summary.warnings,
    };
  }

  async list(): Promise<FolderView[]> {
    await this.deps.store.load();
    const views: FolderView[] = [];
    for (const id of this.visible) {
      const v = await this.view(id);
      // Hidden folders (FR-D10) are still returned, flagged `hidden`; the renderer filters
      // them out unless "Show hidden" is on, so they can be found again and unhidden.
      if (v) views.push(v);
    }
    return views.sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name));
  }

  async emitChanged(): Promise<void> {
    this.emit('changed', await this.list());
  }
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

function isInside(root: string, p: string): boolean {
  const r = root.replace(/[\\/]+$/, '');
  return p === r || p.startsWith(r + '/') || p.startsWith(r + '\\');
}
