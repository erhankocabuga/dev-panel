import { makeDeps, type PlatformOptions } from './common.js';
import { createDarwinAdapter } from './darwin.js';
import { createWin32Adapter } from './win32.js';
import type { PlatformAdapter } from './types.js';

/**
 * The ONLY place in the monorepo that reads `process.platform`.
 * Pass `platform` (and fakes) to test the other OS's logic from the current one.
 */
export function createPlatformAdapter(opts: PlatformOptions = {}): PlatformAdapter {
  const platform = opts.platform ?? detectPlatform();
  const deps = makeDeps(opts, platform);
  return platform === 'win32' ? createWin32Adapter(deps) : createDarwinAdapter(deps);
}

function detectPlatform(): 'darwin' | 'win32' {
  if (process.platform === 'darwin' || process.platform === 'win32') return process.platform;
  throw new Error(`Unsupported platform: ${process.platform}`);
}
