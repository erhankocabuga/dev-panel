/**
 * The mandatory Host integration scenarios, against real node-pty.
 * The Host runs in-process; "kill -9" (scenario 6) is simulated with the test-only `crash()` hook
 * (see README: child-process launch needs a bundler because workspace imports are .ts with .js specifiers).
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HostSession } from '@devpanel/protocol';
import { HostAlreadyRunningError } from '../src/index.js';
import { HostError, HostIncompatibleError, readSessionsFileOffline } from '../../host-client/src/index.js';
import { collector, killPattern, makeEnv, newClient, pgrep, readJson, sleep, spec, startTestHost, uniqueNum, waitFor, type TestEnv } from './helpers.js';
import { rawConnect } from './raw.js';

describe.skipIf(process.platform === 'win32')('Host integration scenarios', () => {
  let env: TestEnv;
  const patterns: string[] = [];
  beforeEach(() => {
    env = makeEnv();
  });
  afterEach(async () => {
    for (const p of patterns.splice(0)) killPattern(p);
    await env.cleanup();
  });

  it('1. open a session, type echo, read the output', async () => {
    await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const out = collector(client);
    const s = await client.createSession(spec(env));
    expect(s.state).toBe('running');
    expect(s.pid).toBeGreaterThan(0);
    const { channel } = await client.attach(s.id, 100, 30);
    client.write(channel, 'echo hello-$((40+2))\r');
    await out.waitText(channel, 'hello-42');
    expect(out.text(channel).startsWith('\x1bc')).toBe(true); // reset sequence precedes everything
  });

  it('2. disconnect + reconnect: session survives and the buffer is replayed', async () => {
    await startTestHost(env);
    const c1 = newClient(env);
    await c1.connect();
    const out1 = collector(c1);
    const s = await c1.createSession(spec(env));
    const a1 = await c1.attach(s.id, 100, 30);
    c1.write(a1.channel, 'echo marker-$((6*7))\r');
    await out1.waitText(a1.channel, 'marker-42');
    await c1.close();

    const c2 = newClient(env);
    await c2.connect();
    const out2 = collector(c2);
    const list = await c2.listSessions();
    expect(list.find((x) => x.id === s.id)?.state).toBe('running');
    const a2 = await c2.attach(s.id, 100, 30);
    expect(a2.snapshotBytes).toBeGreaterThan(0);
    await out2.waitText(a2.channel, 'marker-42');
    expect(out2.text(a2.channel).startsWith('\x1bc')).toBe(true);
    // still interactive
    c2.write(a2.channel, 'echo again-$((1+1))\r');
    await out2.waitText(a2.channel, 'again-2');
  });

  it('3. Stop on a long-running process leaves no processes in the tree', async () => {
    await startTestHost(env);
    const n = uniqueNum();
    const pat = `sleep ${n}`;
    patterns.push(pat);
    const client = newClient(env);
    await client.connect();
    const s = await client.createSession(spec(env, { command: { type: 'shell', line: `sh -c 'sleep ${n} & sleep ${n + 1}; wait'` } }));
    patterns.push(`sleep ${n + 1}`);
    await waitFor(() => pgrep(pat).length > 0 && pgrep(`sleep ${n + 1}`).length > 0, 10_000, 'sleeps running');
    const t0 = Date.now();
    await client.stop(s.id, 'graceful');
    const ended = await waitFor(async () => (await client.listSessions()).find((x) => x.id === s.id && x.state === 'exited'), 10_000, 'session exited');
    expect(ended.endedAt).not.toBeNull();
    expect(Date.now() - t0).toBeLessThan(7000);
    await waitFor(() => pgrep(pat).length === 0 && pgrep(`sleep ${n + 1}`).length === 0, 5000, 'no leftover processes');
    expect(env.platform.isAlive(s.pid!)).toBe(false);
  });

  it('4. a process ignoring SIGINT: cascade moves on to step 2 / 3 within ~6 s (AC-12)', async () => {
    await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const out = collector(client);
    const states: string[] = [];
    client.on('sessionState', (x) => states.push(x.state));

    // (a) ignores SIGINT only -> step 2 (SIGHUP) ends it
    const tagA = `ign-int-${uniqueNum()}`;
    patterns.push(tagA);
    const sa = await client.createSession(
      spec(env, { command: { type: 'shell', line: `node -e "process.on('SIGINT',()=>{});setInterval(()=>{},1000);console.log('ready-'+'a')" ${tagA}` } }),
    );
    const aa = await client.attach(sa.id, 100, 30);
    await out.waitText(aa.channel, 'ready-a');
    env.platform.calls.length = 0;
    const t0 = Date.now();
    await client.stop(sa.id, 'graceful');
    await waitFor(async () => (await client.listSessions()).find((x) => x.id === sa.id)?.state === 'exited', 10_000, 'A exited');
    const elapsedA = Date.now() - t0;
    expect(elapsedA).toBeGreaterThanOrEqual(2500); // ^C ignored: full step-1 wait
    expect(elapsedA).toBeLessThan(6500);
    expect(env.platform.calls.some((c) => c.mode === 'graceful')).toBe(true);
    expect(states).toContain('stopping');
    await waitFor(() => pgrep(tagA).length === 0, 5000, 'A killed');

    // (b) ignores SIGINT and SIGHUP -> step 3 (SIGKILL) needed
    const tagB = `ign-both-${uniqueNum()}`;
    patterns.push(tagB);
    const sb = await client.createSession(
      spec(env, { command: { type: 'shell', line: `node -e "process.on('SIGINT',()=>{});process.on('SIGHUP',()=>{});setInterval(()=>{},1000);console.log('ready-'+'b')" ${tagB}` } }),
    );
    const ab = await client.attach(sb.id, 100, 30);
    await out.waitText(ab.channel, 'ready-b');
    env.platform.calls.length = 0;
    const t1 = Date.now();
    await client.stop(sb.id, 'graceful');
    await waitFor(async () => (await client.listSessions()).find((x) => x.id === sb.id)?.state === 'exited', 10_000, 'B exited');
    expect(Date.now() - t1).toBeLessThan(7000);
    expect(env.platform.calls.map((c) => c.mode)).toEqual(['graceful', 'force']);
    await waitFor(() => pgrep(tagB).length === 0, 5000, 'B killed by step 3');
  });

  it('5. heavy output with a non-acking client: PTY pauses and memory stays bounded', async () => {
    const host = await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const out = collector(client); // does NOT ack
    const s = await client.createSession(spec(env));
    const { channel } = await client.attach(s.id, 100, 30);
    await waitFor(() => out.total(channel) > 2, 10_000, 'first prompt');
    await sleep(300);
    const rss0 = process.memoryUsage().rss;
    client.write(channel, 'yes | head -c 52428800; echo DONE-$((1+1))\r');

    await waitFor(() => host.inspect().sessions[0]?.paused === true, 15_000, 'PTY paused');
    await sleep(1500); // would balloon here if flow control were broken
    const insp = host.inspect().sessions[0]!;
    expect(insp.paused).toBe(true);
    const unacked = insp.channels[0]!.unacked;
    expect(unacked).toBeLessThan(1024 * 1024 + 512 * 1024);
    expect(out.total(channel)).toBeLessThan(3 * 1024 * 1024);
    expect(process.memoryUsage().rss - rss0).toBeLessThan(150 * 1024 * 1024);

    out.discard();
    // Now behave: ack everything and the 50 MB flows through to the end.
    let seen = 0;
    let tail = '';
    client.on('data', (ch, b) => {
      if (ch !== channel) return;
      seen += b.length;
      tail = (tail + b.toString('latin1')).slice(-1024);
      client.ack(ch, b.length);
    });
    client.ack(channel, out.total(channel));
    await waitFor(() => tail.includes('DONE-2'), 45_000, 'end of heavy output');
    expect(seen).toBeGreaterThan(50 * 1024 * 1024);
    expect(host.inspect().sessions[0]!.paused).toBe(false);
    expect(host.inspect().sessions[0]!.ringBytes).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it('6. hard-killed Host: the next Host marks the old sessions interrupted', async () => {
    const hostA = await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const s = await client.createSession(spec(env, { command: { type: 'argv', file: 'sleep', args: ['1000'] } }));
    const stopped = await client.createSession(spec(env, { title: 'quick' }));
    await client.stop(stopped.id, 'force');
    await waitFor(async () => (await client.listSessions()).find((x) => x.id === stopped.id)?.state === 'exited', 8000, 'quick exited');

    hostA.crash();
    await client.close();
    const onDisk = readJson<{ sessions: HostSession[] }>(join(env.dataDir, 'sessions.json'));
    expect(onDisk.sessions.find((x) => x.id === s.id)?.state).toBe('running'); // crash did not tidy up
    // with no Host, the offline reader already shows the truth
    const offline = readSessionsFileOffline(env.dataDir);
    expect(offline.find((x) => x.id === s.id)?.state).toBe('interrupted');
    expect(offline.find((x) => x.id === stopped.id)?.state).toBe('exited');

    const hostB = await startTestHost(env);
    const c2 = newClient(env);
    await c2.connect();
    const list = await c2.listSessions();
    const after = list.find((x) => x.id === s.id)!;
    expect(after.state).toBe('interrupted');
    expect(after.endedAt).not.toBeNull();
    expect(after.hostInstanceId).not.toBe(hostB.instanceId); // record keeps its original owner
    expect(list.find((x) => x.id === stopped.id)?.state).toBe('exited');
    const saved = readJson<{ sessions: HostSession[] }>(join(env.dataDir, 'sessions.json'));
    expect(saved.sessions.find((x) => x.id === s.id)?.state).toBe('interrupted');
  });

  it('6b. a stale socket file left by a SIGKILLed process is cleaned up', async () => {
    const child = spawn(process.execPath, ['-e', `require('net').createServer().listen(${JSON.stringify(env.endpoint)},()=>console.log('up'))`], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((r) => child.stdout.once('data', () => r()));
    child.kill('SIGKILL');
    await new Promise((r) => child.once('exit', r));
    expect(existsSync(env.endpoint)).toBe(true);
    await startTestHost(env);
    const c = newClient(env);
    await c.connect();
    await c.ping();
  });

  it('7. two Hosts on one endpoint: only one survives', async () => {
    const dir2 = env.dataDir + '-2';
    const results = await Promise.allSettled([startTestHost(env), startTestHost({ ...env, dataDir: dir2 } as TestEnv)]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad[0]!.reason).toBeInstanceOf(HostAlreadyRunningError);
    // and a later attempt is refused too, leaving the first untouched
    await expect(startTestHost(env)).rejects.toBeInstanceOf(HostAlreadyRunningError);
    const c = newClient(env);
    await c.connect();
    await c.ping();
  });

  it('8. wrong token is rejected (AUTH_FAILED) and the connection closed', async () => {
    await startTestHost(env);
    const raw = await rawConnect(env);
    raw.hello('0'.repeat(64));
    const err = await raw.waitControl('error');
    expect(err.code).toBe('AUTH_FAILED');
    await raw.waitClosed();

    // a length-mismatched token must not crash anything
    const raw2 = await rawConnect(env);
    raw2.hello('short');
    expect((await raw2.waitControl('error')).code).toBe('AUTH_FAILED');

    // client library: tampered token file -> HostError AUTH_FAILED
    const good = readFileSync(join(env.dataDir, 'token'), 'utf8');
    writeFileSync(join(env.dataDir, 'token'), 'f'.repeat(64));
    const c = newClient(env);
    await expect(c.connect()).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    await expect(c.connect()).rejects.toBeInstanceOf(HostError);
    writeFileSync(join(env.dataDir, 'token'), good);
    await newClient(env).connect();
  });

  it('9. resize is visible to the shell (stty size)', async () => {
    await startTestHost(env);
    const client = newClient(env);
    await client.connect();
    const out = collector(client);
    const s = await client.createSession(spec(env));
    const { channel } = await client.attach(s.id, 100, 30);
    const expectSize = async (rows: number, cols: number): Promise<void> => {
      await waitFor(
        () => {
          client.write(channel, 'stty size\r');
          return sleep(250).then(() => new RegExp(`(^|\\n)${rows} ${cols}\\r?\\n`).test(out.text(channel)));
        },
        10_000,
        `stty size ${rows} ${cols}; got ${JSON.stringify(out.text(channel).slice(-200))}`,
        0,
      );
    };
    await expectSize(30, 100);
    await client.resize(s.id, 120, 40);
    await expectSize(40, 120);
  });

  it('10. idle exit: no live sessions and no client -> Host exits by itself', async () => {
    let exitReason: string | null = null;
    const host = await startTestHost(env, { idleExitMs: 400, onExit: (r) => (exitReason = r) });
    // a connected client keeps it alive
    const client = newClient(env);
    await client.connect();
    await sleep(1200);
    expect(exitReason).toBeNull();
    // a live session without any client keeps it alive too
    const s = await client.createSession(spec(env));
    await client.close();
    await sleep(1200);
    expect(exitReason).toBeNull();
    // session ends, nobody connected -> exit
    const c2 = newClient(env);
    await c2.connect();
    await c2.stop(s.id, 'force');
    await waitFor(async () => (await c2.listSessions())[0]?.state === 'exited', 8000, 'exited');
    await c2.close();
    await waitFor(() => exitReason === 'idle', 5000, 'idle exit');
    await host.closed;
    expect(existsSync(env.endpoint)).toBe(false);
  });
});

// keep imports used in some configurations
void HostIncompatibleError;
