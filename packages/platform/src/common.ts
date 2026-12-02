import { execFile } from 'node:child_process';
import * as nodeFs from 'node:fs';
import * as os from 'node:os';
import type { Platform } from '@devpanel/shared';

export interface ExecResult {
  stdout: string;
  stderr: string;
}

/** execFile-style (no shell). Rejects on non-zero exit, spawn failure or timeout. */
export type ExecFn = (
  file: string,
  args: string[],
  opts?: { timeoutMs?: number; env?: NodeJS.ProcessEnv },
) => Promise<ExecResult>;

/** Minimal synchronous fs surface the adapter needs (injectable for tests). */
export interface FsImpl {
  exists(path: string): boolean;
  readdir(path: string): string[];
  mkdir(path: string, mode: number): void;
  chmod(path: string, mode: number): void;
}

/** Resolves an executable name against PATH (+ PATHEXT on Windows). null if not found. */
export type WhichFn = (name: string) => string | null;

export interface PlatformOptions {
  platform?: Platform;
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  exec?: ExecFn;
  fsImpl?: FsImpl;
  which?: WhichFn;
  tmpdir?: string;
  uid?: number;
  /** process.kill replacement (tests). */
  kill?: (pid: number, signal: NodeJS.Signals | number) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface Deps {
  env: NodeJS.ProcessEnv;
  homedir: string;
  exec: ExecFn;
  fs: FsImpl;
  which: WhichFn;
  tmpdir: string;
  uid: number;
  kill: (pid: number, signal: NodeJS.Signals | number) => void;
  sleep: (ms: number) => Promise<void>;
}

export const defaultExec: ExecFn = (file, args, opts) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        timeout: opts?.timeoutMs,
        env: opts?.env,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8',
        killSignal: 'SIGKILL',
      },
      (err, stdout, stderr) => {
        if (err) reject(err);
        else resolve({ stdout, stderr });
      },
    );
    child.stdin?.end();
  });

export const defaultFs: FsImpl = {
  exists: (p) => nodeFs.existsSync(p),
  readdir: (p) => {
    try {
      return nodeFs.readdirSync(p);
    } catch {
      return [];
    }
  },
  mkdir: (p, mode) => {
    nodeFs.mkdirSync(p, { recursive: true, mode });
  },
  chmod: (p, mode) => nodeFs.chmodSync(p, mode),
};

/** Case-insensitive env lookup (Windows env names are case-insensitive). */
export function getEnv(env: NodeJS.ProcessEnv, name: string, ci: boolean): string | undefined {
  if (!ci) return env[name];
  const upper = name.toUpperCase();
  for (const [k, v] of Object.entries(env)) if (k.toUpperCase() === upper) return v;
  return undefined;
}

export function makeWhich(
  env: NodeJS.ProcessEnv,
  fs: FsImpl,
  platform: Platform,
): WhichFn {
  const win = platform === 'win32';
  const sep = win ? ';' : ':';
  const join = (d: string, n: string) => (win ? `${d.replace(/[\\/]+$/, '')}\\${n}` : `${d.replace(/\/+$/, '')}/${n}`);
  return (name) => {
    const PATH = getEnv(env, 'PATH', win) ?? '';
    const dirs = PATH.split(sep).filter((d) => d !== '');
    const exts = win
      ? (getEnv(env, 'PATHEXT', true) ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((e) => e !== '')
      : [''];
    const hasExt = win && exts.some((e) => name.toUpperCase().endsWith(e.toUpperCase()));
    for (const dir of dirs) {
      const candidates = win ? (hasExt ? [name] : []).concat(exts.map((e) => name + e)) : [name];
      for (const c of candidates) {
        const full = join(dir, c);
        if (fs.exists(full)) return full;
      }
    }
    return null;
  };
}

export function makeDeps(opts: PlatformOptions, platform: Platform): Deps {
  const env = opts.env ?? process.env;
  const fs = opts.fsImpl ?? defaultFs;
  return {
    env,
    homedir: opts.homedir ?? os.homedir(),
    exec: opts.exec ?? defaultExec,
    fs,
    which: opts.which ?? makeWhich(env, fs, platform),
    tmpdir: opts.tmpdir ?? os.tmpdir(),
    uid: opts.uid ?? (typeof process.getuid === 'function' ? process.getuid() : 0),
    kill: opts.kill ?? ((pid, sig) => process.kill(pid, sig)),
    sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
  };
}

/**
 * Variables removed before env reaches a user shell:
 * ELECTRON_* (incl. ELECTRON_RUN_AS_NODE), NODE_OPTIONS, NODE_CHANNEL_FD,
 * NODE_CHANNEL_SERIALIZATION_MODE, CHROME_* (Chromium crash/log plumbing), and the
 * identity of the terminal DevPanel was started from (TERM_PROGRAM*, TERM_SESSION_ID,
 * ITERM_*, LC_TERMINAL*, VSCODE_*): with them zsh runs Apple Terminal's session restore
 * ("Restored session: …") and saves over that Terminal window's history.
 * NODE_ENV, npm_*, PATH etc. are kept. Non-string values are dropped. Matching is
 * case-insensitive (Windows).
 */
const TERMINAL_IDENTITY = new Set(['TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'TERM_SESSION_ID', 'SHELL_SESSION_ID', 'WT_SESSION', 'WT_PROFILE_ID']);

export function sanitizeEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== 'string') continue;
    const u = k.toUpperCase();
    if (u.startsWith('ELECTRON_') || u.startsWith('CHROME_')) continue;
    if (u === 'NODE_OPTIONS' || u === 'NODE_CHANNEL_FD' || u === 'NODE_CHANNEL_SERIALIZATION_MODE') continue;
    if (TERMINAL_IDENTITY.has(u) || u.startsWith('ITERM_') || u.startsWith('LC_TERMINAL') || u.startsWith('VSCODE_')) continue;
    out[k] = v;
  }
  return out;
}

export function stringEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string') out[k] = v;
  return out;
}

export function isAlive(deps: Deps, pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    deps.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
