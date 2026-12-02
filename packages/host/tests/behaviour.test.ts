import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HostSession } from '@devpanel/protocol';
import { readLog } from '../../host-client/src/index.js';
import { collector, killPattern, makeEnv, newClient, readJson, sleep, spec, startTestHost, uniqueNum, waitFor, type TestEnv } from './helpers.js';
import { rawConnect } from './raw.js';

const mode = (p: string): number => statSync(p).mode & 0o777;

describe.skipIf(process.platform === 'win32')('Host behaviour', () => {
  let env: TestEnv;
  const patterns: string[] = [];
  beforeEach(() => {
    env = makeEnv();
  });
  afterEach(async () => {
    for (const p of patterns.splice(0)) killPattern(p);
    await env.cleanup();
  });

  it('data dir layout: token 0600 reused across starts, socket 0600, sessions.json, host.json', async () => {
    const h = await startTestHost(env);
    const token = readFileSync(join(env.dataDir, 'token'), 'utf8');
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(mode(join(env.dataDir, 'token'))).toBe(0o600);
    expect(mode(env.endpoint)).toBe(0o600);
    expect(mode(env.dataDir)).toBe(0o700);
    const info = readJson<Record<string, unknown>>(join(env.dataDir, 'host.json'));
    expect(info).toMatchObject({ pid: process.pid, instanceId: h.instanceId, protocolVersion: '1.0', appVersion: '0.0.0-test', endpoint: env.endpoint });
    expect(existsSync(join(env.dataDir, 'sessions.json'))).toBe(true);
    await h.close();
    expect(existsSync(env.endpoint)).toBe(false);
    await startTestHost(env);
    expect(readFileSync(join(env.dataDir, 'token'), 'utf8')).toBe(token);
  });

  it('runs spec.command via the dialect after the shell is ready; env + TERM reach the shell; no env in files', async () => {
    const h = await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const out = collector(client);
    const s = await client.createSession(
      spec(env, { env: { MY_SECRET_X: 'sekret-value-42' }, command: { type: 'argv', file: 'sh', args: ['-c', 'echo "got:$MY_SECRET_X:$TERM:$COLORTERM"'] } }),
    );
    expect(s.commandPreview).toBe(`sh -c 'echo "got:$MY_SECRET_X:$TERM:$COLORTERM"'`);
    const { channel } = await client.attach(s.id, 100, 30);
    await out.waitText(channel, 'got:sekret-value-42:xterm-256color:truecolor');
    expect(readFileSync(join(env.dataDir, 'host.json'), 'utf8')).not.toContain('sekret-value-42');
    await h.close();
    for (const f of ['sessions.json', 'host.log']) {
      expect(readFileSync(join(env.dataDir, f), 'utf8')).not.toContain('sekret-value-42');
    }
  });

  it('errors: CWD_MISSING, unknown session, bad message keeps the connection, non-hello first message closes', async () => {
    await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    await expect(client.createSession(spec(env, { cwd: join(env.root, 'nope') }))).rejects.toMatchObject({ code: 'CWD_MISSING' });
    await expect(client.attach('missing', 80, 24)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    await expect(client.stop('missing', 'force')).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });

    const raw = await rawConnect(env);
    raw.hello();
    await raw.waitControl('welcome');
    raw.send({ type: 'session.attach', requestId: 'q1', sessionId: 5 }); // invalid
    const err = await raw.waitControl('error');
    expect(err).toMatchObject({ code: 'BAD_MESSAGE', requestId: 'q1' });
    raw.send({ type: 'host.ping', requestId: 'q2' });
    expect(await raw.waitControl('ok')).toMatchObject({ requestId: 'q2' });
    expect(raw.closed).toBe(false);

    const raw2 = await rawConnect(env);
    raw2.send({ type: 'host.ping', requestId: 'x' });
    await raw2.waitClosed();
    expect(raw2.controls().length).toBe(0);

    const raw3 = await rawConnect(env);
    raw3.hello(undefined, '2.0');
    expect((await raw3.waitControl('error')).code).toBe('VERSION_MISMATCH');
    await raw3.waitClosed();
  });

  it('shell that cannot start: session is created in state exited with an error', async () => {
    await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const s = await client.createSession(spec(env, { shell: { file: '/nonexistent/shell', args: [], kind: 'posix' } }));
    expect(s.state).toBe('exited');
    expect(s.error).toContain('/nonexistent/shell');
    expect(s.pid).toBeNull();
  });

  it('shell exit -> exited with exitCode; attach to an exited session replays read-only; remove cleans up', async () => {
    await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const out = collector(client);
    const states: HostSession[] = [];
    client.on('sessionState', (x) => states.push(x));
    const removed: string[] = [];
    client.on('sessionRemoved', (id) => removed.push(id));
    const s = await client.createSession(spec(env));
    const a = await client.attach(s.id, 100, 30);
    client.write(a.channel, 'echo bye-$((2+3)); exit 3\r');
    await out.waitText(a.channel, 'bye-5');
    const ended = await waitFor(() => states.find((x) => x.state === 'exited'), 8000, 'exited event');
    expect(ended.exitCode).toBe(3);
    expect(ended.endedAt).not.toBeNull();
    expect(ended.activity).toBe('unknown');

    // replay from the buffer, then remove
    const out2 = collector(client);
    const a2 = await client.attach(s.id, 100, 30);
    await out2.waitText(a2.channel, 'bye-5');
    await client.remove(s.id);
    await waitFor(() => removed.includes(s.id), 3000, 'session.removed');
  });

  it('remove: only exited/interrupted sessions; SESSION_LIVE otherwise', async () => {
    await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const removed: string[] = [];
    client.on('sessionRemoved', (id) => removed.push(id));
    const closedChannels: [number, string][] = [];
    client.on('channelClosed', (c, r) => closedChannels.push([c, r]));
    const s = await client.createSession(spec(env));
    const a = await client.attach(s.id, 100, 30);
    await expect(client.remove(s.id)).rejects.toMatchObject({ code: 'SESSION_LIVE' });
    await client.stop(s.id, 'force');
    await waitFor(async () => (await client.listSessions())[0]?.state === 'exited', 8000, 'exited');
    const logPath = join(env.dataDir, `replay/${s.id}.raw`);
    expect(existsSync(logPath)).toBe(true);
    // read-only replay of an exited session; input ignored
    const out = collector(client);
    const a2 = await client.attach(s.id, 80, 24);
    await waitFor(() => out.total(a2.channel) >= 2, 5000, 'replay');
    client.write(a2.channel, 'echo should-not-run\r');
    await sleep(300);
    expect(out.text(a2.channel)).not.toContain('should-not-run');
    await client.remove(s.id);
    await waitFor(() => removed.includes(s.id), 3000, 'session.removed');
    expect(closedChannels.map(([c]) => c)).toEqual(expect.arrayContaining([a.channel, a2.channel]));
    expect(existsSync(logPath)).toBe(false);
    expect(await client.listSessions()).toEqual([]);
    expect(readJson<{ sessions: unknown[] }>(join(env.dataDir, 'sessions.json')).sessions).toEqual([]);
  });

  it('output log: 0600, cap keeps the tail, readLog returns it; persistOutput=false writes nothing', async () => {
    await startTestHost(env, { logBytes: 4096 });
    const client = newClient(env);
    await client.connect();
    const out = collector(client, true);
    const s = await client.createSession(spec(env));
    const a = await client.attach(s.id, 100, 30);
    client.write(a.channel, 'yes abcdefghij | head -c 40000; echo END-$((7*6))\r');
    await out.waitText(a.channel, 'END-42', 15000);
    const logPath = join(env.dataDir, s.logFile!);
    await waitFor(() => readFileSync(logPath, 'latin1').includes('END-42'), 5000, 'log flushed');
    expect(mode(logPath)).toBe(0o600);
    const rec = (await client.listSessions())[0]!;
    await waitFor(() => statSync(logPath).size <= 4096 * 2 + 4096, 5000, 'log capped');
    expect(readLog(env.dataDir, rec).toString('latin1')).toContain('END-42');
    await client.stop(s.id, 'force');
    await env.hosts[0]!.close();
    env.hosts.length = 0;

    const env2 = makeEnv();
    try {
      await startTestHost(env2, { persistOutput: false });
      const c2 = newClient(env2);
      await c2.connect();
      const s2 = await c2.createSession(spec(env2));
      expect(s2.logFile).toBeNull();
      expect(readdirSync(join(env2.dataDir, 'logs'))).toEqual([]);
    } finally {
      await env2.cleanup();
    }
  });

  it('startup reconciliation: corrupt sessions.json is moved aside; old logs are pruned', async () => {
    writeFileSync(join(env.dataDir, 'sessions.json'), '{ not json');
    await startTestHost(env);
    const files = readdirSync(env.dataDir);
    expect(files.some((f) => f.startsWith('sessions.json.corrupt-'))).toBe(true);
    const c = newClient(env);
    await c.connect();
    expect(await c.listSessions()).toEqual([]);
    await c.close();
    await env.hosts[0]!.close();
    env.hosts.length = 0;

    // retention: a finished session whose replay data is 10 days old loses its reference
    const base: HostSession = {
      id: 'old', hostInstanceId: 'x', state: 'exited', activity: 'unknown', title: 't', cwd: env.root, commandPreview: null, shell: '/bin/zsh', pid: null,
      labels: {}, createdAt: new Date().toISOString(), endedAt: new Date().toISOString(), exitCode: 0, error: null, logFile: 'replay/old.raw',
    };
    mkdirSync(join(env.dataDir, 'replay'), { recursive: true });
    mkdirSync(join(env.dataDir, 'logs'), { recursive: true });
    writeFileSync(join(env.dataDir, 'replay/old.raw'), 'hello');
    writeFileSync(join(env.dataDir, 'replay/orphan.raw'), 'x');
    writeFileSync(join(env.dataDir, 'logs/2026-01-01 10-00-00 api.log'), 'readable');
    const old = new Date(Date.now() - 10 * 86_400_000);
    for (const f of ['replay/old.raw', 'replay/orphan.raw', 'logs/2026-01-01 10-00-00 api.log']) utimesSync(join(env.dataDir, f), old, old);
    writeFileSync(join(env.dataDir, 'sessions.json'), JSON.stringify({ schemaVersion: 1, sessions: [base, { ...base, id: 'fresh', logFile: 'replay/fresh.raw' }] }));
    writeFileSync(join(env.dataDir, 'replay/fresh.raw'), 'fresh-log');
    await startTestHost(env);
    const c2 = newClient(env);
    await c2.connect();
    const list = await c2.listSessions();
    expect(list.find((x) => x.id === 'old')?.logFile).toBeNull();
    expect(list.find((x) => x.id === 'fresh')?.logFile).toBe('replay/fresh.raw');
    expect(existsSync(join(env.dataDir, 'replay/old.raw'))).toBe(false);
    expect(existsSync(join(env.dataDir, 'replay/orphan.raw'))).toBe(false);
    // readable logs are the user's history: never pruned
    expect(existsSync(join(env.dataDir, 'logs/2026-01-01 10-00-00 api.log'))).toBe(true);
    // replay of an exited session from a previous Host comes from its log file
    const out = collector(c2);
    const a = await c2.attach('fresh', 80, 24);
    await out.waitText(a.channel, 'fresh-log');
  });

  it('writes one readable log per session, named by local start time and project', async () => {
    await startTestHost(env);
    const c = newClient(env);
    await c.connect();
    const s = await c.createSession(spec(env, { title: 'my-api · dev', command: { type: 'argv', file: 'printf', args: ['\\033[32mRE%sDY\\033[0m\\n', 'A'] } }));
    // The log is readable while the session still runs.
    const live = () => {
      const f = readdirSync(join(env.dataDir, 'logs'))[0];
      return f ? readFileSync(join(env.dataDir, 'logs', f), 'utf8') : '';
    };
    await waitFor(() => /^READY$/m.test(live()), 8000, 'live text log');
    await c.stop(s.id, 'force');
    await waitFor(async () => (await c.listSessions()).find((x) => x.id === s.id)?.state === 'exited', 8000, 'exited');
    const names = readdirSync(join(env.dataDir, 'logs'));
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2} my-api\.log$/);
    const d = new Date(s.createdAt);
    const hh = String(d.getHours()).padStart(2, '0');
    expect(names[0]!.slice(11, 13)).toBe(hh); // local hour, not UTC
    const text = readFileSync(join(env.dataDir, 'logs', names[0]!), 'utf8');
    expect(text).toMatch(/^Project: my-api\nSession: my-api · dev\n/);
    expect(text).toMatch(/Started: \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \(GMT[+-]\d{2}:\d{2}\)/);
    expect(text).toMatch(/\nEnded: .* · exit code \d+\n$/);
    expect(text).not.toContain('\x1b');
    await c.close();
  });

  it('migrates raw logs of older versions out of logs/ and writes their readable log', async () => {
    const id = '0bf5849f-7f82-4f62-a3c6-a54a807270b5';
    mkdirSync(join(env.dataDir, 'logs'), { recursive: true });
    writeFileSync(join(env.dataDir, `logs/${id}.log`), '\x1b[32minfo\x1b[39m: listening\r\n');
    const rec: HostSession = {
      id, hostInstanceId: 'x', state: 'exited', activity: 'unknown', title: 'SampleApp.Api · run', cwd: env.root, commandPreview: 'dotnet run', shell: '/bin/zsh', pid: null,
      labels: {}, createdAt: '2026-11-24T10:18:41.531Z', endedAt: '2026-11-24T10:19:02.248Z', exitCode: 1, error: null, logFile: `logs/${id}.log`,
    };
    writeFileSync(join(env.dataDir, 'sessions.json'), JSON.stringify({ schemaVersion: 1, sessions: [rec] }));
    await startTestHost(env);
    const c = newClient(env);
    await c.connect();
    expect((await c.listSessions())[0]?.logFile).toBe(`replay/${id}.raw`);
    expect(existsSync(join(env.dataDir, `replay/${id}.raw`))).toBe(true);
    const names = readdirSync(join(env.dataDir, 'logs'));
    expect(names).toEqual([expect.stringMatching(/ SampleApp\.Api\.log$/)]);
    const text = readFileSync(join(env.dataDir, 'logs', names[0]!), 'utf8');
    expect(text).toContain('Command: dotnet run\n');
    expect(text).toContain('\ninfo: listening\n');
    expect(text).toMatch(/Ended: .* · exit code 1\n$/);
    await c.close();
  });

  it('single client: a newer connection replaces the older one and its channels are closed', async () => {
    await startTestHost(env);
    const c1 = newClient(env, undefined, 'one');
    await c1.connect();
    const s = await c1.createSession(spec(env));
    const a = await c1.attach(s.id, 80, 24);
    const closed: [number, string][] = [];
    c1.on('channelClosed', (c, r) => closed.push([c, r]));
    let disconnected = 0;
    let reconnected = 0;
    c1.on('disconnected', () => disconnected++);
    c1.on('reconnected', () => reconnected++);
    const c2 = newClient(env, undefined, 'two');
    await c2.connect();
    await waitFor(() => closed.length > 0 && disconnected > 0, 5000, 'old client dropped');
    expect(closed[0]).toEqual([a.channel, 'replaced']);
    await sleep(500);
    expect(reconnected).toBe(0); // the replaced client does not fight back
    expect(c1.connected).toBe(false);
    await c2.ping();
    expect((await c2.listSessions()).length).toBe(1);
  });

  it('host.shutdown: stopSessions=false with live sessions -> SESSION_LIVE; stopSessions=true stops them and exits', async () => {
    let exit: string | null = null;
    const h = await startTestHost(env, { onExit: (r) => (exit = r) });
    const client = newClient(env);
    await client.connect();
    const n = uniqueNum();
    patterns.push(`sleep ${n}`);
    const s = await client.createSession(spec(env, { command: { type: 'argv', file: 'sleep', args: [String(n)] } }));
    await waitFor(async () => (await import('./helpers.js')).pgrep(`sleep ${n}`).length > 0, 8000, 'sleep running');
    await expect(client.shutdown(false)).rejects.toMatchObject({ code: 'SESSION_LIVE' });
    await client.shutdown(true);
    await waitFor(() => exit === 'shutdown', 15_000, 'host exit');
    await h.closed;
    await waitFor(async () => (await import('./helpers.js')).pgrep(`sleep ${n}`).length === 0, 5000, 'sleep gone');
    const rec = readJson<{ sessions: HostSession[] }>(join(env.dataDir, 'sessions.json')).sessions.find((x) => x.id === s.id)!;
    expect(['exited', 'interrupted']).toContain(rec.state);

    // empty host + shutdown(false) is fine
    let exit2: string | null = null;
    await startTestHost(env, { onExit: (r) => (exit2 = r) });
    const c2 = newClient(env);
    await c2.connect();
    await c2.shutdown(false);
    await waitFor(() => exit2 === 'shutdown', 5000, 'second host exit');
  });

  it('activity: busy while a foreground command runs, idle at the prompt', async () => {
    await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const seen: string[] = [];
    client.on('sessionState', (x) => seen.push(x.activity));
    const n = uniqueNum();
    const s = await client.createSession(spec(env, { command: { type: 'argv', file: 'sleep', args: [String(n)] } }));
    patterns.push(`sleep ${n}`);
    await waitFor(() => seen.includes('busy'), 8000, 'busy');
    await client.stop(s.id, 'graceful');
    await waitFor(async () => (await client.listSessions())[0]?.state === 'exited', 8000, 'exited');
    expect(seen).toContain('busy');
    expect(seen.at(-1)).toBe('unknown');
  });

  it('client library: auto-reconnect after a dropped connection; spawnHost is used when no Host runs', async () => {
    let spawned = 0;
    const client = newClient(env, () => {
      spawned++;
      void startTestHost(env);
    });
    await client.connect();
    expect(spawned).toBe(1);
    await client.ping();
    const events: string[] = [];
    client.on('disconnected', () => events.push('disconnected'));
    client.on('reconnected', () => events.push('reconnected'));
    (client as unknown as { socket: { destroy(): void } }).socket.destroy();
    await waitFor(() => events.join() === 'disconnected,reconnected', 8000, 'reconnect');
    await client.ping();
    // dead host (crash): no respawn on drop; ensureConnected() respawns
    env.hosts[0]!.crash();
    await waitFor(() => !client.connected, 3000, 'drop');
    await sleep(600);
    expect(spawned).toBe(1);
    await client.ensureConnected();
    expect(spawned).toBe(2);
    await client.ping();
  });
});
