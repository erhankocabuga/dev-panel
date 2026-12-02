import { randomBytes, randomUUID as cryptoRandomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { accessSync, constants as fsConstants, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import * as net from 'node:net';
import { join } from 'node:path';
import {
  ClientMessage,
  FrameDecoder,
  FrameError,
  PROTOCOL_VERSION,
  SessionsFile,
  encodeControl,
  encodeData,
  isCompatible,
  type HostErrorCode,
  type HostSession,
  type LaunchSpec,
} from '@devpanel/protocol';
import { HostAlreadyRunningError, isPipeEndpoint, type HostPlatform } from './platform.js';
import { createHostLogger } from './host-log.js';
import { ManagedSession, type SessionDeps } from './session.js';
import { projectName, textLogName, writeTextLogFrom } from './text-log.js';

export interface StartHostOptions {
  dataDir: string;
  endpoint: string;
  platform: HostPlatform;
  appVersion: string;
  idleExitMs?: number;
  persistOutput?: boolean;
  ringBytes?: number;
  logBytes?: number;
  logRetentionDays?: number;
  highWater?: number;
  lowWater?: number;
  now?: () => Date;
  randomUUID?: () => string;
  /** Write host.json after listening (default true). */
  writeHostJson?: boolean;
  /** Called after the Host closed itself (idle exit or host.shutdown). entry.ts exits the process here. */
  onExit?: (reason: 'idle' | 'shutdown') => void;
}

export interface HostInspection {
  sessions: { id: string; state: HostSession['state']; paused: boolean; ringBytes: number; channels: { channel: number; unacked: number }[] }[];
  clientConnected: boolean;
}

export interface HostHandle {
  readonly address: string;
  readonly instanceId: string;
  /** Orderly close: drops the client, terminates live sessions (marked `interrupted`), removes the socket. */
  close(): Promise<void>;
  /** Resolves once the Host has fully closed (via close(), idle exit, shutdown or crash()). */
  readonly closed: Promise<void>;
  /** TEST ONLY: die like a crashed process (no sessions.json update, PTYs hung up). */
  crash(): void;
  /** Diagnostics (tests, host.log tooling). Never contains terminal content. */
  inspect(): HostInspection;
}

class HostError extends Error {
  constructor(
    public readonly code: HostErrorCode,
    message: string,
  ) {
    super(message);
  }
}

interface Chan {
  id: number;
  conn: Conn;
  session: ManagedSession;
  unacked: number;
}

interface Conn {
  socket: net.Socket;
  decoder: FrameDecoder;
  authed: boolean;
  channels: Map<number, Chan>;
  authTimer: NodeJS.Timeout | null;
  closed: boolean;
}

const RESET = Buffer.from('\x1bc', 'latin1');

export async function startHost(opts: StartHostOptions): Promise<HostHandle> {
  const {
    dataDir,
    endpoint,
    platform,
    appVersion,
    idleExitMs = 60_000,
    persistOutput = true,
    ringBytes = 2 * 1024 * 1024,
    logBytes = 1024 * 1024,
    logRetentionDays = 7,
    highWater = 1024 * 1024,
    lowWater = 256 * 1024,
  } = opts;
  const now = opts.now ?? (() => new Date());
  const uuid = opts.randomUUID ?? cryptoRandomUUID;

  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  mkdirSync(join(dataDir, 'logs'), { recursive: true, mode: 0o700 });
  mkdirSync(join(dataDir, 'replay'), { recursive: true, mode: 0o700 });
  await platform.secureDir(dataDir);
  const logger = createHostLogger(dataDir, now);

  // ---- single instance: the endpoint is the lock ----
  await ensureEndpointFree(endpoint);

  const token = loadOrCreateToken(join(dataDir, 'token'));
  const tokenDigest = createHash('sha256').update(token).digest();
  const instanceId = uuid();

  const sessions = new Map<string, ManagedSession>();
  let conn: Conn | null = null;
  let nextChannel = 1;
  let dead = false; // crashed or closed: no more bookkeeping
  let closing: Promise<void> | null = null;
  let idleTimer: NodeJS.Timeout | null = null;
  let resolveClosed!: () => void;
  const closed = new Promise<void>((r) => (resolveClosed = r));

  const sessionsPath = join(dataDir, 'sessions.json');

  // ---- persistence ----
  const persist = (): void => {
    if (dead) return;
    const file: SessionsFile = { schemaVersion: 1, sessions: [...sessions.values()].map((s) => s.record) };
    const tmp = `${sessionsPath}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(file, null, 2), { mode: 0o600 });
      renameSync(tmp, sessionsPath);
    } catch (e) {
      logger.error(`cannot write sessions.json: ${errMsg(e)}`);
    }
  };

  // ---- transport helpers ----
  const sendControl = (c: Conn, msg: unknown): void => {
    if (!c.socket.destroyed && !c.closed) c.socket.write(encodeControl(msg));
  };
  const sendError = (c: Conn, requestId: string | undefined, code: HostErrorCode, message: string): void =>
    sendControl(c, { type: 'error', requestId, code, message });
  const sendData = (ch: Chan, bytes: Uint8Array): void => {
    if (ch.conn.socket.destroyed || ch.conn.closed) return;
    ch.conn.socket.write(encodeData(ch.id, bytes));
    ch.unacked += bytes.length;
  };

  const evaluateFlow = (s: ManagedSession): void => {
    let max = 0;
    let any = false;
    for (const c of s.channels as Set<Chan>) {
      any = true;
      if (c.unacked > max) max = c.unacked;
    }
    if (!any) s.setPaused(false);
    else if (!s.isPaused && max > highWater) s.setPaused(true);
    else if (s.isPaused && max < lowWater) s.setPaused(false);
  };

  const updateIdle = (): void => {
    if (dead) return;
    const live = [...sessions.values()].some((s) => s.live);
    const clientPresent = conn !== null && conn.authed;
    if (live || clientPresent) {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
      return;
    }
    if (!idleTimer) {
      idleTimer = setTimeout(() => {
        idleTimer = null;
        logger.info('idle: no live sessions and no client; exiting');
        void close('idle');
      }, idleExitMs);
    }
  };

  const deps: SessionDeps = {
    dataDir,
    platform,
    logger,
    now,
    ringBytes,
    logBytes,
    persistOutput,
    onChange: (s) => {
      if (dead) return;
      persist();
      if (conn?.authed) sendControl(conn, { type: 'session.state', session: { ...s.record } });
      updateIdle();
    },
    onData: (s, data) => {
      for (const c of s.channels as Set<Chan>) sendData(c, data);
      evaluateFlow(s);
    },
  };

  // ---- startup: listen first (we own the endpoint), then reconcile ----
  const server = net.createServer();
  try {
    await listen(server, endpoint);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') throw new HostAlreadyRunningError(endpoint);
    throw e;
  }
  if (!isPipeEndpoint(endpoint)) {
    try {
      chmodSync(endpoint, 0o600);
    } catch (e) {
      logger.warn(`chmod endpoint failed: ${errMsg(e)}`);
    }
  }

  reconcile();
  if (opts.writeHostJson !== false) {
    writeFileSync(
      join(dataDir, 'host.json'),
      JSON.stringify({ pid: process.pid, instanceId, startedAt: now().toISOString(), protocolVersion: PROTOCOL_VERSION, appVersion, endpoint }, null, 2),
      { mode: 0o600 },
    );
  }
  logger.info(`host started instance=${instanceId} pid=${process.pid} protocol=${PROTOCOL_VERSION} app=${appVersion}`);

  function reconcile(): void {
    let records: HostSession[] = [];
    if (existsSync(sessionsPath)) {
      try {
        const parsed = SessionsFile.parse(JSON.parse(readFileSync(sessionsPath, 'utf8')));
        records = parsed.sessions;
      } catch (e) {
        const dest = `${sessionsPath}.corrupt-${now().getTime()}`;
        try {
          renameSync(sessionsPath, dest);
        } catch {
          /* ignore */
        }
        logger.warn(`sessions.json unreadable (${errMsg(e)}); moved aside, starting empty`);
      }
    }
    const cutoff = now().getTime() - logRetentionDays * 86_400_000;
    const referenced = new Set<string>();
    for (const rec of records) {
      if (rec.hostInstanceId !== instanceId && (rec.state === 'running' || rec.state === 'stopping' || rec.state === 'starting')) {
        rec.state = 'interrupted';
        rec.activity = 'unknown';
        rec.pid = null;
        rec.endedAt = rec.endedAt ?? now().toISOString();
      }
      if (rec.logFile && LEGACY_RAW.test(rec.logFile)) rec.logFile = migrateLegacyLog(rec);
      if (rec.logFile) {
        const p = join(dataDir, rec.logFile);
        if (isOlderThan(p, cutoff)) {
          rmSync(p, { force: true });
          rec.logFile = null;
        } else if (existsSync(p)) referenced.add(rec.logFile);
        else rec.logFile = null;
      }
      sessions.set(rec.id, ManagedSession.restore(rec, deps));
    }
    // Orphan replay data (record already removed) past retention. Readable logs in logs/ are
    // the user's history and are kept; only raw files from older versions (<uuid>.log) go.
    for (const dir of ['replay', 'logs']) {
      try {
        for (const f of readdirSync(join(dataDir, dir))) {
          if (dir === 'logs' && !LEGACY_RAW.test(`logs/${f}`)) continue;
          const rel = `${dir}/${f}`;
          if (!referenced.has(rel) && isOlderThan(join(dataDir, dir, f), cutoff)) rmSync(join(dataDir, dir, f), { force: true });
        }
      } catch {
        /* ignore */
      }
    }
    persist();
  }

  /**
   * Before 0.1.x the raw output lived in logs/<uuid>.log. Move it to replay/ and write the
   * readable log next to the other session logs. Returns the new logFile (null if gone).
   */
  function migrateLegacyLog(rec: HostSession): string | null {
    const from = join(dataDir, rec.logFile!);
    const to = `replay/${rec.id}.raw`;
    try {
      const raw = readFileSync(from);
      const started = new Date(rec.createdAt);
      const project = projectName(rec.title, rec.cwd);
      const end = rec.endedAt ? { at: new Date(rec.endedAt), exitCode: rec.exitCode, interrupted: rec.state === 'interrupted' } : null;
      writeTextLogFrom(join(dataDir, textLogName(dataDir, project, started)), { project, title: rec.title, cwd: rec.cwd, command: rec.commandPreview, started }, raw, end);
      renameSync(from, join(dataDir, to));
      return to;
    } catch (e) {
      logger.warn(`legacy log ${rec.logFile} not migrated: ${errMsg(e)}`);
      return existsSync(from) ? rec.logFile : null;
    }
  }

  // ---- connection handling ----
  server.on('connection', (socket) => {
    const c: Conn = { socket, decoder: new FrameDecoder(), authed: false, channels: new Map(), authTimer: null, closed: false };
    c.authTimer = setTimeout(() => {
      if (!c.authed) socket.destroy();
    }, 5000);
    c.authTimer.unref?.();
    socket.on('data', (chunk) => {
      let frames;
      try {
        frames = c.decoder.push(chunk);
      } catch (e) {
        if (e instanceof FrameError) logger.warn(`dropping connection: ${e.message}`);
        socket.destroy();
        return;
      }
      for (const f of frames) {
        if (c.closed) return;
        if (f.kind === 'data') {
          if (!c.authed) return void socket.destroy();
          const ch = c.channels.get(f.channel);
          if (ch) ch.session.write(f.bytes);
        } else {
          handleControl(c, f.message);
        }
      }
    });
    socket.on('error', () => undefined);
    socket.on('close', () => dropConn(c));
  });

  function dropConn(c: Conn): void {
    if (c.closed) return;
    c.closed = true;
    if (c.authTimer) clearTimeout(c.authTimer);
    for (const ch of c.channels.values()) {
      ch.session.channels.delete(ch);
      evaluateFlow(ch.session);
    }
    c.channels.clear();
    if (conn === c) {
      conn = null;
      updateIdle();
    }
  }

  function handleControl(c: Conn, raw: unknown): void {
    const requestId = typeof (raw as { requestId?: unknown })?.requestId === 'string' ? (raw as { requestId: string }).requestId : undefined;
    const parsed = ClientMessage.safeParse(raw);
    if (!c.authed) {
      if (!parsed.success || parsed.data.type !== 'hello') return void c.socket.destroy();
      return authenticate(c, parsed.data);
    }
    if (!parsed.success) return sendError(c, requestId, 'BAD_MESSAGE', 'invalid message');
    const msg = parsed.data;
    try {
      switch (msg.type) {
        case 'hello':
          return sendError(c, requestId, 'BAD_MESSAGE', 'already authenticated');
        case 'session.create': {
          const s = createSession(msg.spec);
          return sendControl(c, { type: 'session.created', requestId, session: { ...s.record } });
        }
        case 'session.list':
          return sendControl(c, { type: 'session.list.result', requestId, sessions: [...sessions.values()].map((s) => ({ ...s.record })) });
        case 'session.attach':
          return attach(c, msg.requestId, msg.sessionId, msg.cols, msg.rows);
        case 'session.detach': {
          const ch = c.channels.get(msg.channel);
          if (ch) {
            c.channels.delete(ch.id);
            ch.session.channels.delete(ch);
            evaluateFlow(ch.session);
          }
          return sendControl(c, { type: 'ok', requestId });
        }
        case 'session.resize': {
          const s = getSession(msg.sessionId);
          if (s.record.state === 'running') s.resize(msg.cols, msg.rows);
          return sendControl(c, { type: 'ok', requestId });
        }
        case 'session.ack': {
          const ch = c.channels.get(msg.channel);
          if (ch) {
            ch.unacked = Math.max(0, ch.unacked - msg.bytes);
            evaluateFlow(ch.session);
          }
          return;
        }
        case 'session.stop': {
          const s = getSession(msg.sessionId);
          void s.stop(msg.mode);
          return sendControl(c, { type: 'ok', requestId });
        }
        case 'session.remove': {
          removeSession(msg.sessionId);
          return sendControl(c, { type: 'ok', requestId });
        }
        case 'host.shutdown': {
          if (!msg.stopSessions && [...sessions.values()].some((s) => s.live)) {
            return sendError(c, requestId, 'SESSION_LIVE', 'live sessions exist; pass stopSessions=true');
          }
          sendControl(c, { type: 'ok', requestId });
          void (async () => {
            if (msg.stopSessions) await Promise.all([...sessions.values()].filter((s) => s.live).map((s) => s.stop('graceful')));
            await close('shutdown');
          })();
          return;
        }
        case 'host.ping':
          return sendControl(c, { type: 'ok', requestId });
      }
    } catch (e) {
      if (e instanceof HostError) return sendError(c, requestId, e.code, e.message);
      logger.error(`handler failed for ${msg.type}: ${errMsg(e)}`);
      sendError(c, requestId, 'INTERNAL', errMsg(e));
    }
  }

  function authenticate(c: Conn, msg: Extract<ClientMessage, { type: 'hello' }>): void {
    const given = createHash('sha256').update(msg.token).digest();
    if (!timingSafeEqual(given, tokenDigest)) {
      logger.warn(`auth failed (client=${msg.client.slice(0, 64)})`);
      c.closed = true;
      c.socket.end(encodeControl({ type: 'error', requestId: msg.requestId, code: 'AUTH_FAILED', message: 'invalid token' }));
      return;
    }
    if (!isCompatible(msg.protocolVersion, PROTOCOL_VERSION)) {
      c.closed = true;
      c.socket.end(
        encodeControl({
          type: 'error',
          requestId: msg.requestId,
          code: 'VERSION_MISMATCH',
          message: `host protocol ${PROTOCOL_VERSION}, client ${msg.protocolVersion}`,
        }),
      );
      return;
    }
    c.authed = true;
    if (c.authTimer) clearTimeout(c.authTimer);
    // Single client: the newcomer wins.
    const old = conn;
    conn = c;
    if (old && old !== c) {
      for (const ch of old.channels.values()) {
        sendControl(old, { type: 'channel.closed', channel: ch.id, reason: 'replaced' });
        ch.session.channels.delete(ch);
        evaluateFlow(ch.session);
      }
      old.channels.clear();
      // Channel 0 never exists: connection-level "you were replaced" marker.
      sendControl(old, { type: 'channel.closed', channel: 0, reason: 'replaced' });
      old.closed = true;
      old.socket.end();
      logger.info('client replaced by a newer connection');
    }
    sendControl(c, { type: 'welcome', requestId: msg.requestId, protocolVersion: PROTOCOL_VERSION, instanceId, appVersion });
    updateIdle();
  }

  // ---- session operations ----
  function getSession(id: string): ManagedSession {
    const s = sessions.get(id);
    if (!s) throw new HostError('SESSION_NOT_FOUND', `no such session: ${id}`);
    return s;
  }

  /**
   * Spawn failures (bad shell path) do NOT throw: the session is created in state `exited` with
   * `error` set (shown as "exited" with the error reason). SHELL_NOT_FOUND is therefore never emitted.
   */
  function createSession(spec: LaunchSpec): ManagedSession {
    try {
      if (!statSync(spec.cwd).isDirectory()) throw new Error('not a directory');
    } catch {
      throw new HostError('CWD_MISSING', `working directory does not exist: ${spec.cwd}`);
    }
    const shell = spec.shell ?? platform.resolveDefaultShell();
    const id = uuid();
    const createdAt = now().toISOString();
    let commandPreview: string | null = null;
    let initialInput: string | null = null;
    const dialect = platform.dialect(shell.kind);
    if (spec.command) {
      commandPreview = dialect.render(spec.command);
      initialInput = commandPreview + dialect.enter;
    }
    const record: HostSession = {
      id,
      hostInstanceId: instanceId,
      state: 'running',
      activity: 'unknown',
      title: spec.title,
      cwd: spec.cwd,
      commandPreview,
      shell: shell.file,
      pid: null,
      labels: spec.labels,
      createdAt,
      endedAt: null,
      exitCode: null,
      error: null,
      // Raw output (escape codes) for replaying the terminal; the readable log is in logs/.
      logFile: persistOutput ? `replay/${id}.raw` : null,
    };
    const env = { ...platform.sanitizeEnv(process.env), ...spec.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
    let s: ManagedSession;
    try {
      // node-pty forks first and fails in the child, so a bad path would look like a running session.
      if (/[\\/]/.test(shell.file)) accessSync(shell.file, fsConstants.X_OK);
      const started = new Date(createdAt);
      const project = projectName(spec.title, spec.cwd);
      const textLog = persistOutput ? { file: textLogName(dataDir, project, started), header: { project, title: spec.title, cwd: spec.cwd, command: commandPreview, started } } : null;
      s = ManagedSession.spawn({ record, file: shell.file, args: shell.args, cwd: spec.cwd, env, cols: spec.cols ?? 80, rows: spec.rows ?? 24, initialInput, textLog }, deps);
    } catch (e) {
      record.state = 'exited';
      record.error = `cannot start shell ${shell.file}: ${errMsg(e)}`;
      record.endedAt = now().toISOString();
      record.logFile = null;
      s = ManagedSession.restore(record, deps);
      logger.warn(`session ${id}: ${record.error}`);
    }
    sessions.set(id, s);
    persist();
    updateIdle();
    return s;
  }

  function attach(c: Conn, requestId: string | undefined, sessionId: string, cols: number, rows: number): void {
    const s = getSession(sessionId);
    const snap = s.snapshot();
    const ch: Chan = { id: nextChannel++, conn: c, session: s, unacked: 0 };
    c.channels.set(ch.id, ch);
    sendControl(c, { type: 'session.attached', requestId, sessionId, channel: ch.id, snapshotBytes: snap.length });
    sendData(ch, Buffer.concat([RESET, snap]));
    s.channels.add(ch);
    if (s.record.state === 'running') {
      s.resize(cols, rows);
      s.nudgeRedraw(cols, rows);
    }
    evaluateFlow(s);
  }

  function removeSession(id: string): void {
    const s = getSession(id);
    if (s.live) throw new HostError('SESSION_LIVE', 'session is still running');
    for (const ch of [...(s.channels as Set<Chan>)]) {
      sendControl(ch.conn, { type: 'channel.closed', channel: ch.id, reason: 'removed' });
      ch.conn.channels.delete(ch.id);
      s.channels.delete(ch);
    }
    if (s.record.logFile) rmSync(join(dataDir, s.record.logFile), { force: true });
    sessions.delete(id);
    void s.dispose();
    persist();
    if (conn?.authed) sendControl(conn, { type: 'session.removed', sessionId: id });
  }

  // ---- shutdown ----
  function close(reason?: 'idle' | 'shutdown'): Promise<void> {
    if (closing) return closing;
    closing = (async () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
      server.close();
      if (conn) {
        for (const ch of conn.channels.values()) sendControl(conn, { type: 'channel.closed', channel: ch.id, reason: 'host closing' });
        conn.closed = true;
        conn.socket.destroy();
        conn = null;
      }
      for (const s of sessions.values()) await s.abandon();
      persist();
      dead = true;
      for (const s of sessions.values()) await s.dispose();
      removeIfOwn(join(dataDir, 'host.json'), instanceId);
      if (!isPipeEndpoint(endpoint)) rmSync(endpoint, { force: true });
      logger.info(`host closed${reason ? ` (${reason})` : ''}`);
      resolveClosed();
      if (reason) opts.onExit?.(reason);
    })();
    return closing;
  }

  function crash(): void {
    dead = true;
    closing = closing ?? Promise.resolve();
    if (idleTimer) clearTimeout(idleTimer);
    server.close();
    if (conn) conn.socket.destroy();
    for (const s of sessions.values()) s.crash();
    resolveClosed();
  }

  updateIdle();

  return {
    address: endpoint,
    instanceId,
    close: () => close(),
    closed,
    crash,
    inspect: () => ({
      clientConnected: conn !== null && conn.authed,
      sessions: [...sessions.values()].map((s) => ({
        id: s.id,
        state: s.record.state,
        paused: s.isPaused,
        ringBytes: s.ringLength,
        channels: [...(s.channels as Set<Chan>)].map((c) => ({ channel: c.id, unacked: c.unacked })),
      })),
    }),
  };
}

// ---- helpers ----

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Raw output files of older versions: logs/<session uuid>.log. */
const LEGACY_RAW = /^logs\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.log$/;

function isOlderThan(path: string, cutoffMs: number): boolean {
  try {
    return statSync(path).mtimeMs < cutoffMs;
  } catch {
    return false;
  }
}

function removeIfOwn(path: string, instanceId: string): void {
  try {
    const info = JSON.parse(readFileSync(path, 'utf8')) as { instanceId?: string };
    if (info.instanceId === instanceId) rmSync(path, { force: true });
  } catch {
    /* ignore */
  }
}

function listen(server: net.Server, endpoint: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error): void => reject(e);
    server.once('error', onError);
    server.listen(endpoint, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

function loadOrCreateToken(path: string): string {
  try {
    const existing = readFileSync(path, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(existing)) {
      try {
        chmodSync(path, 0o600);
      } catch {
        /* windows */
      }
      return existing;
    }
  } catch {
    /* missing */
  }
  const token = randomBytes(32).toString('hex');
  writeFileSync(path, token, { mode: 0o600 });
  return token;
}

/** Throws HostAlreadyRunningError when a live Host answers; removes a stale socket file otherwise. */
async function ensureEndpointFree(endpoint: string): Promise<void> {
  const result = await probe(endpoint);
  if (result === 'live') throw new HostAlreadyRunningError(endpoint);
  if (result === 'stale' && !isPipeEndpoint(endpoint)) {
    // rename-then-unlink so two racing starters cannot both delete a socket the other just bound
    const tmp = `${endpoint}.stale-${process.pid}-${Date.now()}`;
    try {
      renameSync(endpoint, tmp);
      rmSync(tmp, { force: true });
    } catch {
      /* someone else cleaned it */
    }
  }
}

function probe(endpoint: string): Promise<'live' | 'stale' | 'none'> {
  return new Promise((resolve) => {
    const s = net.connect(endpoint);
    const t = setTimeout(() => {
      s.destroy();
      resolve('live'); // accepts slowly but exists: treat as alive, never steal the endpoint
    }, 2000);
    s.once('connect', () => {
      clearTimeout(t);
      s.destroy();
      resolve('live');
    });
    s.once('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(t);
      resolve(e.code === 'ECONNREFUSED' ? 'stale' : 'none');
    });
  });
}
