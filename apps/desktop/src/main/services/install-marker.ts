import { readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/**
 * Uninstalling (moving the app to the Trash, or the Windows uninstaller) leaves the user's data
 * behind, so a reinstall would skip the welcome screen. The app's creation time on disk tells a
 * fresh copy apart: macOS uses the .app bundle, Windows the executable.
 */
export async function installStamp(exePath: string, platform: NodeJS.Platform): Promise<number | null> {
  const target = platform === 'darwin' ? resolve(exePath, '../../..') : exePath; // …/Dev Panel.app
  try {
    return Math.round((await stat(target)).birthtimeMs);
  } catch {
    return null;
  }
}

/** True when this copy of the app was installed after the last recorded one (or none was recorded). */
export async function checkNewInstall(userData: string, stamp: number | null): Promise<boolean> {
  if (stamp === null) return false;
  const file = join(userData, 'install.json');
  let prev: number | null = null;
  try {
    prev = (JSON.parse(await readFile(file, 'utf8')) as { installedAt?: number }).installedAt ?? null;
  } catch {
    /* first run of an installed copy */
  }
  if (prev === stamp) return false;
  await writeFile(file, JSON.stringify({ installedAt: stamp }, null, 2), { mode: 0o600 });
  return true;
}
