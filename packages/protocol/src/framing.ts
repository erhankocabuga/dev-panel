/**
 * Frame: length (4 bytes BE, covers type+payload) | type (1 byte) | payload.
 * Type 0 = UTF-8 JSON control message; type 1 = binary terminal data: channel (4 bytes BE) | bytes.
 */
export const FRAME_CONTROL = 0;
export const FRAME_DATA = 1;
export const MAX_FRAME_BYTES = 16 * 1024 * 1024;

export type Frame =
  | { kind: 'control'; message: unknown }
  | { kind: 'data'; channel: number; bytes: Buffer };

export function encodeControl(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const out = Buffer.allocUnsafe(5 + body.length);
  out.writeUInt32BE(body.length + 1, 0);
  out.writeUInt8(FRAME_CONTROL, 4);
  body.copy(out, 5);
  return out;
}

export function encodeData(channel: number, bytes: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(9 + bytes.length);
  out.writeUInt32BE(bytes.length + 5, 0);
  out.writeUInt8(FRAME_DATA, 4);
  out.writeUInt32BE(channel >>> 0, 5);
  out.set(bytes, 9);
  return out;
}

export class FrameError extends Error {}

/** Incremental decoder that tolerates arbitrary chunk boundaries. */
export class FrameDecoder {
  private chunks: Buffer[] = [];
  private buffered = 0;

  push(chunk: Buffer): Frame[] {
    this.chunks.push(chunk);
    this.buffered += chunk.length;
    const frames: Frame[] = [];
    for (;;) {
      if (this.buffered < 4) break;
      const head = this.peek(4);
      const len = head.readUInt32BE(0);
      if (len < 1 || len > MAX_FRAME_BYTES) throw new FrameError(`invalid frame length ${len}`);
      if (this.buffered < 4 + len) break;
      const frame = this.take(4 + len).subarray(4);
      const type = frame.readUInt8(0);
      if (type === FRAME_CONTROL) {
        let message: unknown;
        try {
          message = JSON.parse(frame.subarray(1).toString('utf8'));
        } catch {
          throw new FrameError('invalid JSON control frame');
        }
        frames.push({ kind: 'control', message });
      } else if (type === FRAME_DATA) {
        if (frame.length < 5) throw new FrameError('short data frame');
        frames.push({ kind: 'data', channel: frame.readUInt32BE(1), bytes: Buffer.from(frame.subarray(5)) });
      } else {
        throw new FrameError(`unknown frame type ${type}`);
      }
    }
    return frames;
  }

  private peek(n: number): Buffer {
    if (this.chunks[0]!.length >= n) return this.chunks[0]!;
    return Buffer.concat(this.chunks).subarray(0, n);
  }

  private take(n: number): Buffer {
    const all = this.chunks.length === 1 ? this.chunks[0]! : Buffer.concat(this.chunks);
    const out = all.subarray(0, n);
    const rest = all.subarray(n);
    this.chunks = rest.length ? [rest] : [];
    this.buffered = rest.length;
    return out;
  }
}
