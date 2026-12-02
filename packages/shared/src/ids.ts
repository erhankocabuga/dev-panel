import { createHash } from 'node:crypto';

/**
 * folderId = first 16 hex chars of sha256(normalized real path).
 * Callers pass a path already normalized by `PlatformAdapter.fs.normalizeForId`.
 */
export function folderIdFromNormalizedPath(normalizedPath: string): string {
  return createHash('sha256').update(normalizedPath, 'utf8').digest('hex').slice(0, 16);
}

/** Canonical JSON: object keys sorted recursively, used for fingerprints. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}
