import * as net from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FrameDecoder, encodeControl, encodeData, type HostSession } from '@devpanel/protocol';
import { HostIncompatibleError, HostUnavailableError, createHostClient, readLog, readSessionsFileOffline } from '../src/index.js';

const rec = (over: Partial<HostSession>): HostSession => ({
  id: 'a', hostInstanceId: 'h', state: 'running', activity: 'busy', title: 't', cwd: '/', commandPreview: null, shell: '/bin/zsh', pid: 123,
  labels: {}, createdAt: '2026-01-01T00:00:00Z', endedAt: null, exitCode: null, error: null, logFile: 'logs/a.log', ...over,
});

describe('host-client', () => {
  let root: string;
  let dataDir: string;
  let endpoint: string;
  let servers: net.Server[];
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dc-'));
    dataDir = join(root, 'data');
    mkdirSync(join(dataDir, 'logs'), { recursive: true });
    // Windows has no Unix sockets: the Host listens on a named pipe there.
    endpoint = process.platform === 'win32' ? `\\\\.\\pipe\\dc-test-${basename(root)}` : join(root, 'f.sock');
    servers = [];
    writeFileSync(join(dataDir, 'token'), 'a'.repeat(64));
  });
  afterEach(() => {
    for (const s of servers) s.close();
    rmSync(root, { recursive: true, force: true });
  });

  const client = (over: Partial<Parameters<typeof createHostClient>[0]> = {}) =>
    createHostClient({ endpoint, dataDir, clientName: 'test', appVersion: '1', spawnHost: () => undefined, isAlive: () => false, connectTimeoutMs: 600, ...over });

  /** Fake Host: `onMessage(msg, socket)` per decoded control frame. */
  function fakeHost(onMessage: (m: Record<string, unknown>, s: net.Socket) => void): Promise<void> {
    return new Promise((resolve) => {
      const srv = net.createServer((s) => {
        const d = new FrameDecoder();
        s.on('data', (c) => {
          for (const f of d.push(c)) if (f.kind === 'control') onMessage(f.message as Record<string, unknown>, s);
        });
        s.on('error', () => undefined);
      });
      servers.push(srv);
      srv.listen(endpoint, () => resolve());
    });
  }

  it('readSessionsFileOffline maps running/stopping to interrupted; missing/corrupt -> []', () => {
    expect(readSessionsFileOffline(dataDir)).toEqual([]);
    writeFileSync(join(dataDir, 'sessions.json'), 'garbage');
    expect(readSessionsFileOffline(dataDir)).toEqual([]);
    writeFileSync(
      join(dataDir, 'sessions.json'),
      JSON.stringify({ schemaVersion: 1, sessions: [rec({ id: 'r' }), rec({ id: 's', state: 'stopping' }), rec({ id: 'e', state: 'exited', exitCode: 0, endedAt: '2026-01-02T00:00:00Z', pid: null })] }),
    );
    const out = readSessionsFileOffline(dataDir);
    expect(out.map((s) => [s.id, s.state])).toEqual([['r', 'interrupted'], ['s', 'interrupted'], ['e', 'exited']]);
    expect(out[0]).toMatchObject({ pid: null, activity: 'unknown' });
    expect(out[0]!.endedAt).not.toBeNull();
    expect(out[2]!.endedAt).toBe('2026-01-02T00:00:00Z');
  });

  it('readLog returns bytes, empty for missing/null, and refuses paths outside the data dir', () => {
    writeFileSync(join(dataDir, 'logs/a.log'), 'log-bytes');
    writeFileSync(join(root, 'secret.txt'), 'nope');
    expect(readLog(dataDir, { logFile: 'logs/a.log' }).toString()).toBe('log-bytes');
    expect(readLog(dataDir, { logFile: null }).length).toBe(0);
    expect(readLog(dataDir, { logFile: 'logs/none.log' }).length).toBe(0);
    expect(readLog(dataDir, { logFile: '../secret.txt' }).length).toBe(0);
  });

  it('throws HostIncompatibleError for VERSION_MISMATCH and for an incompatible welcome', async () => {
    await fakeHost((m, s) => s.write(encodeControl({ type: 'error', requestId: m.requestId, code: 'VERSION_MISMATCH', message: 'host protocol 2.3, client 1.0' })));
    const err = await client().connect().catch((e) => e);
    expect(err).toBeInstanceOf(HostIncompatibleError);
    expect(err).toMatchObject({ clientVersion: '1.0', hostVersion: '2.3' });
    servers.pop()!.close();
    await new Promise((r) => setTimeout(r, 50));
    await fakeHost((m, s) => s.write(encodeControl({ type: 'welcome', requestId: m.requestId, protocolVersion: '2.0', instanceId: 'i', appVersion: '9' })));
    const err2 = await client().connect().catch((e) => e);
    expect(err2).toBeInstanceOf(HostIncompatibleError);
    expect(err2).toMatchObject({ hostVersion: '2.0' });
  });

  it('a newer minor version is compatible', async () => {
    await fakeHost((m, s) => s.write(encodeControl({ type: 'welcome', requestId: m.requestId, protocolVersion: '1.7', instanceId: 'i', appVersion: '9' })));
    const c = client();
    await expect(c.connect()).resolves.toMatchObject({ instanceId: 'i', protocolVersion: '1.7' });
    await c.close();
  });

  it('gives up with HostUnavailableError after the timeout, calling spawnHost once when no Host is alive', async () => {
    let spawned = 0;
    const err = await client({ spawnHost: () => spawned++ }).connect().catch((e) => e);
    expect(err).toBeInstanceOf(HostUnavailableError);
    expect(spawned).toBe(1);
  });

  it('does not spawn when host.json names a live pid (Host still starting)', async () => {
    writeFileSync(join(dataDir, 'host.json'), JSON.stringify({ pid: 4242, instanceId: 'i', startedAt: 'x', protocolVersion: '1.0', appVersion: '1', endpoint }));
    let spawned = 0;
    const err = await client({ spawnHost: () => spawned++, isAlive: (p) => p === 4242 }).connect().catch((e) => e);
    expect(err).toBeInstanceOf(HostUnavailableError);
    expect(spawned).toBe(0);
  });

  it('data frames that follow `attached` immediately are not delivered before attach() resolves', async () => {
    await fakeHost((m, s) => {
      if (m.type === 'hello') s.write(encodeControl({ type: 'welcome', requestId: m.requestId, protocolVersion: '1.0', instanceId: 'i', appVersion: '1' }));
      if (m.type === 'session.attach') {
        // one write: attached + data
        s.write(Buffer.concat([encodeControl({ type: 'session.attached', requestId: m.requestId, sessionId: m.sessionId, channel: 7, snapshotBytes: 3 }), encodeData(7, Buffer.from('hey'))]));
      }
    });
    const c = client();
    await c.connect();
    const events: string[] = [];
    c.on('data', (ch, b) => events.push(`data:${ch}:${b.toString()}`));
    const a = await c.attach('s', 80, 24);
    events.push(`attached:${a.channel}`);
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toEqual(['attached:7', 'data:7:hey']);
    await c.close();
  });

  it('times out requests the Host never answers', async () => {
    await fakeHost((m, s) => {
      if (m.type === 'hello') s.write(encodeControl({ type: 'welcome', requestId: m.requestId, protocolVersion: '1.0', instanceId: 'i', appVersion: '1' }));
    });
    const c = client({ requestTimeoutMs: 150 });
    await c.connect();
    await expect(c.ping()).rejects.toMatchObject({ name: 'HostRequestTimeoutError' });
    await c.close();
    await expect(c.ping()).rejects.toMatchObject({ name: 'HostNotConnectedError' });
  });
});
