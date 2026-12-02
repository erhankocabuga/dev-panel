import * as net from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FrameDecoder, PROTOCOL_VERSION, encodeControl, type Frame } from '@devpanel/protocol';
import type { TestEnv } from './helpers.js';
import { waitFor } from './helpers.js';

/** Bare protocol client for tests that need to misbehave (wrong token, never ack, ...). */
export async function rawConnect(env: TestEnv) {
  const sock = net.connect(env.endpoint);
  await new Promise<void>((res, rej) => {
    sock.once('connect', () => res());
    sock.once('error', rej);
  });
  const decoder = new FrameDecoder();
  const frames: Frame[] = [];
  let closed = false;
  let bytesIn = 0;
  sock.on('data', (c) => {
    bytesIn += c.length;
    frames.push(...decoder.push(c));
  });
  sock.on('error', () => undefined);
  sock.on('close', () => (closed = true));
  const controls = (): Record<string, unknown>[] => frames.filter((f): f is Extract<Frame, { kind: 'control' }> => f.kind === 'control').map((f) => f.message as Record<string, unknown>);
  return {
    sock,
    send: (m: unknown) => sock.write(encodeControl(m)),
    controls,
    frames,
    get closed() {
      return closed;
    },
    get bytesIn() {
      return bytesIn;
    },
    waitControl: (type: string, ms = 5000) => waitFor(() => controls().find((m) => m.type === type), ms, `control ${type}`),
    waitClosed: (ms = 5000) => waitFor(() => closed, ms, 'socket close'),
    hello(token?: string, version = PROTOCOL_VERSION) {
      const t = token ?? readFileSync(join(env.dataDir, 'token'), 'utf8').trim();
      sock.write(encodeControl({ type: 'hello', protocolVersion: version, token: t, client: 'raw' }));
    },
  };
}
