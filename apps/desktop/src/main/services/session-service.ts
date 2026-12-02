import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HostError, readLog, readSessionsFileOffline, type HostClient } from '@devpanel/host-client';
import { HostInfo, type HostSession, type LaunchSpec } from '@devpanel/protocol';
import type { FolderInput, ResolveOutcome } from '@devpanel/profiles';
import { AppError, type ApproveRequest, type RunRequest, type RunResult, type SessionView, type Settings } from '@devpanel/shared';
import type { PlatformAdapter } from '@devpanel/platform';
import type { FolderService } from './folder-service.js';
import type { ProfileService } from './profile-service.js';

const LIVE = new Set(['starting', 'running', 'stopping']);
const APPROVAL_TTL_MS = 10 * 60 * 1000;

interface PendingApproval {
  folderId: string;
  profileId: string;
  input: FolderInput;
  outcome: Extract<ResolveOutcome, { kind: 'needsApproval' }>;
  forceNew: boolean;
  expires: number;
}

export interface SessionServiceDeps {
  client: HostClient;
  hostDataDir: string;
  platform: PlatformAdapter;
  settings: () => Settings;
  folders: FolderService;
  profiles: ProfileService;
  log: (msg: string) => void;
  /**
   * Version + build of the Host bundle this app ships. The Host outlives the app, so after an
   * update (or a rebuild in development) an older Host may still be running: it is replaced
   * as soon as it has no live sessions. Omit to never replace.
   */
  hostBuild?: string;
}

/** Run/stop orchestration. Host knows nothing about folders or profiles. */
export class SessionService extends EventEmitter {
  private sessions = new Map<string, HostSession>();
  private approvals = new Map<string, PendingApproval>();
  private connection: 'connected' | 'reconnecting' = 'connected';
  private online = false;
  private replacing: Promise<void> | null = null;

  constructor(private readonly deps: SessionServiceDeps) {
    super();
    const c = deps.client;
    c.on('sessionState', (s) => this.upsert(s));
    c.on('sessionRemoved', (id) => {
      this.sessions.delete(id);
      this.changed();
    });
    c.on('disconnected', () => {
      this.connection = 'reconnecting';
      this.changed();
    });
    c.on('reconnected', () => void this.refreshFromHost().catch((e) => deps.log(`refresh failed: ${String(e)}`)));
  }

  /** Flow 4: connect only if a Host is alive; otherwise show the offline journal (interrupted sessions). */
  async init(): Promise<void> {
    if (this.hostAlive()) {
      try {
        await this.deps.client.connect();
        this.online = true;
        await this.refreshFromHost();
        this.replaceStaleHost();
        return;
      } catch (e) {
        this.deps.log(`host connect failed: ${String(e)}`);
      }
    }
    this.online = false;
    for (const s of readSessionsFileOffline(this.deps.hostDataDir)) this.sessions.set(s.id, s);
    this.changed();
  }

  private hostAlive(): boolean {
    const file = join(this.deps.hostDataDir, 'host.json');
    if (!existsSync(file)) return false;
    try {
      const info = HostInfo.parse(JSON.parse(readFileSync(file, 'utf8')));
      return this.deps.platform.process.isAlive(info.pid);
    } catch {
      return false;
    }
  }

  private async ensureOnline(): Promise<void> {
    try {
      await this.deps.client.ensureConnected();
    } catch (e) {
      this.deps.log(`host unavailable: ${String(e)}`);
      throw new AppError('HOST_UNAVAILABLE', `The terminal host could not be started. See ${join(this.deps.hostDataDir, 'host.log')}`);
    }
    if (this.replacing) await this.replacing;
    if (!this.online) {
      this.online = true;
      await this.refreshFromHost();
    }
  }

  private async refreshFromHost(): Promise<void> {
    const list = await this.deps.client.listSessions();
    this.sessions = new Map(list.map((s) => [s.id, s]));
    this.connection = 'connected';
    this.changed();
  }

  private upsert(s: HostSession): void {
    this.sessions.set(s.id, s);
    this.changed();
    if (!LIVE.has(s.state)) this.replaceStaleHost();
  }

  /** True when the connected Host was started from a different build than this app ships. */
  private hostIsStale(): boolean {
    const want = this.deps.hostBuild;
    const have = this.deps.client.hostInfo?.appVersion;
    return want !== undefined && have !== undefined && have !== want;
  }

  /**
   * Swaps an outdated Host for the current one once nothing runs in it: shut it down, wait
   * for the process to go, connect again (which spawns the new Host; it reloads the journal).
   * Live sessions are never stopped for this.
   */
  private replaceStaleHost(): void {
    if (this.replacing || !this.online || !this.hostIsStale() || this.liveCount() > 0) return;
    const old = this.deps.client.hostInfo?.appVersion;
    this.replacing = (async () => {
      const pid = this.hostPid();
      this.deps.log(`host build ${old} differs from ${this.deps.hostBuild}; replacing it`);
      await this.deps.client.shutdown(false);
      await this.deps.client.close();
      for (let i = 0; i < 50 && pid !== null && this.deps.platform.process.isAlive(pid); i++) await new Promise((r) => setTimeout(r, 100));
      await this.deps.client.connect();
      await this.refreshFromHost();
    })()
      .catch((e) => {
        this.deps.log(`host replacement failed: ${String(e)}`);
        // Make sure we are connected to whichever Host is there now.
        return this.deps.client.ensureConnected().then(() => this.refreshFromHost());
      })
      .catch(() => undefined)
      .finally(() => {
        this.replacing = null;
      });
  }

  private hostPid(): number | null {
    try {
      return HostInfo.parse(JSON.parse(readFileSync(join(this.deps.hostDataDir, 'host.json'), 'utf8'))).pid;
    } catch {
      return null;
    }
  }

  private changed(): void {
    this.emit('changed', this.list());
    void this.deps.folders.emitChanged().catch(() => {});
  }

  isOnline(): boolean {
    return this.online;
  }

  get(id: string): HostSession {
    const s = this.sessions.get(id);
    if (!s) throw new AppError('SESSION_NOT_FOUND', 'Session not found');
    return s;
  }

  liveCount(): number {
    return [...this.sessions.values()].filter((s) => LIVE.has(s.state)).length;
  }

  liveSessionIds(folderId: string): string[] {
    return [...this.sessions.values()].filter((s) => s.labels['folderId'] === folderId && LIVE.has(s.state)).map((s) => s.id);
  }

  list(): SessionView[] {
    return [...this.sessions.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((s) => this.view(s));
  }

  view(s: HostSession): SessionView {
    return {
      id: s.id,
      title: s.title,
      folderId: s.labels['folderId'] ?? null,
      profileId: s.labels['profileId'] ?? null,
      state: s.state,
      activity: s.activity,
      exitCode: s.exitCode,
      createdAt: s.createdAt,
      endedAt: s.endedAt,
      error: s.error,
      connection: LIVE.has(s.state) ? this.connection : 'connected',
    };
  }

  // ---- Run flow ----

  async run(req: RunRequest): Promise<RunResult> {
    const { folderId } = req;
    this.deps.folders.record(folderId);
    if (req.profileId && req.makeDefault) await this.deps.profiles.setDefault(folderId, req.profileId);
    const { outcome, input } = await this.deps.profiles.resolve(folderId, req.profileId);
    switch (outcome.kind) {
      case 'needsChoice':
        return { kind: 'needsChoice', candidates: outcome.candidates };
      case 'needsProfile':
        return { kind: 'needsProfile' };
      case 'invalid':
        throw new AppError('PROFILE_INVALID', outcome.reason);
      case 'needsApproval': {
        if (!req.forceNew) {
          const live = this.findLive(folderId, outcome.profile.id);
          if (live) return this.focus(live);
        }
        this.pruneApprovals();
        const token = randomBytes(16).toString('hex');
        this.approvals.set(token, { folderId, profileId: outcome.profile.id, input, outcome, forceNew: !!req.forceNew, expires: Date.now() + APPROVAL_TTL_MS });
        return { kind: 'needsApproval', approvalToken: token, preview: outcome.preview };
      }
      case 'launch': {
        if (!req.forceNew) {
          const live = this.findLive(folderId, outcome.profile.id);
          if (live) return this.focus(live);
        }
        const spec = await this.deps.profiles.launchSpec(input, outcome.profile.id, outcome.cwd);
        return { kind: 'started', session: await this.create(spec) };
      }
    }
  }

  async approve(req: ApproveRequest): Promise<RunResult> {
    this.pruneApprovals();
    const pending = this.approvals.get(req.approvalToken);
    if (!pending) throw new AppError('APPROVAL_REQUIRED', 'This approval has expired. Run the profile again.');
    this.approvals.delete(req.approvalToken);
    const { input, outcome, profileId } = pending;
    if (req.remember) {
      await this.deps.profiles.recordTrust(input, profileId, outcome.fingerprint, outcome.preview.commandLine, outcome.preview.provenance?.detail ?? null);
      await this.deps.folders.emitChanged();
    }
    const spec = await this.deps.profiles.launchSpec(input, profileId, outcome.cwd);
    return { kind: 'started', session: await this.create(spec) };
  }

  async openShell(folderId: string): Promise<SessionView> {
    const r = this.deps.folders.record(folderId);
    return this.create({ cwd: r.path, env: {}, title: `${r.name} · shell`, labels: { folderId } });
  }

  /** A tab running an AI CLI in the folder; the user picked a fixed, installed program, so no approval. */
  async openCli(folderId: string, tool: { id: string; name: string; path: string }): Promise<SessionView> {
    const r = this.deps.folders.record(folderId);
    return this.create({ cwd: r.path, env: {}, title: `${r.name} · ${tool.name}`, labels: { folderId, cli: tool.id }, command: { type: 'argv', file: tool.path, args: [] } });
  }

  async rerun(sessionId: string): Promise<RunResult> {
    const s = this.get(sessionId);
    const folderId = s.labels['folderId'];
    const profileId = s.labels['profileId'];
    if (!folderId) throw new AppError('FOLDER_NOT_FOUND', 'This session is not linked to a folder');
    if (!profileId) return { kind: 'started', session: await this.openShell(folderId) };
    return this.run({ folderId, profileId, forceNew: true });
  }

  private findLive(folderId: string, profileId: string): HostSession | undefined {
    return [...this.sessions.values()].find((s) => LIVE.has(s.state) && s.labels['folderId'] === folderId && s.labels['profileId'] === profileId);
  }

  private focus(s: HostSession): RunResult {
    this.emit('focus', s.id);
    return { kind: 'focused', session: this.view(s) };
  }

  private pruneApprovals(): void {
    const now = Date.now();
    for (const [k, v] of this.approvals) if (v.expires < now) this.approvals.delete(k);
  }

  private async create(spec: LaunchSpec): Promise<SessionView> {
    await this.ensureOnline();
    const full: LaunchSpec = { ...spec, shell: spec.shell ?? this.deps.platform.shell.resolveDefault(this.deps.settings()) };
    this.deps.log(`create session "${full.title}" cwd=${full.cwd}${full.command ? ` command=${full.command.type === 'shell' ? full.command.line : [full.command.file, ...full.command.args].join(' ')}` : ''}`);
    try {
      const s = await this.deps.client.createSession(full);
      this.upsert(s);
      return this.view(s);
    } catch (e) {
      if (e instanceof HostError) {
        if (e.code === 'CWD_MISSING') {
          void this.deps.folders.rescan().catch(() => {});
          throw new AppError('CWD_MISSING', 'The working directory no longer exists. The folder list was refreshed.');
        }
        if (e.code === 'SHELL_NOT_FOUND') throw new AppError('SHELL_NOT_FOUND', `Shell not found: ${full.shell?.file}. Check Settings → Shell.`);
      }
      throw e;
    }
  }

  // ---- Lifecycle ----

  async stop(sessionId: string): Promise<void> {
    const s = this.get(sessionId);
    if (!LIVE.has(s.state)) return;
    await this.ensureOnline();
    await this.deps.client.stop(sessionId, 'graceful');
  }

  /** Removing a live tab stops it first (force) and waits for the exit. */
  async remove(sessionId: string): Promise<void> {
    const s = this.get(sessionId);
    await this.ensureOnline();
    if (LIVE.has(this.sessions.get(sessionId)?.state ?? s.state)) {
      await this.deps.client.stop(sessionId, 'force').catch(() => {});
      await this.waitEnded(sessionId, 8000);
    }
    await this.deps.client.remove(sessionId);
    this.sessions.delete(sessionId);
    this.changed();
  }

  private waitEnded(sessionId: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.deps.client.off('sessionState', onState);
        resolve();
      };
      const onState = (x: HostSession) => {
        if (x.id === sessionId && !LIVE.has(x.state)) done();
      };
      const timer = setTimeout(done, timeoutMs);
      this.deps.client.on('sessionState', onState);
      const cur = this.sessions.get(sessionId);
      if (!cur || !LIVE.has(cur.state)) done();
    });
  }

  readLog(sessionId: string): Uint8Array {
    return new Uint8Array(readLog(this.deps.hostDataDir, this.get(sessionId)));
  }

  async stopAllAndShutdown(): Promise<void> {
    if (!this.online) return;
    await this.deps.client.shutdown(true).catch((e) => this.deps.log(`shutdown failed: ${String(e)}`));
  }
}
