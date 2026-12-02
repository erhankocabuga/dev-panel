import type { Detection, Platform, ProfileSuggestion } from '@devpanel/shared';
import { createReadonlyFs } from './readonly-fs.js';
import type { ScanFs } from './scan-fs.js';
import type { DetectContext, DirEntry, RuntimeAdapter } from './types.js';

export interface DetectFolderOptions {
  platform: Platform;
  scanFs: ScanFs;
  timeoutMs?: number;
}

export interface DetectFolderResult {
  detections: Detection[];
  primaryAdapterId: string | null;
  suggestions: Record<string, ProfileSuggestion[]>;
  errors: { adapterId: string; message: string }[];
}

export interface Registry {
  readonly adapters: readonly RuntimeAdapter[];
  detectFolder(
    folderPath: string,
    entries: readonly DirEntry[],
    options: DetectFolderOptions,
  ): Promise<DetectFolderResult>;
}

const RANK = { high: 3, medium: 2, low: 1 } as const;

async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctl.abort();
      reject(new Error(`timeout after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(ctl.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function createRegistry(adapters: RuntimeAdapter[]): Registry {
  const list = [...adapters];
  return {
    adapters: list,
    async detectFolder(folderPath, entries, { platform, scanFs, timeoutMs = 500 }) {
      const fs = createReadonlyFs(scanFs, folderPath, { caseInsensitive: platform === 'win32' });
      const errors: DetectFolderResult['errors'] = [];
      const names = new Set(entries.map((e) => e.name));

      const results = await Promise.all(
        list.map(async (adapter, order) => {
          try {
            if (!adapter.matches(entries)) return null;
            const out = await withTimeout(async (signal) => {
              const ctx: DetectContext = { folderPath, entries, fs, platform, signal };
              const detection = await adapter.detect(ctx);
              if (!detection) return null;
              const suggestions = await adapter.suggestProfiles(detection, ctx);
              return { detection, suggestions };
            }, timeoutMs);
            if (!out) return null;
            const markers = (adapter.signatureFiles ?? []).filter((f) => names.has(f)).length;
            return { adapter, order, markers, ...out };
          } catch (e) {
            errors.push({ adapterId: adapter.id, message: e instanceof Error ? e.message : String(e) });
            return null;
          }
        }),
      );

      const hits = results.filter((r): r is NonNullable<typeof r> => r !== null);
      const suggestions: Record<string, ProfileSuggestion[]> = {};
      for (const h of hits) suggestions[h.adapter.id] = h.suggestions;
      const best = [...hits].sort(
        (a, b) =>
          RANK[b.detection.confidence] - RANK[a.detection.confidence] ||
          b.markers - a.markers ||
          a.order - b.order,
      )[0];
      return {
        detections: hits.map((h) => h.detection),
        primaryAdapterId: best ? best.adapter.id : null,
        suggestions,
        errors,
      };
    },
  };
}
