// pnpm can skip Electron's own postinstall (for example when it reuses a cached build
// from its store), leaving the package without its binary. `pnpm dev` then fails with
// "Electron failed to install correctly". Download the binary here if it is missing.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const desktop = join(process.cwd(), 'apps', 'desktop', 'package.json');
if (existsSync(desktop)) {
  let dir;
  try {
    dir = dirname(createRequire(desktop).resolve('electron/package.json'));
  } catch {
    dir = null; // not installed (e.g. filtered install); nothing to do
  }
  if (dir) {
    const pathFile = join(dir, 'path.txt');
    const ok = existsSync(pathFile) && existsSync(join(dir, 'dist', readFileSync(pathFile, 'utf8').trim()));
    if (!ok) {
      console.log('Electron binary missing; downloading…');
      const r = spawnSync(process.execPath, [join(dir, 'install.js')], { cwd: dir, stdio: 'inherit' });
      if (r.status !== 0) {
        console.error('Electron download failed. Run `pnpm rebuild electron` and check your network or proxy.');
        process.exitCode = 1;
      }
    }
  }
}
