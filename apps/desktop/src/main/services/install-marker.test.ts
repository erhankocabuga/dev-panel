import { mkdtempSync, mkdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkNewInstall, installStamp } from './install-marker';

describe('install marker', () => {
  it('a new copy of the app counts as a new install once; the same copy does not', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dl-install-'));
    expect(await checkNewInstall(dir, 1000)).toBe(true); // no record yet
    expect(await checkNewInstall(dir, 1000)).toBe(false);
    expect(await checkNewInstall(dir, 2000)).toBe(true); // reinstalled
    expect(await checkNewInstall(dir, 2000)).toBe(false);
    expect(await checkNewInstall(dir, null)).toBe(false); // unknown: never forces the welcome
  });

  it('macOS stamps the .app bundle, other platforms the executable', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dl-install-'));
    const exe = join(dir, 'Dev Panel.app/Contents/MacOS/Dev Panel');
    mkdirSync(exe, { recursive: true });
    expect(await installStamp(exe, 'darwin')).toBeTypeOf('number');
    expect(await installStamp(join(dir, 'missing.exe'), 'win32')).toBeNull();
    utimesSync(dir, new Date(), new Date());
  });
});
