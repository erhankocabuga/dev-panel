#!/usr/bin/env node
// End-to-end smoke test against the real built app (macOS/Linux shells).
// Drives the renderer's `window.dl` API through the Chrome DevTools Protocol, with an
// isolated home directory (DEVPANEL_HOME) so no real user data is touched.
//
//   pnpm build && node e2e/smoke.mjs
//
// Against a packaged app (dev-only hooks are off there, so the checks that need them are skipped;
// HOME points at the temporary directory instead of DEVPANEL_HOME):
//
//   E2E_APP="apps/desktop/release/mac-arm64/Dev Panel.app/Contents/MacOS/Dev Panel" node e2e/smoke.mjs
//
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(repo, 'apps/desktop');
const electron = createRequire(join(appDir, 'package.json'))('electron');
const PORT = 9333;

const home = mkdtempSync(join(tmpdir(), 'dl-e2e-'));
const root = join(home, 'Projects');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
  if (!ok) failures++;
};

function makeFixtures() {
  mkdirSync(root, { recursive: true });
  // Node (pnpm) project with a dev server that keeps running.
  const ui = join(root, 'tt-ui-lmp');
  mkdirSync(ui);
  writeFileSync(join(ui, 'package.json'), JSON.stringify({ name: 'tt-ui-lmp', scripts: { dev: 'node server.js', build: 'echo build' }, dependencies: { next: '15.0.0' } }, null, 2));
  writeFileSync(join(ui, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
  writeFileSync(join(ui, 'server.js'), "let n=0;console.log('\\x1b[32mSERVER_READY\\x1b[0m');setInterval(()=>console.log('tick '+(++n)),500);\n");
  // .NET solution with two runnable projects (AC-7) — reuse the adapter fixture.
  cpSync(join(repo, 'packages/adapters/dotnet/fixtures/sln-two-runnables'), join(root, 'tt-api-lmp'), { recursive: true });
  // Python (Django) project.
  const py = join(root, 'py-svc');
  mkdirSync(py);
  writeFileSync(join(py, 'manage.py'), 'print("django")\n');
  writeFileSync(join(py, 'requirements.txt'), 'Django==5.1\n');
  // Unrecognized folder.
  mkdirSync(join(root, 'notes'));
  writeFileSync(join(root, 'notes', 'README.md'), '# notes\n');
}

const packaged = process.env.E2E_APP ?? null;

function launch(extraEnv = {}) {
  const [cmd, args, envHome] = packaged ? [packaged, [`--remote-debugging-port=${PORT}`], { HOME: home }] : [electron, [appDir, `--remote-debugging-port=${PORT}`], { DEVPANEL_HOME: home }];
  const child = spawn(cmd, args, {
    env: { ...process.env, ...envHome, DEVPANEL_E2E_NO_OPEN: '1', ELECTRON_ENABLE_LOGGING: '0', ...extraEnv },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.on('data', (d) => process.env.E2E_VERBOSE && process.stderr.write(d));
  return child;
}

async function connect() {
  for (let i = 0; i < 100; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = targets.find((t) => t.type === 'page');
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
        let id = 0;
        const pending = new Map();
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
          }
        };
        const send = (method, params = {}) =>
          new Promise((r) => {
            const mid = ++id;
            pending.set(mid, r);
            ws.send(JSON.stringify({ id: mid, method, params }));
          });
        const evaluate = async (expr) => {
          const res = await send('Runtime.evaluate', { expression: `(async () => { try { ${expr} } catch (e) { throw new Error(JSON.stringify(e)) } })()`, awaitPromise: true, returnByValue: true });
          if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails.exception?.value ?? res.result.exceptionDetails.text));
          return res.result?.result?.value;
        };
        // Wait until the preload API is there.
        for (let k = 0; k < 50 && !(await evaluate('return !!window.dl')); k++) await sleep(100);
        return { evaluate, send, close: () => ws.close() };
      }
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  throw new Error('could not connect to Electron via CDP');
}

async function waitFor(fn, timeoutMs, label) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout: ${label}`);
    await sleep(200);
  }
}

// Collects terminal output for a session in the page (attach → onData) and returns it as text.
const attachSnippet = (sid) => `
  window.__out = window.__out || {};
  window.__out[${JSON.stringify(sid)}] = '';
  const ch = await window.dl.sessions.attach(${JSON.stringify(sid)}, { cols: 100, rows: 30 });
  ch.onData((b) => { window.__out[${JSON.stringify(sid)}] += new TextDecoder().decode(b); ch.ack(b.length); });
  window.__ch = ch;
  return true;`;

async function quitApp(app, cdp, proc) {
  const exited = new Promise((r) => proc.once('exit', r));
  // Browser.close makes Electron quit through the normal before-quit path; its reply may never arrive.
  void cdp.send('Browser.close').catch(() => {});
  await Promise.race([exited, sleep(8000)]);
  cdp.close();
  if (proc.exitCode === null) proc.kill('SIGKILL');
}

makeFixtures();
// The first launch poses as an older build, so its Host is outdated for the relaunch below (AC-13).
let proc = launch({ DEVPANEL_E2E_HOST_BUILD: '0.0.0+e2e-old' });
try {
  let cdp = await connect();
  check('AC-19 renderer has no require/process', (await cdp.evaluate("return typeof require === 'undefined' && typeof process === 'undefined' && typeof window.dl === 'object'")) === true);
  // The renderer has no clipboard permission; terminal copy/paste goes through main. The user's clipboard is restored.
  const clip = await cdp.evaluate("const prev = await window.dl.app.clipboardRead(); await window.dl.app.clipboardWrite('devpanel-e2e-copy'); const got = await window.dl.app.clipboardRead(); await window.dl.app.clipboardWrite(prev); return got");
  check('terminal clipboard round-trips through main', clip === 'devpanel-e2e-copy', String(clip));
  // Fresh install: the welcome screen, no projects folder yet.
  const welcomeTitle = await waitFor(() => cdp.evaluate("return document.querySelector('#welcome-title')?.textContent ?? null"), 8000, 'welcome screen');
  check('first run shows the welcome screen', /^Welcome to Dev Panel$/.test(welcomeTitle), welcomeTitle);
  const firstTheme = await cdp.evaluate('return document.documentElement.dataset.theme ?? null');
  check('first run starts in the light theme', firstTheme === 'light', String(firstTheme));
  check('first run has no projects folder', (await cdp.evaluate('return (await window.dl.settings.get()).roots.length')) === 0);
  // Nothing is scanned until the welcome screen is done (macOS would ask for folder access).
  await cdp.evaluate("await window.dl.settings.update({ roots: [" + JSON.stringify(root) + "], sessions: { onQuit: 'keepRunning', quitNoticeShown: true } }); await window.dl.folders.rescan(); return true");
  check('no scan before the welcome screen is done', (await cdp.evaluate('return (await window.dl.folders.list()).length')) === 0);
  // Completing it starts the scan by itself.
  await cdp.evaluate("await window.dl.settings.update({ ui: { welcomed: true } }); return true");
  const folders = await waitFor(() => cdp.evaluate('const f = await window.dl.folders.list(); return f.length >= 4 ? f : null'), 10000, 'folders');
  const by = Object.fromEntries(folders.map((f) => [f.name, f]));
  check('AC-1 node detected', by['tt-ui-lmp']?.primary?.runtime === 'node');
  check('AC-1 dotnet detected + solution', by['tt-api-lmp']?.primary?.runtime === 'dotnet' && by['tt-api-lmp']?.hasSolution === true);
  check('AC-1 python detected', by['py-svc']?.primary?.runtime === 'python');
  check('AC-1 unrecognized folder flagged', by['notes']?.recognized === false);
  {
    const notes = JSON.stringify(by['notes'].id);
    await cdp.evaluate(`await window.dl.folders.setHidden(${notes}, true); return true`);
    const hidden = await cdp.evaluate(`return (await window.dl.folders.list()).find((f) => f.id === ${notes})?.hidden ?? 'missing'`);
    check('FR-D10 hidden folder stays listed (flagged) so it can be unhidden', hidden === true, String(hidden));
    await cdp.evaluate(`await window.dl.folders.setHidden(${notes}, false); return true`);
  }

  // Git menu: a repository is read through the app; a plain folder is reported as not a repository.
  {
    const notes = by['notes'];
    const g = (...args) => execFileSync('git', args, { cwd: notes.path, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 'E2E', GIT_AUTHOR_EMAIL: 'e2e@example.com', GIT_COMMITTER_NAME: 'E2E', GIT_COMMITTER_EMAIL: 'e2e@example.com' } });
    g('init', '-b', 'main');
    g('add', '-A');
    g('commit', '-m', 'e2e first');
    g('remote', 'add', 'origin', 'git@github.com:example/notes.git');
    writeFileSync(join(notes.path, 'e2e-new.txt'), 'x');
    const id = JSON.stringify(notes.id);
    const info = await cdp.evaluate(`return await window.dl.git.info(${id})`);
    check('git: branch, changes and web address are read', info.isRepo && info.branch === 'main' && info.changes.some((c) => c.path === 'e2e-new.txt') && info.webUrl === 'https://github.com/example/notes', JSON.stringify(info));
    const made = await cdp.evaluate(`return await window.dl.git.createBranch(${id}, 'feature/E2E-1-test', 'main')`);
    const after = await cdp.evaluate(`return await window.dl.git.info(${id})`);
    check('git: create branch switches to it', after.branch === 'feature/E2E-1-test', made);
    const committed = await cdp.evaluate(`return await window.dl.git.commit(${id}, 'e2e commit', null)`);
    const log = await cdp.evaluate(`return await window.dl.git.history(${id})`);
    check('git: commit and history', log[0]?.subject === 'e2e commit' && log[0].hash.length === 11 && log.length === 2, committed);
    const plain = await cdp.evaluate(`return await window.dl.git.info(${JSON.stringify(by['tt-ui-lmp'].id)})`);
    check('git: a plain folder is not a repository', plain.isRepo === false && plain.reason === 'not-repo', JSON.stringify(plain));
    const plainId = JSON.stringify(by['tt-ui-lmp'].id);
    const badges = await cdp.evaluate(`return await window.dl.git.branches([${id}, ${plainId}])`);
    check('git: branch badges for the list', badges[notes.id] === 'feature/E2E-1-test' && badges[by['tt-ui-lmp'].id] === null, JSON.stringify(badges));
  }

  const shot = async (name) => {
    if (!process.env.E2E_SCREENSHOTS) return;
    await sleep(600);
    const res = await cdp.send('Page.captureScreenshot', { format: 'png' });
    mkdirSync(process.env.E2E_SCREENSHOTS, { recursive: true });
    writeFileSync(join(process.env.E2E_SCREENSHOTS, `${name}.png`), Buffer.from(res.result.data, 'base64'));
  };
  await shot('01-projects');

  const ui = by['tt-ui-lmp'].id;
  const first = await cdp.evaluate(`return await window.dl.sessions.run({ folderId: ${JSON.stringify(ui)} })`);
  check('AC-5 first run needs approval', first?.kind === 'needsApproval', first?.kind);
  check('AC-5 preview shows command + script body', first?.preview?.commandLine === 'pnpm run dev' && /node server\.js/.test(first?.preview?.provenance?.detail ?? ''), first?.preview?.commandLine);
  const started = await cdp.evaluate(`return await window.dl.sessions.approve({ approvalToken: ${JSON.stringify(first.approvalToken)}, remember: true })`);
  check('approve starts a session', started?.kind === 'started', started?.kind);
  const sid = started.session.id;
  await cdp.evaluate(attachSnippet(sid));
  await waitFor(() => cdp.evaluate(`return /SERVER_READY/.test(window.__out[${JSON.stringify(sid)}])`), 15000, 'server output');
  check('AC-10 terminal streams command output', true);
  await cdp.evaluate("window.__ch.write('echo TYPED_$((20+22))\\r'); return true");
  // The dev server owns the foreground; typed input still reaches the PTY (echoed by the line discipline).
  await waitFor(() => cdp.evaluate(`return /TYPED_/.test(window.__out[${JSON.stringify(sid)}])`), 5000, 'typed input echo');
  check('AC-10 keyboard input reaches the PTY', true);
  // The Host writes a readable log per session to <hostData>/logs: "<local time> <project>.log".
  await sleep(700); // text log flushes every 500 ms
  if (!packaged) await cdp.evaluate('await window.dl.settings.openSessionLogsFolder(); return true'); // packaged: would open Finder
  {
    const logDir = join(home, 'Library/Application Support/DevPanel/host/logs');
    const files = existsSync(logDir) ? readdirSync(logDir).filter((f) => f.endsWith('.log')) : [];
    const mine = files.find((f) => / tt-ui-lmp\.log$/.test(f));
    const text = mine ? readFileSync(join(logDir, mine), 'utf8') : '';
    check('terminal log: one readable file per session, named by local time + project', /^\d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2} tt-ui-lmp\.log$/.test(mine ?? '') && /SERVER_READY/.test(text) && !/\x1b/.test(text), files.join(', ') || 'no files');
  }
  // Detach the test channel so the UI's own terminal view can attach, then show it.
  await cdp.evaluate('window.__ch.close(); return true');
  await cdp.evaluate(`await window.dl.sessions.run({ folderId: ${JSON.stringify(ui)} }); return true`);
  await shot('02-terminals');

  const second = await cdp.evaluate(`return await window.dl.sessions.run({ folderId: ${JSON.stringify(ui)} })`);
  check('AC-5/AC-11 second run focuses existing tab without asking', second?.kind === 'focused' && second.session.id === sid, second?.kind);

  const api = by['tt-api-lmp'].id;
  const choice = await cdp.evaluate(`return await window.dl.sessions.run({ folderId: ${JSON.stringify(api)} })`);
  check('AC-7 two runnables → choice dialog', choice?.kind === 'needsChoice' && choice.candidates.length >= 2, choice?.kind);

  // AC-13: quit the launcher, the session keeps running, relaunch reattaches with the buffer.
  await quitApp(null, cdp, proc);
  await sleep(1500);
  proc = launch();
  cdp = await connect();
  const after = await waitFor(() => cdp.evaluate(`const s = await window.dl.sessions.list(); return s.find(x => x.id === ${JSON.stringify(sid)}) ?? null`), 10000, 'session after relaunch');
  check('AC-13 session survives launcher restart', after.state === 'running', after.state);
  await cdp.evaluate(attachSnippet(sid));
  await waitFor(() => cdp.evaluate(`return /SERVER_READY/.test(window.__out[${JSON.stringify(sid)}])`), 8000, 'snapshot');
  const ticksBefore = await cdp.evaluate(`return (window.__out[${JSON.stringify(sid)}].match(/tick \\d+/g) || []).length`);
  await sleep(1500);
  const ticksAfter = await cdp.evaluate(`return (window.__out[${JSON.stringify(sid)}].match(/tick \\d+/g) || []).length`);
  check('AC-13 snapshot restored and new output flows', ticksAfter > ticksBefore, `${ticksBefore} → ${ticksAfter}`);

  // AI CLIs found on this machine can be opened in a project (a fixed program: no approval).
  {
    const clis = await cdp.evaluate('return await window.dl.clis.list()');
    check('installed AI CLIs are listed', Array.isArray(clis) && clis.every((c) => ['claude', 'antigravity', 'copilot'].includes(c.id)), JSON.stringify(clis));
    if (clis.length > 0) {
      const s = await cdp.evaluate(`return await window.dl.sessions.openCli(${JSON.stringify(ui)}, ${JSON.stringify(clis[0].id)})`);
      check(`Open with ${clis[0].name} CLI starts a terminal in the project`, s?.state === 'running' && s.title.endsWith(`· ${clis[0].name}`), s?.title);
      await cdp.evaluate(`await window.dl.sessions.stop(${JSON.stringify(s.id)}); return true`);
      await waitFor(() => cdp.evaluate(`return (await window.dl.sessions.list()).find((x) => x.id === ${JSON.stringify(s.id)})?.state === 'exited'`), 8000, 'cli session stopped');
      await cdp.evaluate(`await window.dl.sessions.remove(${JSON.stringify(s.id)}); return true`);
    }
  }

  // AC-12: stop ends the session within 6 s.
  const t0 = Date.now();
  await cdp.evaluate(`await window.dl.sessions.stop(${JSON.stringify(sid)}); return true`);
  await waitFor(() => cdp.evaluate(`const s = await window.dl.sessions.list(); return s.find(x => x.id === ${JSON.stringify(sid)})?.state === 'exited'`), 7000, 'stopped');
  check('AC-12 stop ends session within 6 s', Date.now() - t0 < 6000, `${Date.now() - t0} ms`);

  // The relaunched app kept the older Host while a session ran in it; once none runs, it is replaced.
  if (!packaged) {
    const hostJson = join(home, 'Library/Application Support/DevPanel/host/host.json');
    const info = await waitFor(() => {
      // host.json is briefly missing (or half-written) while one Host shuts down and the next starts.
      let j;
      try {
        j = JSON.parse(readFileSync(hostJson, 'utf8'));
      } catch {
        return null;
      }
      return j.appVersion !== '0.0.0+e2e-old' ? j : null;
    }, 10000, 'host replaced');
    check('outdated Host replaced once no session runs', /^\d+\.\d+\.\d+\+[0-9a-f]{12}$/.test(info.appVersion), info.appVersion);
    const kept = await cdp.evaluate(`return (await window.dl.sessions.list()).some((s) => s.id === ${JSON.stringify(sid)})`);
    check('sessions journal survives the Host replacement', kept === true);
  }

  // Clear all projects: list empties, root is unset, a rescan brings nothing back.
  await cdp.evaluate('await window.dl.folders.clearAll(); return true');
  await cdp.evaluate('await window.dl.folders.rescan(); return true');
  const cleared = await cdp.evaluate('return { n: (await window.dl.folders.list()).length, roots: (await window.dl.settings.get()).roots }');
  check('clear all: no projects and no root after rescan', cleared.n === 0 && cleared.roots.length === 0, JSON.stringify(cleared));

  // Clean up: stop everything and the host on quit.
  await cdp.evaluate("await window.dl.settings.update({ sessions: { onQuit: 'stopAll' } }); return true");
  await quitApp(null, cdp, proc);
} catch (e) {
  failures++;
  console.error('ERROR', e);
  try {
    proc.kill('SIGKILL');
  } catch {
    /* ignore */
  }
} finally {
  // Make sure no Host from this run is left behind.
  try {
    const hostJson = join(home, 'Library/Application Support/DevPanel/host/host.json');
    const { pid } = JSON.parse(readFileSync(hostJson, 'utf8'));
    await sleep(500);
    try {
      process.kill(pid, 0);
      process.kill(pid, 'SIGTERM');
      console.log(`note: host ${pid} was still running and has been terminated`);
    } catch {
      /* already gone */
    }
  } catch {
    /* no host */
  }
  if (!process.env.E2E_KEEP) rmSync(home, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
