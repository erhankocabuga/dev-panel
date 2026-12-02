import type { Detection } from '@devpanel/shared';
import type { RuntimeAdapter } from '../src/index.js';

export function fakeAdapter(
  id: string,
  opts: {
    marker?: string;
    confidence?: Detection['confidence'];
    signatureFiles?: string[];
    detect?: RuntimeAdapter['detect'];
  } = {},
): RuntimeAdapter & { calls: { detect: number } } {
  const marker = opts.marker ?? 'package.json';
  const calls = { detect: 0 };
  return {
    id,
    displayName: id,
    apiVersion: 1,
    signatureFiles: opts.signatureFiles ?? [marker],
    calls,
    matches: (entries) => entries.some((e) => e.name === marker),
    detect:
      opts.detect ??
      (async () => {
        calls.detect++;
        return {
          adapterId: id,
          runtime: id,
          frameworks: [],
          confidence: opts.confidence ?? 'high',
          evidence: [],
          facts: {},
        };
      }),
    suggestProfiles: async () => [],
  };
}
