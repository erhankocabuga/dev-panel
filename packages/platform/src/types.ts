import type { CommandSpec, IdeLocation, Platform, Settings } from '@devpanel/shared';
import type { ShellKind, ShellSpec } from '@devpanel/protocol';
import type { EditorDef } from './editors.js';

/** Converts a CommandSpec into a single line the given shell will parse back into the same argv. */
export interface ShellDialect {
  readonly kind: ShellKind;
  quoteArg(arg: string): string;
  /** `argv` specs are quoted; `shell` specs are returned verbatim. */
  render(cmd: CommandSpec): string;
  /** Line terminator to "press Enter" in the PTY. */
  readonly enter: string;
}

/** All platform differences live behind this interface. */
export interface PlatformAdapter {
  readonly id: Platform;
  paths: {
    userData(): string;
    hostData(): string;
    temp(): string;
  };
  ipc: {
    /** Unix socket path or named pipe name for the Host. */
    endpoint(): string;
    /** Creates the host data dir with user-only permissions. */
    secureEndpoint(): Promise<void>;
  };
  shell: {
    resolveDefault(settings: Pick<Settings, 'shell'>): ShellSpec;
    dialect(shell: Pick<ShellSpec, 'kind'>): ShellDialect;
  };
  process: {
    isAlive(pid: number): boolean;
    /** graceful: SIGHUP/close then SIGKILL; force: kill tree immediately. */
    killTree(pid: number, mode: 'graceful' | 'force'): Promise<void>;
    /** Env vars stripped before handing env to a user shell (ELECTRON_*, NODE_OPTIONS, ...). */
    sanitizeEnv(env: NodeJS.ProcessEnv): Record<string, string>;
  };
  editors: {
    /** manual path > known install locations > PATH. null when the editor is not installed (or unknown here). */
    locate(def: EditorDef, manualPath: string | null): Promise<IdeLocation | null>;
    /** argv to open `target` (folder, .sln or .code-workspace) without a shell. */
    launch(def: EditorDef, loc: IdeLocation, target: string): { file: string; args: string[]; shell: boolean };
    /** Launch of a user-added editor at `path` (single folder only). */
    launchCustom(path: string, target: string): { file: string; args: string[]; shell: boolean };
  };
  commands: {
    /** Full path of a command on PATH (PATHEXT on Windows), or null. */
    which(name: string): string | null;
  };
  env: {
    /** macOS: read login shell env once (3 s timeout) to fix GUI PATH. Windows: process.env. */
    resolveLoginEnv(): Promise<Record<string, string>>;
  };
  fs: {
    normalizeForId(path: string): string;
    revealInFileManager(path: string): Promise<void>;
    /** Paths the scanner must skip on this platform (e.g. `\\wsl$\`). */
    isUnsupportedPath(path: string): boolean;
  };
}
