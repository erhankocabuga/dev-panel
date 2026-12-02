import type { Detection, Platform, ProfileSuggestion } from '@devpanel/shared';

export interface DirEntry {
  readonly name: string;
  readonly kind: 'file' | 'dir' | 'symlink' | 'other';
}

/**
 * Read-only file access confined to one folder. All paths are relative to
 * the folder root and use `/` separators. Implementations must reject paths that
 * escape the folder and files larger than the size limit (default 1 MB).
 */
export interface ReadonlyFs {
  readText(relPath: string): Promise<string | null>;
  readJson<T = unknown>(relPath: string): Promise<T | null>;
  exists(relPath: string): Promise<boolean>;
  list(relDir: string): Promise<DirEntry[]>;
}

export interface DetectContext {
  readonly folderPath: string;
  readonly entries: readonly DirEntry[];
  readonly fs: ReadonlyFs;
  readonly platform: Platform;
  readonly signal: AbortSignal;
}

/** A runtime adapter is pure: it only reads through `ctx.fs` and never executes anything. */
export interface RuntimeAdapter {
  readonly id: string;
  readonly displayName: string;
  readonly apiVersion: 1;
  /** Cheap pre-filter on directory entries only. */
  matches(entries: readonly DirEntry[]): boolean;
  /** Bounded file reads, no side effects. */
  detect(ctx: DetectContext): Promise<Detection | null>;
  suggestProfiles(detection: Detection, ctx: DetectContext): Promise<ProfileSuggestion[]>;
  /** Names of root files whose (name, mtime, size) form the cache signature. */
  readonly signatureFiles?: readonly string[];
}
