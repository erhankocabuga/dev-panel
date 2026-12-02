import { EventEmitter } from 'node:events';
import { readFileSync, rmSync } from 'node:fs';
import * as net from 'node:net';
import { join } from 'node:path';
import {
  FrameDecoder,
  type Frame,
  HostInfo,
  HostMessage,
  PROTOCOL_VERSION,
  encodeControl,
  encodeData,
  isCompatible,
  type HostSession,
  type LaunchSpec,
} from '@devpanel/protocol';
import { HostError, HostIncompatibleError, HostNotConnectedError, HostRequestTimeoutError, HostUnavailableError } from './errors.js';

export interface HostClientOptions {
  endpoint: string;
  dataDir: string;
  clientName: string;
  appVersion: string;
  /** Desktop spawns a detached `ELECTRON_RUN_AS_NODE` Host process here. */
  spawnHost: () => void;
  isAlive: (pid: number) => boolean;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
}

export interface WelcomeInfo {
  instanceId: string;
  protocolVersion: string;
  appVersion: string;
}

export interface HostClientEvents {
  sessionState: [session: HostSession];
  sessionRemoved: [sessionId: string];
  data: [channel: number, bytes: Buffer];
  channelClosed: [channel: number, reason: string];
  disconnected: [];
  reconnected: [];
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- typed event overloads for consumers; the class extends EventEmitter at runtime
export interface HostClient {
  on<K extends keyof HostClientEvents>(event: K, listener: (...args: HostClientEvents[K]) => void): this;
  once<K extends keyof HostClientEvents>(event: K, listener: (...args: HostClientEvents[K]) => void): this;
  off<K extends keyof HostClientEvents>(event: K, listener: (...args: HostClientEvents[K]) => void): this;
  emit<K extends keyof HostClientEvents>(event: K, ...args: HostClientEvents[K]): boolean;
}

interface Pending {
  resolve(m: HostMessage): void;
  reject(e: Error): void;
  timer: NodeJS.Timeout;
  type: string;
}

const isPipe = (endpoint: string): boolean => endpoint.startsWith('\\\\.\\pipe\\') || endpoint.startsWith('//./pipe/');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- pairs with the typed event interface above
export class HostClient extends EventEmitter {
  private socket: net.Socket | null = null;
  private decoder = new FrameDecoder();
  private pending = new Map<string, Pending>();
  private nextRequest = 1;
  private connectedFlag = false;
  private userClosed = false;
  private replaced = false;
  private connecting: Promise<WelcomeInfo> | null = null;
  private reconnecting = false;
  private welcome: WelcomeInfo | null = null;
  /** channel -> data queued until the attach() promise consumer had a tick to learn the channel id */
  private holds = new Map<number, Buffer[]>();
  private readonly connectTimeoutMs: number;
  private readonly requestTimeoutMs: number;

  constructor(private readonly opts: HostClientOptions) {
    super();
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 5000;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 10_000;
  }

  get connected(): boolean {
    return this.connectedFlag;
  }
  get hostInfo(): WelcomeInfo | null {
    return this.welcome;
  }

  // ---- connection ----

  /** Connects, spawning the Host if none is running. */
  connect(): Promise<WelcomeInfo> {
    this.userClosed = false;
    this.replaced = false;
    return this.establish(true);
  }

  /** Connected -> no-op; otherwise connect (spawning a Host if it died). Call on the next Run. */
  async ensureConnected(): Promise<void> {
    if (this.connectedFlag) return;
    await this.connect();
  }

  /** Closes the connection for good (no auto-reconnect). The Host and its sessions keep running. */
  async close(): Promise<void> {
    this.userClosed = true;
    const s = this.socket;
    this.socket = null;
    this.connectedFlag = false;
    this.failPending(new HostNotConnectedError());
    if (s && !s.destroyed) {
      await new Promise<void>((r) => {
        s.once('close', () => r());
        s.destroy();
      });
    }
  }

  private establish(allowSpawn: boolean): Promise<WelcomeInfo> {
    if (this.connecting) return this.connecting;
    const p = this.doEstablish(allowSpawn).finally(() => {
      this.connecting = null;
    });
    this.connecting = p;
    return p;
  }

  private async doEstablish(allowSpawn: boolean): Promise<WelcomeInfo> {
    const deadline = Date.now() + this.connectTimeoutMs;
    let spawned = false;
    let lastErr: unknown;
    for (;;) {
      let sock: net.Socket | null = null;
      try {
        sock = await this.tryConnect();
      } catch (e) {
        lastErr = e;
      }
      if (sock) return this.handshake(sock);
      if (!allowSpawn) throw new HostUnavailableError('Terminal Host is not reachable', { cause: lastErr });
      if (!spawned) {
        const info = this.readHostInfo();
        const hostAlive = info !== null && this.opts.isAlive(info.pid);
        if (!hostAlive) {
          if (!isPipe(this.opts.endpoint)) rmSync(this.opts.endpoint, { force: true });
          this.opts.spawnHost();
          spawned = true;
        }
        // host.json names a live pid but the socket refuses: a Host that is still starting; just wait.
      }
      if (Date.now() >= deadline) throw new HostUnavailableError(`Terminal Host did not come up within ${this.connectTimeoutMs} ms`, { cause: lastErr });
      await sleep(100);
    }
  }

  private readHostInfo(): HostInfo | null {
    try {
      return HostInfo.parse(JSON.parse(readFileSync(join(this.opts.dataDir, 'host.json'), 'utf8')));
    } catch {
      return null;
    }
  }

  private tryConnect(): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const s = net.connect(this.opts.endpoint);
      const t = setTimeout(() => {
        s.destroy();
        reject(new Error('connect timeout'));
      }, 2000);
      s.once('connect', () => {
        clearTimeout(t);
        s.removeAllListeners('error');
        resolve(s);
      });
      s.once('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
    });
  }

  private async handshake(sock: net.Socket): Promise<WelcomeInfo> {
    let token: string;
    try {
      token = readFileSync(join(this.opts.dataDir, 'token'), 'utf8').trim();
    } catch (e) {
      sock.destroy();
      throw new HostUnavailableError('Cannot read the Terminal Host token file', { cause: e });
    }
    const decoder = new FrameDecoder();
    let rest: Frame[] = [];
    const reply = await new Promise<HostMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        sock.destroy();
        reject(new HostRequestTimeoutError('hello'));
      }, 5000);
      const cleanup = (): void => {
        clearTimeout(timer);
        sock.off('data', onData);
        sock.off('close', onClose);
        sock.off('error', onErr);
      };
      const onData = (chunk: Buffer): void => {
        try {
          const frames = decoder.push(chunk);
          const idx = frames.findIndex((f) => f.kind === 'control');
          if (idx < 0) return;
          const m = HostMessage.safeParse((frames[idx] as Extract<Frame, { kind: 'control' }>).message);
          cleanup();
          if (m.success) {
            // anything after welcome in the same chunk is handled by the normal reader below
            this.decoder = decoder;
            rest = frames.slice(idx + 1);
            return resolve(m.data);
          }
          sock.destroy();
          return reject(new Error('malformed reply to hello'));
        } catch (e) {
          cleanup();
          sock.destroy();
          reject(e as Error);
        }
      };
      const onClose = (): void => {
        cleanup();
        reject(new HostUnavailableError('Terminal Host closed the connection during the handshake'));
      };
      const onErr = (e: Error): void => {
        cleanup();
        reject(e);
      };
      sock.on('data', onData);
      sock.on('close', onClose);
      sock.on('error', onErr);
      sock.write(encodeControl({ type: 'hello', protocolVersion: PROTOCOL_VERSION, token, client: `${this.opts.clientName}/${this.opts.appVersion}` }));
    });
    if (reply.type === 'error') {
      sock.destroy();
      if (reply.code === 'VERSION_MISMATCH') {
        const m = /host protocol (\S+),/.exec(reply.message);
        throw new HostIncompatibleError(PROTOCOL_VERSION, m?.[1] ?? 'unknown');
      }
      throw new HostError(reply.code, reply.message);
    }
    if (reply.type !== 'welcome') {
      sock.destroy();
      throw new Error(`unexpected reply to hello: ${reply.type}`);
    }
    if (!isCompatible(PROTOCOL_VERSION, reply.protocolVersion)) {
      sock.destroy();
      throw new HostIncompatibleError(PROTOCOL_VERSION, reply.protocolVersion);
    }
    this.welcome = { instanceId: reply.instanceId, protocolVersion: reply.protocolVersion, appVersion: reply.appVersion };
    this.attachSocket(sock);
    this.dispatch(sock, rest);
    return this.welcome;
  }

  private attachSocket(sock: net.Socket): void {
    this.socket = sock;
    this.connectedFlag = true;
    this.holds.clear();
    sock.on('data', (chunk) => this.onChunk(sock, chunk));
    sock.on('error', () => undefined);
    sock.on('close', () => this.onClosed(sock));
  }

  private onChunk(sock: net.Socket, chunk: Buffer): void {
    let frames;
    try {
      frames = this.decoder.push(chunk);
    } catch {
      sock.destroy();
      return;
    }
    this.dispatch(sock, frames);
  }

  private dispatch(sock: net.Socket, frames: Frame[]): void {
    for (const f of frames) {
      if (sock !== this.socket) return;
      if (f.kind === 'data') {
        const held = this.holds.get(f.channel);
        if (held) held.push(f.bytes);
        else this.emit('data', f.channel, f.bytes);
        continue;
      }
      const m = HostMessage.safeParse(f.message);
      if (!m.success) continue;
      this.onMessage(m.data);
    }
  }

  private onMessage(m: HostMessage): void {
    switch (m.type) {
      case 'session.state':
        this.emit('sessionState', m.session);
        return;
      case 'session.removed':
        this.emit('sessionRemoved', m.sessionId);
        return;
      case 'channel.closed':
        if (m.channel === 0) {
          if (m.reason === 'replaced') this.replaced = true; // another client took over: do not fight back
          return;
        }
        this.holds.delete(m.channel);
        this.emit('channelClosed', m.channel, m.reason);
        return;
      default: {
        const id = (m as { requestId?: string }).requestId;
        const p = id ? this.pending.get(id) : undefined;
        if (!p || !id) return;
        this.pending.delete(id);
        clearTimeout(p.timer);
        if (m.type === 'error') p.reject(new HostError(m.code, m.message));
        else {
          if (m.type === 'session.attached') {
            // Frames that follow `attached` immediately must not reach listeners before the caller
            // learned the channel number: hold them for one macrotask after resolving.
            this.holds.set(m.channel, []);
            const ch = m.channel;
            p.resolve(m);
            setImmediate(() => {
              const queued = this.holds.get(ch);
              this.holds.delete(ch);
              for (const b of queued ?? []) this.emit('data', ch, b);
            });
            return;
          }
          p.resolve(m);
        }
      }
    }
  }

  private onClosed(sock: net.Socket): void {
    if (sock !== this.socket) return;
    this.socket = null;
    this.connectedFlag = false;
    this.holds.clear();
    this.failPending(new HostNotConnectedError());
    if (this.userClosed) return;
    this.emit('disconnected');
    if (!this.replaced) void this.reconnectLoop();
  }

  /** Exponential backoff 100 ms -> 5 s while the Host process is alive. Never respawns a dead Host. */
  private async reconnectLoop(): Promise<void> {
    if (this.reconnecting) return;
    this.reconnecting = true;
    try {
      let delay = 100;
      while (!this.userClosed && !this.connectedFlag) {
        const info = this.readHostInfo();
        if (!info || !this.opts.isAlive(info.pid)) return; // Host died; caller uses ensureConnected()
        try {
          await this.establish(false);
          this.emit('reconnected');
          return;
        } catch (e) {
          if (e instanceof HostIncompatibleError || (e instanceof HostError && e.code === 'AUTH_FAILED')) return;
        }
        await sleep(delay);
        delay = Math.min(delay * 2, 5000);
      }
    } finally {
      this.reconnecting = false;
    }
  }

  private failPending(err: Error): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
      this.pending.delete(id);
    }
  }

  // ---- requests ----

  private request<T extends HostMessage['type']>(msg: { type: string } & Record<string, unknown>, expect: T): Promise<Extract<HostMessage, { type: T }>> {
    const sock = this.socket;
    if (!sock || !this.connectedFlag) return Promise.reject(new HostNotConnectedError());
    const requestId = `r${this.nextRequest++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new HostRequestTimeoutError(msg.type));
      }, this.requestTimeoutMs);
      this.pending.set(requestId, {
        type: msg.type,
        timer,
        reject,
        resolve: (m) => (m.type === expect ? resolve(m as Extract<HostMessage, { type: T }>) : reject(new Error(`unexpected reply ${m.type} to ${msg.type}`))),
      });
      sock.write(encodeControl({ ...msg, requestId }));
    });
  }

  async createSession(spec: LaunchSpec): Promise<HostSession> {
    return (await this.request({ type: 'session.create', spec }, 'session.created')).session;
  }
  async listSessions(): Promise<HostSession[]> {
    return (await this.request({ type: 'session.list' }, 'session.list.result')).sessions;
  }
  async attach(sessionId: string, cols: number, rows: number): Promise<{ channel: number; snapshotBytes: number }> {
    const r = await this.request({ type: 'session.attach', sessionId, cols, rows }, 'session.attached');
    return { channel: r.channel, snapshotBytes: r.snapshotBytes };
  }
  async detach(channel: number): Promise<void> {
    await this.request({ type: 'session.detach', channel }, 'ok');
  }
  async resize(sessionId: string, cols: number, rows: number): Promise<void> {
    await this.request({ type: 'session.resize', sessionId, cols, rows }, 'ok');
  }
  /** Fire-and-forget flow-control acknowledgement. */
  ack(channel: number, bytes: number): void {
    if (this.socket && this.connectedFlag) this.socket.write(encodeControl({ type: 'session.ack', channel, bytes }));
  }
  async stop(sessionId: string, mode: 'graceful' | 'force'): Promise<void> {
    await this.request({ type: 'session.stop', sessionId, mode }, 'ok');
  }
  async remove(sessionId: string): Promise<void> {
    await this.request({ type: 'session.remove', sessionId }, 'ok');
  }
  async shutdown(stopSessions: boolean): Promise<void> {
    await this.request({ type: 'host.shutdown', stopSessions }, 'ok');
  }
  async ping(): Promise<void> {
    await this.request({ type: 'host.ping' }, 'ok');
  }
  /** Keyboard input. Returns false when not connected (input is dropped, never queued). */
  write(channel: number, data: string | Uint8Array): boolean {
    if (!this.socket || !this.connectedFlag) return false;
    this.socket.write(encodeData(channel, typeof data === 'string' ? Buffer.from(data, 'utf8') : data));
    return true;
  }
}

export function createHostClient(opts: HostClientOptions): HostClient {
  return new HostClient(opts);
}
