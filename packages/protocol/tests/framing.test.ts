import { describe, expect, it } from 'vitest';
import { FrameDecoder, FrameError, encodeControl, encodeData } from '../src/framing.js';
import { ClientMessage, HostMessage } from '../src/messages.js';
import { isCompatible } from '../src/version.js';

describe('framing', () => {
  it('round-trips control and data frames', () => {
    const d = new FrameDecoder();
    const buf = Buffer.concat([encodeControl({ type: 'host.ping', requestId: '1' }), encodeData(7, Buffer.from('hi'))]);
    const frames = d.push(buf);
    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual({ kind: 'control', message: { type: 'host.ping', requestId: '1' } });
    expect(frames[1]!.kind).toBe('data');
    if (frames[1]!.kind === 'data') {
      expect(frames[1]!.channel).toBe(7);
      expect(frames[1]!.bytes.toString()).toBe('hi');
    }
  });

  it('handles byte-by-byte chunking', () => {
    const d = new FrameDecoder();
    const buf = Buffer.concat([encodeControl({ a: 'ü' }), encodeData(1, Buffer.alloc(1000, 65))]);
    const frames = [];
    for (const b of buf) frames.push(...d.push(Buffer.from([b])));
    expect(frames).toHaveLength(2);
  });

  it('rejects unknown frame types and bad lengths', () => {
    const bad = Buffer.from([0, 0, 0, 1, 9]);
    expect(() => new FrameDecoder().push(bad)).toThrow(FrameError);
    expect(() => new FrameDecoder().push(Buffer.from([0xff, 0xff, 0xff, 0xff]))).toThrow(FrameError);
  });
});

describe('messages', () => {
  it('rejects unknown messages', () => {
    expect(ClientMessage.safeParse({ type: 'nope' }).success).toBe(false);
    expect(HostMessage.safeParse({ type: 'ok', requestId: 'x' }).success).toBe(true);
  });
  it('version negotiation', () => {
    expect(isCompatible('1.0', '1.3')).toBe(true);
    expect(isCompatible('1.0', '2.0')).toBe(false);
    expect(isCompatible('x', '1.0')).toBe(false);
  });
});
