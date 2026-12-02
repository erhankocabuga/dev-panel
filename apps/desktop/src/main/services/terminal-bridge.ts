import { MessageChannelMain, type MessagePortMain, type WebContents } from 'electron';
import type { HostClient } from '@devpanel/host-client';
import { Events, type PortMessage } from '../../common/channels.js';

const FLUSH_MS = 8;
const MAX_INPUT = 64 * 1024;

interface Channel {
  sessionId: string;
  port: MessagePortMain;
  pending: Buffer[];
  timer: NodeJS.Timeout | null;
}

/**
 * One MessagePort per attached terminal. Host output is coalesced in ~8 ms windows;
 * acks from xterm's write callback flow back to the Host for flow control.
 */
export class TerminalBridge {
  private channels = new Map<number, Channel>();

  constructor(
    private readonly client: HostClient,
    private readonly log: (msg: string) => void,
  ) {
    client.on('data', (channel, bytes) => this.onData(channel, bytes));
    client.on('channelClosed', (channel) => this.dispose(channel, false));
    // After a reconnect old channel numbers are invalid; the renderer re-attaches on `connection` change.
    client.on('disconnected', () => {
      for (const id of [...this.channels.keys()]) this.dispose(id, false);
    });
  }

  async attach(sessionId: string, cols: number, rows: number, requestId: string, target: WebContents): Promise<void> {
    // A session is attached by at most one view; drop stale channels for it.
    for (const [id, ch] of this.channels) if (ch.sessionId === sessionId) this.dispose(id, true);
    const { port1, port2 } = new MessageChannelMain();
    const { channel } = await this.client.attach(sessionId, cols, rows);
    const ch: Channel = { sessionId, port: port1, pending: [], timer: null };
    this.channels.set(channel, ch);
    port1.on('message', (e) => this.onPortMessage(channel, e.data as PortMessage));
    port1.on('close', () => this.dispose(channel, true));
    port1.start();
    target.postMessage(Events.terminalPort, { requestId }, [port2]);
  }

  private onData(channel: number, bytes: Buffer): void {
    const ch = this.channels.get(channel);
    if (!ch) return;
    ch.pending.push(bytes);
    if (!ch.timer) ch.timer = setTimeout(() => this.flush(channel), FLUSH_MS);
  }

  private flush(channel: number): void {
    const ch = this.channels.get(channel);
    if (!ch) return;
    ch.timer = null;
    if (ch.pending.length === 0) return;
    const merged = ch.pending.length === 1 ? ch.pending[0]! : Buffer.concat(ch.pending);
    ch.pending = [];
    ch.port.postMessage(new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength));
  }

  private onPortMessage(channel: number, m: PortMessage): void {
    const ch = this.channels.get(channel);
    if (!ch || !m || typeof m !== 'object') return;
    switch (m.t) {
      case 'w':
        if (typeof m.d === 'string' && m.d.length <= MAX_INPUT) this.client.write(channel, m.d);
        break;
      case 'ack':
        if (Number.isInteger(m.n) && m.n >= 0) this.client.ack(channel, m.n);
        break;
      case 'resize':
        if (Number.isInteger(m.cols) && Number.isInteger(m.rows) && m.cols > 0 && m.rows > 0 && m.cols < 1000 && m.rows < 1000) {
          void this.client.resize(ch.sessionId, m.cols, m.rows).catch(() => {});
        }
        break;
      case 'close':
        this.dispose(channel, true);
        break;
    }
  }

  private dispose(channel: number, detach: boolean): void {
    const ch = this.channels.get(channel);
    if (!ch) return;
    if (ch.timer) clearTimeout(ch.timer);
    this.flush(channel);
    this.channels.delete(channel);
    try {
      ch.port.close();
    } catch {
      /* already closed */
    }
    if (detach) void this.client.detach(channel).catch(() => {});
    this.log(`terminal channel ${channel} closed`);
  }
}
