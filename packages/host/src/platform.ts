import type { CommandSpec } from '@devpanel/shared';
import type { ShellKind, ShellSpec } from '@devpanel/protocol';

/** Structurally identical to `ShellDialect` in @devpanel/platform (kept local so the Host core has no hard dependency on it). */
export interface HostShellDialect {
  readonly kind: ShellKind;
  quoteArg(arg: string): string;
  render(cmd: CommandSpec): string;
  /** Line terminator to "press Enter" in the PTY. */
  readonly enter: string;
}

/**
 * Everything platform-specific the Host core needs. Injected by `entry.ts` (built from
 * `createPlatformAdapter()`) or by tests (posix stub). The Host never reads `process.platform`.
 */
export interface HostPlatform {
  /** True when `pty.process` (foreground process name) is usable to derive busy/idle. */
  readonly supportsActivity: boolean;
  resolveDefaultShell(): ShellSpec;
  dialect(kind: ShellKind): HostShellDialect;
  /**
   * graceful: SIGHUP the tree (close). force: SIGKILL the tree.
   * `tracked` are descendants the Host snapshotted (via `listTree`) BEFORE the cascade began. Processes
   * that outlive their parent (e.g. a background job after ^C killed its shell) are re-parented to
   * init and can no longer be found by walking down from `pid`, so `force` must also kill `tracked`.
   */
  killTree(pid: number, mode: 'graceful' | 'force', tracked?: readonly number[]): Promise<void>;
  /** Best-effort snapshot of all descendants of `pid` (empty when unsupported). */
  listTree(pid: number): Promise<number[]>;
  isAlive(pid: number): boolean;
  sanitizeEnv(env: NodeJS.ProcessEnv): Record<string, string>;
  /** Restrict the data dir to the current user (posix: chmod 0700; Windows: ACL). */
  secureDir(dir: string): Promise<void>;
}

export class HostAlreadyRunningError extends Error {
  constructor(public readonly endpoint: string) {
    super(`A Terminal Host is already running on ${endpoint}`);
    this.name = 'HostAlreadyRunningError';
  }
}

/** Windows named pipes (`\\.\pipe\...`) have no socket file and no unlink/chmod semantics. */
export function isPipeEndpoint(endpoint: string): boolean {
  return endpoint.startsWith('\\\\.\\pipe\\') || endpoint.startsWith('//./pipe/');
}
