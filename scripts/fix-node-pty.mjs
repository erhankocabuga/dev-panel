// node-pty prebuilds ship `spawn-helper` without the executable bit when installed
// through pnpm, which makes every spawn fail with "posix_spawnp failed". Restore it.
import { chmodSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

if (process.platform !== 'win32') {
  const store = join(process.cwd(), 'node_modules', '.pnpm');
  if (existsSync(store)) {
    for (const dir of readdirSync(store).filter((d) => d.startsWith('node-pty@'))) {
      const root = join(store, dir, 'node_modules', 'node-pty');
      for (const sub of ['prebuilds', 'build/Release']) {
        const base = join(root, sub);
        if (!existsSync(base)) continue;
        const candidates = sub === 'prebuilds' ? readdirSync(base).map((p) => join(base, p, 'spawn-helper')) : [join(base, 'spawn-helper')];
        for (const file of candidates) if (existsSync(file)) chmodSync(file, 0o755);
      }
    }
  }
}
