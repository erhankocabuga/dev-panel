import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CommandSpec } from '@devpanel/shared';
import type { LaunchSpec, ShellSpec } from '@devpanel/protocol';
import { startHost, type HostHandle, type HostPlatform, type StartHostOptions } from '../src/index.js';
import { createHostClient, type HostClient } from '../../host-client/src/index.js';

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function waitFor<T>(cond: () => T | Promise<T>, timeoutMs = 10_000, what = 'condition', stepMs = 25): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await cond();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(stepMs);
  }
}

export function posixQuote(arg: string): string {
  return arg === '' ? "''" : /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** Descendants (any depth) of `root` from a ps snapshot. */
export function descendants(root: number): number[] {
  const out = execFileSync('ps', ['-Ao', 'pid=,ppid='], { encoding: 'utf8' });
  const kids = new Map<number, number[]>();
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (!m) continue;
    const list = kids.get(Number(m[2])) ?? [];
    list.push(Number(m[1]));
    kids.set(Number(m[2]), list);
  }
  const res: number[] = [];
  const stack = [root];
  while (stack.length) {
    for (const k of kids.get(stack.pop()!) ?? []) {
      res.push(k);
      stack.push(k);
    }
  }
  return res;
}

export interface StubPlatform extends HostPlatform {
  calls: { pid: number; mode: 'graceful' | 'force'; tracked: number[] }[];
}

const ZSH = '/bin/zsh';
export const testShell: ShellSpec = existsSync(ZSH)
  ? { file: ZSH, args: ['-f', '-i'], kind: 'posix' }
  : { file: '/bin/bash', args: ['--norc', '--noprofile', '-i'], kind: 'posix' };

/** Minimal posix HostPlatform for tests. killTree walks the process tree and remembers it (see HostPlatform docs). */
export function createStubPlatform(): StubPlatform {
  const known = new Map<number, Set<number>>();
  const calls: StubPlatform['calls'] = [];
  const kill = (pid: number, sig: NodeJS.Signals): void => {
    try {
      process.kill(pid, sig);
    } catch {
      /* gone */
    }
  };
  return {
    calls,
    supportsActivity: true,
    resolveDefaultShell: () => testShell,
    dialect: () => ({
      kind: 'posix',
      quoteArg: posixQuote,
      render: (cmd: CommandSpec) => (cmd.type === 'shell' ? cmd.line : [cmd.file, ...cmd.args].map(posixQuote).join(' ')),
      enter: '\r',
    }),
    listTree: async (pid) => descendants(pid),
    killTree: async (pid, mode, tracked = []) => {
      calls.push({ pid, mode, tracked: [...tracked] });
      const set = known.get(pid) ?? new Set<number>();
      for (const d of descendants(pid)) set.add(d);
      for (const t of tracked) set.add(t);
      known.set(pid, set);
      const sig: NodeJS.Signals = mode === 'graceful' ? 'SIGHUP' : 'SIGKILL';
      for (const p of set) kill(p, sig);
      kill(pid, sig);
      if (mode === 'force') kill(-pid, 'SIGKILL');
    },
    isAlive: (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
    sanitizeEnv: (env) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(env)) {
        if (v === undefined || k.startsWith('ELECTRON_') || k === 'NODE_OPTIONS' || k.startsWith('VITEST') || k === 'NODE_ENV') continue;
        out[k] = v;
      }
      return out;
    },
    secureDir: async (dir) => {
      chmodSync(dir, 0o700);
    },
  };
}

export interface TestEnv {
  root: string;
  dataDir: string;
  endpoint: string;
  platform: StubPlatform;
  hosts: HostHandle[];
  /** Number of in-process Hosts currently running (an in-process Host shares our pid). */
  liveHosts: number;
  clients: HostClient[];
  cleanups: (() => Promise<void> | void)[];
  cleanup(): Promise<void>;
}

export function makeEnv(): TestEnv {
  const root = mkdtempSync(join(tmpdir(), 'dl-'));
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  const env: TestEnv = {
    root,
    dataDir,
    endpoint: join(root, 'h.sock'),
    platform: createStubPlatform(),
    hosts: [],
    liveHosts: 0,
    clients: [],
    cleanups: [],
    async cleanup() {
      for (const c of env.clients) await c.close().catch(() => undefined);
      for (const h of env.hosts) await h.close().catch(() => undefined);
      for (const f of env.cleanups) await f();
      rmSync(root, { recursive: true, force: true });
    },
  };
  return env;
}

export async function startTestHost(env: TestEnv, extra: Partial<StartHostOptions> = {}): Promise<HostHandle> {
  const h = await startHost({
    dataDir: env.dataDir,
    endpoint: env.endpoint,
    platform: env.platform,
    appVersion: '0.0.0-test',
    idleExitMs: 10 * 60_000,
    ...extra,
  });
  env.hosts.push(h);
  env.liveHosts++;
  void h.closed.then(() => env.liveHosts--);
  return h;
}

export function newClient(env: TestEnv, spawnHost: () => void = () => undefined, name = 'test'): HostClient {
  const c = createHostClient({
    endpoint: env.endpoint,
    dataDir: env.dataDir,
    clientName: name,
    appVersion: '0.0.0-test',
    spawnHost,
    isAlive: (pid) => (pid === process.pid ? env.liveHosts > 0 : env.platform.isAlive(pid)),
    connectTimeoutMs: 5000,
  });
  env.clients.push(c);
  return c;
}

export function spec(env: TestEnv, over: Partial<LaunchSpec> = {}): LaunchSpec {
  return { cwd: env.root, env: {}, title: 't', labels: {}, shell: testShell, cols: 100, rows: 30, ...over };
}

/** Accumulates data events per channel. */
export function collector(client: HostClient, autoAck = false) {
  const chunks = new Map<number, Buffer[]>();
  const total = new Map<number, number>();
  let keep = true;
  client.on('data', (ch, b) => {
    if (keep) (chunks.get(ch) ?? chunks.set(ch, []).get(ch)!).push(b);
    total.set(ch, (total.get(ch) ?? 0) + b.length);
    if (autoAck) client.ack(ch, b.length);
  });
  const text = (ch: number): string => Buffer.concat(chunks.get(ch) ?? []).toString('utf8');
  return {
    text,
    /** Stop storing chunks (keeps counting bytes). */
    discard: () => {
      keep = false;
      chunks.clear();
    },
    total: (ch: number) => total.get(ch) ?? 0,
    waitText: (ch: number, needle: string | RegExp, ms = 10_000) =>
      waitFor(() => (typeof needle === 'string' ? text(ch).includes(needle) : needle.test(text(ch))), ms, `output ${String(needle)} on channel ${ch}; got ${JSON.stringify(text(ch).slice(-300))}`),
  };
}

export function pgrep(pattern: string): number[] {
  try {
    return execFileSync('pgrep', ['-f', pattern], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map(Number);
  } catch {
    return [];
  }
}

export function killPattern(pattern: string): void {
  for (const p of pgrep(pattern)) {
    try {
      process.kill(p, 'SIGKILL');
    } catch {
      /* gone */
    }
  }
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function uniqueNum(): number {
  return 20000 + Math.floor(Math.random() * 40000);
}
