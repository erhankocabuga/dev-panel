import { basename, join } from 'node:path';
import * as nodePty from 'node-pty';
import type { IPty } from 'node-pty';
import type { HostSession } from '@devpanel/protocol';
import type { HostPlatform } from './platform.js';
import type { HostLogger } from './host-log.js';
import { RingBuffer } from './ring-buffer.js';
import { LogWriter, readTail } from './log-writer.js';
import { TextLog, type TextLogHeader } from './text-log.js';

export const LIVE_STATES = new Set<HostSession['state']>(['starting', 'running', 'stopping']);

export interface SessionDeps {
  dataDir: string;
  platform: HostPlatform;
  logger: HostLogger;
  now: () => Date;
  ringBytes: number;
  logBytes: number;
  persistOutput: boolean;
  /** Called after any state/activity change (persist + broadcast). */
  onChange(s: ManagedSession): void;
  /** Called for every chunk of PTY output. */
  onData(s: ManagedSession, data: Buffer): void;
}

export interface SpawnParams {
  record: HostSession;
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
  /** Rendered command line (with line terminator) to type once the shell is ready. */
  initialInput: string | null;
  /** Readable log (relative to dataDir), written when output is persisted. */
  textLog?: { file: string; header: TextLogHeader } | null;
}

const STOP_STEP1_MS = 3000;
const STOP_STEP2_MS = 2000;

/** One PTY + interactive shell (or a restored/ended record with no PTY). */
export class ManagedSession {
  readonly channels = new Set<unknown>();
  private pty: IPty | null = null;
  private ring: RingBuffer;
  private ringLoadedFromLog = false;
  private log: LogWriter | null = null;
  private text: TextLog | null = null;
  private paused = false;
  private exited = false;
  private exitPromise: Promise<void>;
  private resolveExit!: () => void;
  private stopPromise: Promise<void> | null = null;
  private skipWait: (() => void) | null = null;
  private forceRequested = false;
  private activityTimer: NodeJS.Timeout | null = null;
  private commandTimers: NodeJS.Timeout[] = [];
  private shellName = '';
  private disposed = false;

  private constructor(
    public record: HostSession,
    private readonly deps: SessionDeps,
  ) {
    this.ring = new RingBuffer(deps.ringBytes);
    this.exitPromise = new Promise<void>((r) => (this.resolveExit = r));
  }

  get id(): string {
    return this.record.id;
  }
  get live(): boolean {
    return LIVE_STATES.has(this.record.state);
  }
  get isPaused(): boolean {
    return this.paused;
  }
  get ringLength(): number {
    return this.ring.length;
  }

  /** A record loaded from sessions.json (no PTY). */
  static restore(record: HostSession, deps: SessionDeps): ManagedSession {
    return new ManagedSession(record, deps);
  }

  /** Spawns the shell. Throws if node-pty cannot start it. */
  static spawn(p: SpawnParams, deps: SessionDeps): ManagedSession {
    const s = new ManagedSession(p.record, deps);
    s.shellName = normalizeProcName(basename(p.file));
    const term = nodePty.spawn(p.file, p.args, {
      name: 'xterm-256color',
      cols: p.cols,
      rows: p.rows,
      cwd: p.cwd,
      env: p.env,
      encoding: null,
    });
    s.pty = term;
    s.record.pid = term.pid;
    if (deps.persistOutput && s.record.logFile) {
      try {
        s.log = new LogWriter(join(deps.dataDir, s.record.logFile), deps.logBytes);
      } catch (e) {
        deps.logger.warn(`cannot open log for ${s.id}: ${errMsg(e)}`);
        s.record.logFile = null;
      }
    }
    if (deps.persistOutput && p.textLog) {
      try {
        s.text = new TextLog(join(deps.dataDir, p.textLog.file), p.textLog.header);
      } catch (e) {
        deps.logger.warn(`cannot open text log for ${s.id}: ${errMsg(e)}`);
      }
    }
    term.onData((d: string | Buffer) => s.handleData(typeof d === 'string' ? Buffer.from(d, 'utf8') : d));
    term.onExit(({ exitCode, signal }) => s.handleExit(exitCode, signal));
    if (p.initialInput !== null) s.armInitialCommand(p.initialInput);
    if (deps.platform.supportsActivity) {
      s.record.activity = 'idle';
      s.activityTimer = setInterval(() => s.refreshActivity(), 1000);
      s.activityTimer.unref?.();
    }
    return s;
  }

  // ---- output ----

  private firstOutputSeen = false;
  private silenceTimer: NodeJS.Timeout | null = null;
  private commandSent = false;
  private commandLine: string | null = null;

  private armInitialCommand(line: string): void {
    this.commandLine = line;
    // 2 s upper bound from spawn.
    const max = setTimeout(() => this.sendInitialCommand(), 2000);
    this.commandTimers.push(max);
  }

  private sendInitialCommand(): void {
    if (this.commandSent || this.commandLine === null) return;
    this.commandSent = true;
    for (const t of this.commandTimers) clearTimeout(t);
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (!this.exited && this.pty) {
      try {
        this.pty.write(this.commandLine);
      } catch {
        /* pty closed */
      }
    }
  }

  private handleData(buf: Buffer): void {
    this.ring.append(buf);
    this.log?.write(buf);
    this.text?.write(buf);
    if (this.commandLine !== null && !this.commandSent) {
      this.firstOutputSeen = true;
      if (this.silenceTimer) clearTimeout(this.silenceTimer);
      this.silenceTimer = setTimeout(() => this.sendInitialCommand(), 150);
    }
    this.deps.onData(this, buf);
  }

  snapshot(): Buffer {
    if (!this.pty && !this.ringLoadedFromLog && this.ring.length === 0 && this.record.logFile) {
      this.ringLoadedFromLog = true;
      this.ring.append(readTail(join(this.deps.dataDir, this.record.logFile), this.deps.ringBytes));
    }
    return this.ring.snapshot();
  }

  // ---- input / sizing / flow ----

  write(data: Buffer | string): void {
    if (!this.pty || this.exited || this.record.state !== 'running') return;
    try {
      this.pty.write(data);
    } catch {
      /* closed */
    }
  }

  resize(cols: number, rows: number): void {
    if (!this.pty || this.exited) return;
    try {
      this.pty.resize(cols, rows);
    } catch {
      /* closed */
    }
  }

  /** Resize rows+1 then back, so full-screen apps repaint. */
  nudgeRedraw(cols: number, rows: number): void {
    if (!this.pty || this.exited || this.record.state !== 'running') return;
    this.resize(cols, rows + 1);
    const t = setTimeout(() => this.resize(cols, rows), 40);
    t.unref?.();
  }

  setPaused(paused: boolean): void {
    if (!this.pty || this.exited || paused === this.paused) return;
    try {
      if (paused) this.pty.pause();
      else this.pty.resume();
      this.paused = paused;
    } catch {
      /* closed */
    }
  }

  // ---- activity ----

  private refreshActivity(): void {
    if (!this.pty || this.exited || !this.deps.platform.supportsActivity) return;
    const next = this.foregroundIsShell() === null ? 'unknown' : this.foregroundIsShell() ? 'idle' : 'busy';
    if (next !== this.record.activity) {
      this.record.activity = next;
      this.deps.onChange(this);
    }
  }

  /** null = unknown. */
  private foregroundIsShell(): boolean | null {
    if (!this.pty) return null;
    try {
      const name = normalizeProcName(this.pty.process ?? '');
      if (!name) return null;
      return name === this.shellName;
    } catch {
      return null;
    }
  }

  // ---- exit / stop ----

  private handleExit(exitCode: number, signal?: number): void {
    if (this.exited) return;
    this.exited = true;
    this.record.exitCode = signal ? 128 + signal : exitCode;
    this.resolveExit();
    if (this.activityTimer) clearInterval(this.activityTimer);
    for (const t of this.commandTimers) clearTimeout(t);
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (!this.stopPromise) void this.finalize();
  }

  private async finalize(): Promise<void> {
    if (this.disposed) return;
    await this.log?.flush();
    if (this.disposed) return;
    const endedAt = this.deps.now();
    this.record.state = 'exited';
    this.record.activity = 'unknown';
    this.record.endedAt = endedAt.toISOString();
    this.record.pid = null;
    this.text?.close({ at: endedAt, exitCode: this.record.exitCode });
    this.deps.onChange(this);
  }

  private waitExit(ms: number, extraPoll?: () => boolean): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let poll: NodeJS.Timeout | null = null;
      const done = (v: boolean): void => {
        clearTimeout(timer);
        if (poll) clearInterval(poll);
        this.skipWait = null;
        resolve(v);
      };
      const timer = setTimeout(() => done(this.exited), ms);
      this.skipWait = () => done(this.exited);
      void this.exitPromise.then(() => done(true));
      if (extraPoll) poll = setInterval(() => extraPoll() && done(this.exited), 100);
    });
  }

  stop(mode: 'graceful' | 'force'): Promise<void> {
    if (!this.live) return Promise.resolve();
    if (mode === 'force') {
      this.forceRequested = true;
      this.skipWait?.();
    }
    if (!this.stopPromise) this.stopPromise = this.runStop();
    return this.stopPromise;
  }

  /** Stop cascade: Ctrl+C, then hang-up, then kill. */
  private async runStop(): Promise<void> {
    const pid = this.pty?.pid ?? null;
    this.record.state = 'stopping';
    this.deps.onChange(this);
    this.setPaused(false);
    try {
      if (pid !== null && !this.exited) {
        // Step 1: Ctrl+C, then wait for exit. If the shell is back at its prompt (nothing in the
        // foreground) the ^C has done its job and the shell itself has to go: continue at once.
        await this.snapshotTree(pid);
        if (!this.forceRequested) {
          try {
            this.pty?.write('\x03');
          } catch {
            /* closed */
          }
          const started = Date.now();
          const snapTimer = setInterval(() => void this.snapshotTree(pid), 500);
          try {
            await this.waitExit(STOP_STEP1_MS, () => !this.forceRequested && Date.now() - started > 300 && this.foregroundIsShell() === true);
          } finally {
            clearInterval(snapTimer);
          }
        }
        // Step 2: SIGHUP / close the PTY.
        if (!this.exited) {
          await this.snapshotTree(pid);
          await this.safeKill(pid, 'graceful');
          await this.waitExit(STOP_STEP2_MS);
        }
      }
      // Step 3: whatever is left of the tree (also reaps orphans of a shell that already exited).
      if (pid !== null) {
        await this.safeKill(pid, 'force');
        if (!this.exited) {
          try {
            this.pty?.kill('SIGKILL');
          } catch {
            /* ignore */
          }
          await this.waitExit(2000);
        }
      }
    } finally {
      if (!this.exited) {
        this.exited = true;
        this.record.error = this.record.error ?? 'process did not terminate';
        this.resolveExit();
      }
      if (this.activityTimer) clearInterval(this.activityTimer);
      await this.finalize();
    }
  }

  private tracked = new Set<number>();

  /** Remember the current descendants: they may be orphaned (and invisible to a tree walk) later. */
  private async snapshotTree(pid: number): Promise<void> {
    try {
      for (const p of await this.deps.platform.listTree(pid)) this.tracked.add(p);
    } catch {
      /* best effort */
    }
  }

  private async safeKill(pid: number, mode: 'graceful' | 'force'): Promise<void> {
    try {
      await this.deps.platform.killTree(pid, mode, [...this.tracked]);
    } catch (e) {
      this.deps.logger.warn(`killTree(${mode}) failed for session ${this.id}: ${errMsg(e)}`);
    }
  }

  /** Host is going away: terminate the tree and mark the record interrupted. */
  async abandon(): Promise<void> {
    if (!this.live) return;
    const pid = this.pty?.pid ?? null;
    if (this.activityTimer) clearInterval(this.activityTimer);
    for (const t of this.commandTimers) clearTimeout(t);
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (pid !== null) {
      await this.snapshotTree(pid);
      await this.safeKill(pid, 'force');
    }
    await this.log?.close();
    this.text?.close({ at: this.deps.now(), exitCode: null, interrupted: true });
    this.disposed = true;
    this.record.state = 'interrupted';
    this.record.activity = 'unknown';
    this.record.endedAt = this.deps.now().toISOString();
    this.record.pid = null;
  }

  /** Test-only: die like a crashed host (no bookkeeping). Closing the PTY master hangs the shell up. */
  crash(): void {
    this.disposed = true;
    if (this.activityTimer) clearInterval(this.activityTimer);
    for (const t of this.commandTimers) clearTimeout(t);
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    try {
      this.pty?.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.log?.close();
    this.text?.close(null);
  }
}

function normalizeProcName(name: string): string {
  return name.replace(/^-/, '').replace(/\.exe$/i, '').toLowerCase();
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
