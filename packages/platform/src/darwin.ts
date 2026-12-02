import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { BRAND, type IdeLocation } from '@devpanel/shared';
import { dialectFor } from './dialects.js';
import { newestFirst, type EditorDef, type MacHints } from './editors.js';
import { isAlive, sanitizeEnv, stringEnv, type Deps } from './common.js';
import type { PlatformAdapter } from './types.js';

const p = path.posix;

/** Unix socket paths are limited (~104 bytes on macOS); stay below with a margin. */
const MAX_SOCKET_PATH_BYTES = 100;
const FALLBACK_PATH_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

/** Parses `env -0` output. Drops shell noise (motd, escape garbage, warnings). */
export function parseEnvNul(out: string): Record<string, string> {
  const env: Record<string, string> = {};
  const parts = out.split('\0');
  parts.forEach((entry, i) => {
    let e = entry;
    // Noise printed before the first variable ends up glued to the first entry.
    if (i === 0 && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(e)) {
      const nl = e.lastIndexOf('\n');
      if (nl >= 0) e = e.slice(nl + 1);
    }
    const eq = e.indexOf('=');
    if (eq <= 0) return;
    const key = e.slice(0, eq);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return;
    env[key] = e.slice(eq + 1);
  });
  return env;
}

export function fallbackLoginEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out = stringEnv(env);
  const parts = (out.PATH ?? '').split(':').filter((d) => d !== '');
  for (const d of FALLBACK_PATH_DIRS) if (!parts.includes(d)) parts.push(d);
  out.PATH = parts.join(':');
  return out;
}

/** Parses `ps -A -o pid=,ppid=` into pid -> children. */
export function parsePsTable(out: string): Map<number, number[]> {
  const children = new Map<number, number[]>();
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (!m) continue;
    const pid = Number(m[1]);
    const ppid = Number(m[2]);
    const list = children.get(ppid);
    if (list) list.push(pid);
    else children.set(ppid, [pid]);
  }
  return children;
}

export function collectDescendants(table: Map<number, number[]>, root: number): number[] {
  const result: number[] = [];
  const seen = new Set<number>([root]);
  const queue = [root];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const c of table.get(cur) ?? []) {
      if (seen.has(c)) continue;
      seen.add(c);
      result.push(c);
      queue.push(c);
    }
  }
  return result;
}

export function createDarwinAdapter(deps: Deps): PlatformAdapter {
  const { env, homedir, fs, exec } = deps;
  const userData = () => p.join(homedir, 'Library', 'Application Support', BRAND.dataDirName);
  const hostData = () => p.join(userData(), 'host');
  const temp = () => p.join(deps.tmpdir, BRAND.ipcPrefix);

  const endpoint = (): string => {
    const primary = p.join(hostData(), 'host.sock');
    if (Buffer.byteLength(primary) <= MAX_SOCKET_PATH_BYTES) return primary;
    // Socket name is unique per host data dir, so two data dirs never share an endpoint.
    const tag = createHash('sha256').update(hostData()).digest('hex').slice(0, 12);
    return p.join(deps.tmpdir, `${BRAND.ipcPrefix}-${deps.uid}`, `host-${tag}.sock`);
  };

  const trySignal = (pid: number, sig: NodeJS.Signals): boolean => {
    try {
      deps.kill(pid, sig);
      return true;
    } catch {
      return false;
    }
  };

  const descendantsOf = async (pid: number): Promise<number[]> => {
    try {
      const { stdout } = await exec('ps', ['-A', '-o', 'pid=,ppid=']);
      return collectDescendants(parsePsTable(stdout), pid);
    } catch {
      return [];
    }
  };

  const killAll = (pid: number, desc: number[], sig: NodeJS.Signals) => {
    // Group first (covers the shell and its job-control children), then individual stragglers.
    if (!trySignal(-pid, sig)) trySignal(pid, sig);
    for (const d of desc) trySignal(d, sig);
  };

  const macKnown = (hint: MacHints): string[] => {
    const roots = ['/Applications', p.join(homedir, 'Applications')];
    const out: string[] = [];
    // CLI preferred; a bare .app (CLI stripped) still works through `open -a`.
    if (hint.cli) for (const app of hint.apps) for (const r of roots) out.push(p.join(r, app, hint.cli));
    for (const app of hint.apps) for (const r of roots) out.push(p.join(r, app));
    // JetBrains Toolbox (best effort): apps/<dir>/<channel>/<version>/<App>.app
    if (hint.toolbox) {
      const base = p.join(homedir, 'Library', 'Application Support', 'JetBrains', 'Toolbox', 'apps');
      for (const dir of hint.toolbox) {
        const appDir = p.join(base, dir);
        for (const ch of fs.readdir(appDir).sort()) {
          for (const ver of newestFirst(fs.readdir(p.join(appDir, ch)))) {
            for (const app of hint.apps) out.push(p.join(appDir, ch, ver, app));
          }
        }
      }
    }
    return out;
  };

  const locateEditor = async (def: EditorDef, manual: string | null): Promise<IdeLocation | null> => {
    if (manual && fs.exists(manual)) return { path: manual, source: 'settings' };
    const hint = def.mac;
    if (!hint) return null;
    const known = macKnown(hint).find((c) => fs.exists(c));
    if (known) return { path: known, source: 'known' };
    for (const name of hint.pathNames) {
      const w = deps.which(name);
      if (w) return { path: w, source: 'path' };
    }
    return null;
  };

  return {
    id: 'darwin',
    paths: {
      userData,
      hostData,
      temp,
    },
    ipc: {
      endpoint,
      async secureEndpoint() {
        const dirs = new Set([hostData(), p.dirname(endpoint())]);
        for (const d of dirs) {
          fs.mkdir(d, 0o700);
          fs.chmod(d, 0o700);
        }
      },
    },
    shell: {
      resolveDefault(settings) {
        const file = settings.shell.darwin || env.SHELL || '/bin/zsh';
        return { file, args: ['-l', '-i'], kind: 'posix' };
      },
      dialect: (shell) => dialectFor(shell.kind),
    },
    process: {
      isAlive: (pid) => isAlive(deps, pid),
      async killTree(pid, mode) {
        if (!Number.isInteger(pid) || pid <= 1) return;
        // Snapshot before signalling: orphans are re-parented to launchd afterwards.
        let desc = await descendantsOf(pid);
        if (mode === 'graceful') {
          if (!trySignal(-pid, 'SIGHUP')) trySignal(pid, 'SIGHUP');
          for (let i = 0; i < 40; i++) {
            if (![pid, ...desc].some((x) => isAlive(deps, x))) return;
            await deps.sleep(50);
          }
          desc = [...new Set([...desc, ...(await descendantsOf(pid))])];
        }
        killAll(pid, desc.filter((d) => isAlive(deps, d)), 'SIGKILL');
      },
      sanitizeEnv,
    },
    editors: {
      locate: locateEditor,
      launch(def, loc, target) {
        if (loc.path.endsWith('.app')) {
          // JetBrains IDEs need a fresh instance to take the path as an argument.
          if (def.family === 'jetbrains') return { file: 'open', args: ['-na', loc.path, '--args', target], shell: false };
          return { file: 'open', args: ['-a', loc.path, target], shell: false };
        }
        return { file: loc.path, args: [target], shell: false };
      },
      launchCustom(path, target) {
        if (/\.app\/?$/i.test(path)) return { file: 'open', args: ['-a', path, target], shell: false };
        return { file: path, args: [target], shell: false };
      },
    },
    commands: { which: (name) => deps.which(name) },
    env: {
      async resolveLoginEnv() {
        const shell = env.SHELL || '/bin/zsh';
        try {
          // The only invisible command the launcher runs: the user's own shell printing its env.
          const { stdout } = await exec(shell, ['-l', '-i', '-c', 'env -0'], { timeoutMs: 3000 });
          const parsed = parseEnvNul(stdout);
          if (parsed.PATH) return parsed;
        } catch {
          /* fall through */
        }
        return fallbackLoginEnv(env);
      },
    },
    fs: {
      normalizeForId: (x) => p.resolve(x),
      async revealInFileManager(x) {
        await exec('open', ['-R', x]);
      },
      isUnsupportedPath: () => false,
    },
  };
}
