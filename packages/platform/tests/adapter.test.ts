import { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { BRAND } from '@devpanel/shared';
import {
  EDITORS,
  collectDescendants,
  editorById,
  editorSupportedOn,
  createPlatformAdapter,
  fallbackLoginEnv,
  makeWhich,
  parseEnvNul,
  parsePsTable,
  sanitizeEnv,
  type ExecFn,
  type FsImpl,
  type PlatformOptions,
} from '../src/index.js';

function fakeFs(files: string[] = [], dirs: Record<string, string[]> = {}) {
  const calls: string[] = [];
  const set = new Set(files);
  const fs: FsImpl = {
    exists: (p) => set.has(p),
    readdir: (p) => dirs[p] ?? [],
    mkdir: (p, m) => void calls.push(`mkdir ${p} ${m.toString(8)}`),
    chmod: (p, m) => void calls.push(`chmod ${p} ${m.toString(8)}`),
  };
  return { fs, calls };
}

const noExec: ExecFn = async () => {
  throw new Error('exec not expected');
};

const settings = (darwin: string | null, win32: string | null) => ({ shell: { darwin, win32 } });

function mac(extra: PlatformOptions = {}) {
  return createPlatformAdapter({
    platform: 'darwin',
    env: { SHELL: '/bin/fish', PATH: '/usr/bin' },
    homedir: '/Users/u',
    tmpdir: '/var/folders/x/T',
    uid: 501,
    exec: noExec,
    ...extra,
  });
}
function win(extra: PlatformOptions = {}) {
  return createPlatformAdapter({
    platform: 'win32',
    env: {
      APPDATA: 'C:\\Users\\u\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
      USERPROFILE: 'C:\\Users\\u',
      USERNAME: 'U',
      USERDOMAIN: 'PC',
      ProgramFiles: 'C:\\Program Files',
      PATH: 'C:\\bin;C:\\tools',
    },
    homedir: 'C:\\Users\\u',
    tmpdir: 'C:\\Temp',
    exec: noExec,
    ...extra,
  });
}

describe('paths', () => {
  it('darwin', () => {
    const a = mac();
    const ud = `/Users/u/Library/Application Support/${BRAND.dataDirName}`;
    expect(a.paths.userData()).toBe(ud);
    expect(a.paths.hostData()).toBe(`${ud}/host`);
    expect(a.paths.temp()).toBe(`/var/folders/x/T/${BRAND.ipcPrefix}`);
  });
  it('win32', () => {
    const a = win();
    expect(a.paths.userData()).toBe(`C:\\Users\\u\\AppData\\Roaming\\${BRAND.dataDirName}`);
    expect(a.paths.hostData()).toBe(`C:\\Users\\u\\AppData\\Local\\${BRAND.dataDirName}\\host`);
    expect(a.paths.temp()).toBe(`C:\\Temp\\${BRAND.ipcPrefix}`);
  });
});

describe('ipc', () => {
  it('darwin endpoint + secure', async () => {
    const { fs, calls } = fakeFs();
    const a = mac({ fsImpl: fs });
    expect(a.ipc.endpoint()).toBe(`/Users/u/Library/Application Support/${BRAND.dataDirName}/host/host.sock`);
    await a.ipc.secureEndpoint();
    expect(calls).toEqual([
      `mkdir /Users/u/Library/Application Support/${BRAND.dataDirName}/host 700`,
      `chmod /Users/u/Library/Application Support/${BRAND.dataDirName}/host 700`,
    ]);
  });
  it('darwin falls back to tmp when the socket path is too long', async () => {
    const { fs, calls } = fakeFs();
    const a = mac({ fsImpl: fs, homedir: '/Users/' + 'x'.repeat(80) });
    const ep = a.ipc.endpoint();
    expect(ep).toMatch(new RegExp(`^/var/folders/x/T/${BRAND.ipcPrefix}-501/host-[0-9a-f]{12}\\.sock$`));
    const other = mac({ fsImpl: fs, homedir: "/Users/" + "y".repeat(80) }).ipc.endpoint();
    expect(other).not.toBe(ep);
    await a.ipc.secureEndpoint();
    expect(calls.some((c) => c === `chmod /var/folders/x/T/${BRAND.ipcPrefix}-501 700`)).toBe(true);
    expect(calls.filter((c) => c.startsWith('mkdir'))).toHaveLength(2);
  });
  it('win32 pipe name is stable and per-user', () => {
    const a = win();
    const ep = a.ipc.endpoint();
    expect(ep).toMatch(new RegExp(`^\\\\\\\\\\.\\\\pipe\\\\${BRAND.ipcPrefix}-[0-9a-f]{16}$`));
    expect(win().ipc.endpoint()).toBe(ep);
    expect(win({ env: { USERNAME: 'other', USERDOMAIN: 'PC' } }).ipc.endpoint()).not.toBe(ep);
  });
  it('win32 secureEndpoint only mkdirs', async () => {
    const { fs, calls } = fakeFs();
    await win({ fsImpl: fs }).ipc.secureEndpoint();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^mkdir /);
  });
});

describe('shell.resolveDefault', () => {
  it('darwin', () => {
    expect(mac().shell.resolveDefault(settings(null, null))).toEqual({ file: '/bin/fish', args: ['-l', '-i'], kind: 'posix' });
    expect(mac().shell.resolveDefault(settings('/opt/homebrew/bin/pwsh', null)).kind).toBe('posix');
    expect(mac({ env: {} }).shell.resolveDefault(settings(null, null)).file).toBe('/bin/zsh');
  });
  it('win32 auto prefers pwsh, then powershell', () => {
    const a = win({ which: (n) => (n === 'pwsh.exe' ? 'C:\\bin\\pwsh.exe' : null) });
    expect(a.shell.resolveDefault(settings(null, null))).toEqual({ file: 'C:\\bin\\pwsh.exe', args: ['-NoLogo'], kind: 'pwsh' });
    const b = win({ which: (n) => (n === 'powershell.exe' ? 'C:\\ps\\powershell.exe' : null) });
    expect(b.shell.resolveDefault(settings(null, 'auto'))).toEqual({ file: 'C:\\ps\\powershell.exe', args: ['-NoLogo'], kind: 'powershell' });
  });
  it('win32 explicit choices', () => {
    const a = win({ which: () => null, env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe', ProgramFiles: 'C:\\Program Files' } });
    expect(a.shell.resolveDefault(settings(null, 'cmd'))).toEqual({ file: 'C:\\Windows\\System32\\cmd.exe', args: [], kind: 'cmd' });
    expect(a.shell.resolveDefault(settings(null, 'powershell')).kind).toBe('powershell');
    expect(a.shell.resolveDefault(settings(null, 'pwsh')).kind).toBe('pwsh');
    const gb = a.shell.resolveDefault(settings(null, 'gitbash'));
    expect(gb).toEqual({ file: 'C:\\Program Files\\Git\\bin\\bash.exe', args: ['--login', '-i'], kind: 'posix' });
    expect(a.shell.resolveDefault(settings(null, 'D:\\tools\\nu.exe')).kind).toBe('pwsh');
    expect(a.shell.resolveDefault(settings(null, 'D:\\git\\bin\\bash.exe')).kind).toBe('posix');
    expect(a.shell.resolveDefault(settings(null, 'D:\\x\\cmd.exe')).kind).toBe('cmd');
  });
  it('dialect follows kind', () => {
    expect(mac().shell.dialect({ kind: 'cmd' }).kind).toBe('cmd');
  });
});

describe('which', () => {
  it('honours PATH and PATHEXT on win32', () => {
    const { fs } = fakeFs(['C:\\tools\\npm.CMD', 'C:\\bin\\code.exe']);
    const which = makeWhich({ Path: 'C:\\bin;C:\\tools', PATHEXT: '.EXE;.CMD' }, fs, 'win32');
    expect(which('npm')).toBe('C:\\tools\\npm.CMD');
    expect(which('code.exe')).toBe('C:\\bin\\code.exe');
    expect(which('nope')).toBeNull();
  });
  it('posix', () => {
    const { fs } = fakeFs(['/opt/bin/code']);
    expect(makeWhich({ PATH: '/usr/bin:/opt/bin' }, fs, 'darwin')('code')).toBe('/opt/bin/code');
  });
});

describe('process', () => {
  it('sanitizeEnv', () => {
    const out = sanitizeEnv({
      ELECTRON_RUN_AS_NODE: '1', electron_x: '1', NODE_OPTIONS: '--x', NODE_CHANNEL_FD: '3',
      CHROME_DESKTOP: 'a', NODE_ENV: 'development', npm_config_x: '1', PATH: '/bin', U: undefined,
    });
    expect(out).toEqual({ NODE_ENV: 'development', npm_config_x: '1', PATH: '/bin' });
  });
  it('sanitizeEnv drops the identity of the launching terminal', () => {
    const out = sanitizeEnv({
      TERM_PROGRAM: 'Apple_Terminal', TERM_PROGRAM_VERSION: '455', TERM_SESSION_ID: 'abc', ITERM_SESSION_ID: 'w0',
      LC_TERMINAL: 'iTerm2', VSCODE_GIT_IPC_HANDLE: '/tmp/x', WT_SESSION: 'g', TERM: 'xterm-256color', LANG: 'en_US.UTF-8',
    });
    expect(out).toEqual({ TERM: 'xterm-256color', LANG: 'en_US.UTF-8' });
  });
  it('isAlive: EPERM is alive, ESRCH is not', () => {
    const kill = vi.fn((pid: number) => {
      if (pid === 1) throw Object.assign(new Error('x'), { code: 'EPERM' });
      if (pid === 2) throw Object.assign(new Error('x'), { code: 'ESRCH' });
    });
    const a = mac({ kill });
    expect(a.process.isAlive(1)).toBe(true);
    expect(a.process.isAlive(2)).toBe(false);
    expect(a.process.isAlive(3)).toBe(true);
    expect(a.process.isAlive(0)).toBe(false);
  });
  it('isAlive on this process (real)', () => {
    expect(createPlatformAdapter().process.isAlive(process.pid)).toBe(true);
  });
  it('parses ps and collects descendants', () => {
    const t = parsePsTable('  1 0\n 100 1\n 101 100\n 102 101\n 200 1\ngarbage\n');
    expect(collectDescendants(t, 100).sort()).toEqual([101, 102]);
  });
  it('darwin graceful: HUP then wait then KILL survivors', async () => {
    const alive = new Set([100, 101]);
    const sent: string[] = [];
    const kill = (pid: number, sig: NodeJS.Signals | number) => {
      if (sig === 0) {
        if (!alive.has(Math.abs(pid))) throw Object.assign(new Error(), { code: 'ESRCH' });
        return;
      }
      sent.push(`${pid}:${String(sig)}`);
      if (sig === 'SIGKILL') alive.delete(Math.abs(pid));
    };
    const exec: ExecFn = async () => ({ stdout: '100 1\n101 100\n', stderr: '' });
    const a = mac({ kill, exec, sleep: async () => {} });
    await a.process.killTree(100, 'graceful');
    expect(sent).toContain('-100:SIGHUP');
    expect(sent).toContain('-100:SIGKILL');
    expect(sent).toContain('101:SIGKILL');
    expect(sent.indexOf('-100:SIGHUP')).toBeLessThan(sent.indexOf('-100:SIGKILL'));
  });
  it('darwin graceful: no KILL when HUP is enough', async () => {
    const alive = new Set([100]);
    const sent: string[] = [];
    const kill = (pid: number, sig: NodeJS.Signals | number) => {
      if (sig === 0) {
        if (!alive.has(pid)) throw Object.assign(new Error(), { code: 'ESRCH' });
        return;
      }
      sent.push(String(sig));
      alive.clear();
    };
    const a = mac({ kill, exec: async () => ({ stdout: '100 1\n', stderr: '' }), sleep: async () => {} });
    await a.process.killTree(100, 'graceful');
    expect(sent).toEqual(['SIGHUP']);
  });
  it('darwin force: SIGKILL only; refuses pid <= 1', async () => {
    const sent: string[] = [];
    const kill = (pid: number, sig: NodeJS.Signals | number) => {
      if (sig !== 0) sent.push(`${pid}:${String(sig)}`);
    };
    const a = mac({ kill, exec: async () => ({ stdout: '100 1\n101 100\n', stderr: '' }) });
    await a.process.killTree(100, 'force');
    expect(sent).toEqual(['-100:SIGKILL', '101:SIGKILL']);
    sent.length = 0;
    await a.process.killTree(1, 'force');
    expect(sent).toEqual([]);
  });
  it('win32 killTree uses taskkill without a shell', async () => {
    const exec = vi.fn<ExecFn>(async () => ({ stdout: '', stderr: '' }));
    await win({ exec }).process.killTree(1234, 'graceful');
    expect(exec).toHaveBeenCalledWith('taskkill', ['/PID', '1234', '/T', '/F']);
  });
  it('win32 killTree ignores failure when process is gone, throws otherwise', async () => {
    const exec: ExecFn = async () => {
      throw new Error('not found');
    };
    const gone = () => {
      throw Object.assign(new Error(), { code: 'ESRCH' });
    };
    await expect(win({ exec, kill: gone }).process.killTree(1234, 'force')).resolves.toBeUndefined();
    await expect(win({ exec, kill: () => {} }).process.killTree(1234, 'force')).rejects.toThrow('not found');
  });
  it.skipIf(process.platform !== 'darwin')('darwin killTree kills a real detached sleep', async () => {
    const child = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
    const exited = new Promise((r) => child.once('exit', r));
    const a = createPlatformAdapter();
    expect(a.process.isAlive(child.pid!)).toBe(true);
    await a.process.killTree(child.pid!, 'graceful');
    await exited;
    expect(a.process.isAlive(child.pid!)).toBe(false);
  });
});

describe('editors', () => {
  const ed = (id: string) => editorById(id)!;
  const vsApp = '/Applications/Visual Studio Code.app';
  const vsCli = `${vsApp}/Contents/Resources/app/bin/code`;

  it('registry has unique ids and every def has a hint', () => {
    const ids = EDITORS.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of EDITORS) expect(e.mac || e.win).toBeTruthy();
    expect(editorSupportedOn(ed('visualstudio'), 'darwin')).toBe(false);
    expect(editorSupportedOn(ed('visualstudio'), 'win32')).toBe(true);
    expect(editorSupportedOn(ed('zed'), 'darwin')).toBe(true);
  });

  it('darwin vscode order: settings > known > path', async () => {
    const { fs } = fakeFs(['/manual/code', vsCli, '/p/code']);
    const a = mac({ fsImpl: fs, which: () => '/p/code' });
    expect(await a.editors.locate(ed('vscode'), '/manual/code')).toEqual({ path: '/manual/code', source: 'settings' });
    expect(await a.editors.locate(ed('vscode'), '/missing')).toEqual({ path: vsCli, source: 'known' });
    const b = mac({ fsImpl: fakeFs().fs, which: () => '/p/code' });
    expect(await b.editors.locate(ed('vscode'), null)).toEqual({ path: '/p/code', source: 'path' });
    expect(await mac({ fsImpl: fakeFs().fs, which: () => null }).editors.locate(ed('vscode'), null)).toBeNull();
  });

  it('darwin vscode: user Applications + .app-only fallback + launch', async () => {
    const userCli = '/Users/u/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code';
    const a = mac({ fsImpl: fakeFs([userCli]).fs, which: () => null });
    const loc = await a.editors.locate(ed('vscode'), null);
    expect(loc).toEqual({ path: userCli, source: 'known' });
    expect(a.editors.launch(ed('vscode'), loc!, '/proj')).toEqual({ file: userCli, args: ['/proj'], shell: false });
    const b = mac({ fsImpl: fakeFs([vsApp]).fs, which: () => null });
    const bl = await b.editors.locate(ed('vscode'), null);
    expect(bl).toEqual({ path: vsApp, source: 'known' });
    expect(b.editors.launch(ed('vscode'), bl!, '/proj')).toEqual({ file: 'open', args: ['-a', vsApp, '/proj'], shell: false });
  });

  it('darwin vscode-family variants and CLI-in-bundle editors', async () => {
    const cases: [string, string][] = [
      ['vscode-insiders', '/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code-insiders'],
      ['cursor', '/Applications/Cursor.app/Contents/Resources/app/bin/cursor'],
      ['windsurf', '/Applications/Windsurf.app/Contents/Resources/app/bin/windsurf'],
      ['zed', '/Applications/Zed.app/Contents/MacOS/cli'],
      ['sublime', '/Applications/Sublime Text.app/Contents/SharedSupport/bin/subl'],
    ];
    for (const [id, cli] of cases) {
      const a = mac({ fsImpl: fakeFs([cli]).fs, which: () => null });
      const loc = await a.editors.locate(ed(id), null);
      expect(loc, id).toEqual({ path: cli, source: 'known' });
      expect(a.editors.launch(ed(id), loc!, '/proj'), id).toEqual({ file: cli, args: ['/proj'], shell: false });
    }
    // PATH names
    const a = mac({ fsImpl: fakeFs().fs, which: (n) => (n === 'subl' ? '/usr/local/bin/subl' : null) });
    expect(await a.editors.locate(ed('sublime'), null)).toEqual({ path: '/usr/local/bin/subl', source: 'path' });
    expect(await a.editors.locate(ed('zed'), null)).toBeNull();
  });

  it('darwin visual studio is unsupported (no hints, manual path still honoured)', async () => {
    const a = mac({ fsImpl: fakeFs(['/x/devenv']).fs, which: () => '/p/devenv' });
    expect(await a.editors.locate(ed('visualstudio'), null)).toBeNull();
    expect(await a.editors.locate(ed('visualstudio'), '/x/devenv')).toEqual({ path: '/x/devenv', source: 'settings' });
  });

  it('darwin jetbrains: /Applications, CE bundle, Toolbox (newest), open -na', async () => {
    const tb = '/Users/u/Library/Application Support/JetBrains/Toolbox/apps/Rider';
    const a = mac({
      fsImpl: fakeFs([`${tb}/ch-0/241.1/Rider.app`], { [tb]: ['ch-0'], [`${tb}/ch-0`]: ['241.1', '233.9'] }).fs,
      which: () => null,
    });
    const loc = await a.editors.locate(ed('rider'), null);
    expect(loc).toEqual({ path: `${tb}/ch-0/241.1/Rider.app`, source: 'known' });
    expect(a.editors.launch(ed('rider'), loc!, '/p/x.sln')).toEqual({
      file: 'open', args: ['-na', `${tb}/ch-0/241.1/Rider.app`, '--args', '/p/x.sln'], shell: false,
    });
    const b = mac({ fsImpl: fakeFs(['/Applications/Rider.app']).fs });
    expect((await b.editors.locate(ed('rider'), null))?.path).toBe('/Applications/Rider.app');
    expect(a.editors.launch(ed('rider'), { path: '/usr/local/bin/rider', source: 'path' }, 's.sln').file).toBe('/usr/local/bin/rider');

    const ce = mac({ fsImpl: fakeFs(['/Applications/IntelliJ IDEA CE.app', '/Users/u/Applications/WebStorm.app', '/Applications/PyCharm CE.app']).fs, which: () => null });
    expect(await ce.editors.locate(ed('idea'), null)).toEqual({ path: '/Applications/IntelliJ IDEA CE.app', source: 'known' });
    expect((await ce.editors.locate(ed('webstorm'), null))?.path).toBe('/Users/u/Applications/WebStorm.app');
    expect((await ce.editors.locate(ed('pycharm'), null))?.path).toBe('/Applications/PyCharm CE.app');
    expect(await ce.editors.locate(ed('goland'), null)).toBeNull();
    expect(ce.editors.launch(ed('webstorm'), { path: '/Users/u/Applications/WebStorm.app', source: 'known' }, '/proj')).toEqual({
      file: 'open', args: ['-na', '/Users/u/Applications/WebStorm.app', '--args', '/proj'], shell: false,
    });
  });

  it('launchCustom: darwin .app via open -a, other files directly', () => {
    const a = mac({ fsImpl: fakeFs().fs });
    expect(a.editors.launchCustom('/Applications/Notepad++.app', '/proj')).toEqual({ file: 'open', args: ['-a', '/Applications/Notepad++.app', '/proj'], shell: false });
    expect(a.editors.launchCustom('/usr/local/bin/mate', '/proj')).toEqual({ file: '/usr/local/bin/mate', args: ['/proj'], shell: false });
  });

  it('launchCustom: win32 exe direct, cmd/bat through cmd.exe, unsafe targets refused', () => {
    const a = win({ fsImpl: fakeFs().fs });
    expect(a.editors.launchCustom('C:\\Tools\\npp.exe', 'C:\\my proj')).toEqual({ file: 'C:\\Tools\\npp.exe', args: ['C:\\my proj'], shell: false });
    expect(a.editors.launchCustom('C:\\Tools\\ed.bat', 'C:\\my proj')).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', '""C:\\Tools\\ed.bat" "C:\\my proj""'],
      shell: false,
    });
    expect(() => a.editors.launchCustom('C:\\Tools\\ed.cmd', 'C:\\a%b')).toThrow();
  });

  it('win32 vscode known locations and Code.exe preference', async () => {
    const cmd = 'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd';
    const exe = 'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe';
    const a = win({ fsImpl: fakeFs([cmd, exe]).fs, which: () => null });
    const loc = await a.editors.locate(ed('vscode'), null);
    expect(loc).toEqual({ path: cmd, source: 'known' });
    expect(a.editors.launch(ed('vscode'), loc!, 'C:\\proj')).toEqual({ file: exe, args: ['C:\\proj'], shell: false });
  });

  it('win32 vscode falls back to cmd.exe /s /c with strict quoting', () => {
    const a = win({ fsImpl: fakeFs().fs });
    const l = a.editors.launch(ed('vscode'), { path: 'C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd', source: 'known' }, 'C:\\my proj');
    expect(l).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', '""C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd" "C:\\my proj""'],
      shell: false,
    });
    expect(() => a.editors.launch(ed('vscode'), { path: 'C:\\c\\code.cmd', source: 'path' }, 'C:\\a%b')).toThrow();
    expect(a.editors.launch(ed('vscode'), { path: 'D:\\x\\Code.exe', source: 'settings' }, 'C:\\p').file).toBe('D:\\x\\Code.exe');
  });

  it('win32 insiders prefers its own sibling exe', async () => {
    const root = 'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code Insiders';
    const cmd = `${root}\\bin\\code-insiders.cmd`;
    const exe = `${root}\\Code - Insiders.exe`;
    const a = win({ fsImpl: fakeFs([cmd, exe]).fs, which: () => null });
    const loc = await a.editors.locate(ed('vscode-insiders'), null);
    expect(loc).toEqual({ path: cmd, source: 'known' });
    expect(a.editors.launch(ed('vscode-insiders'), loc!, 'C:\\p').file).toBe(exe);
  });

  it('win32 cursor, windsurf, zed and sublime known exes', async () => {
    const lad = 'C:\\Users\\u\\AppData\\Local\\Programs';
    const cases: [string, string][] = [
      ['cursor', `${lad}\\cursor\\Cursor.exe`],
      ['windsurf', `${lad}\\Windsurf\\Windsurf.exe`],
      ['zed', `${lad}\\Zed\\Zed.exe`],
      ['sublime', 'C:\\Program Files\\Sublime Text\\subl.exe'],
      ['sublime', 'C:\\Program Files\\Sublime Text 3\\subl.exe'],
    ];
    for (const [id, exe] of cases) {
      const a = win({ fsImpl: fakeFs([exe]).fs, which: () => null });
      const loc = await a.editors.locate(ed(id), null);
      expect(loc, exe).toEqual({ path: exe, source: 'known' });
      expect(a.editors.launch(ed(id), loc!, 'C:\\p')).toEqual({ file: exe, args: ['C:\\p'], shell: false });
    }
  });

  it('win32 jetbrains glob picks newest, launches the exe; also CE, Programs and Toolbox', async () => {
    const jb = 'C:\\Program Files\\JetBrains';
    const newest = `${jb}\\JetBrains Rider 2024.2\\bin\\rider64.exe`;
    const a = win({
      fsImpl: fakeFs([newest, `${jb}\\JetBrains Rider 2023.3\\bin\\rider64.exe`], {
        [jb]: ['JetBrains Rider 2023.3', 'JetBrains Rider 2024.2', 'Other'],
      }).fs,
      which: () => null,
    });
    const loc = await a.editors.locate(ed('rider'), null);
    expect(loc).toEqual({ path: newest, source: 'known' });
    expect(a.editors.launch(ed('rider'), loc!, 'C:\\p\\a.sln')).toEqual({ file: newest, args: ['C:\\p\\a.sln'], shell: false });

    const ce = `${jb}\\PyCharm Community Edition 2024.1\\bin\\pycharm64.exe`;
    const b = win({ fsImpl: fakeFs([ce], { [jb]: ['PyCharm Community Edition 2024.1'] }).fs, which: () => null });
    expect((await b.editors.locate(ed('pycharm'), null))?.path).toBe(ce);

    const prog = 'C:\\Users\\u\\AppData\\Local\\Programs\\WebStorm\\bin\\webstorm64.exe';
    const c = win({ fsImpl: fakeFs([prog]).fs, which: () => null });
    expect((await c.editors.locate(ed('webstorm'), null))?.path).toBe(prog);

    const tb = 'C:\\Users\\u\\AppData\\Local\\JetBrains\\Toolbox\\apps\\GoLand';
    const tbExe = `${tb}\\ch-0\\241.2\\bin\\goland64.exe`;
    const d = win({
      fsImpl: fakeFs([tbExe, `${tb}\\ch-0\\233.9\\bin\\goland64.exe`], { [tb]: ['ch-0'], [`${tb}\\ch-0`]: ['233.9', '241.2'] }).fs,
      which: () => null,
    });
    expect((await d.editors.locate(ed('goland'), null))?.path).toBe(tbExe);
    expect(await d.editors.locate(ed('clion'), null)).toBeNull();
  });

  it('win32 visual studio scans versions and editions newest first', async () => {
    const vs = 'C:\\Program Files\\Microsoft Visual Studio';
    const dev = (v: string, e: string) => `${vs}\\${v}\\${e}\\Common7\\IDE\\devenv.exe`;
    const a = win({
      fsImpl: fakeFs([dev('2022', 'Community'), dev('2022', 'Enterprise'), dev('18', 'Community'), dev('2019', 'Professional')], {
        [vs]: ['2019', '2022', '18', 'Installer'],
      }).fs,
      which: () => null,
    });
    expect((await a.editors.locate(ed('visualstudio'), null))?.path).toBe(dev('18', 'Community'));
    const b = win({
      fsImpl: fakeFs([dev('2022', 'Community'), dev('2022', 'Enterprise')], { [vs]: ['2022'] }).fs,
      which: () => null,
    });
    expect((await b.editors.locate(ed('visualstudio'), null))?.path).toBe(dev('2022', 'Enterprise'));
    expect(b.editors.launch(ed('visualstudio'), { path: dev('2022', 'Enterprise'), source: 'known' }, 'C:\\p\\a.sln').file).toBe(dev('2022', 'Enterprise'));
  });

  it('win32 PATH fallback and manual path', async () => {
    const a = win({ fsImpl: fakeFs().fs, which: (n) => (n === 'code' ? 'C:\\bin\\code.CMD' : null) });
    expect(await a.editors.locate(ed('vscode'), null)).toEqual({ path: 'C:\\bin\\code.CMD', source: 'path' });
    const b = win({ fsImpl: fakeFs(['D:\\mine\\zed.exe']).fs, which: () => null });
    expect(await b.editors.locate(ed('zed'), 'D:\\mine\\zed.exe')).toEqual({ path: 'D:\\mine\\zed.exe', source: 'settings' });
  });
});

describe('env.resolveLoginEnv', () => {
  it('parseEnvNul drops noise', () => {
    const out = 'Welcome back\x1b[0m\nHOME=/Users/u\0PATH=/a:/b\0MULTI=l1\nl2\0junk without equals\0bad key=1\0EMPTY=\0logout\n';
    expect(parseEnvNul(out)).toEqual({ HOME: '/Users/u', PATH: '/a:/b', MULTI: 'l1\nl2', EMPTY: '' });
  });
  it('darwin runs login shell with env -0 and 3s timeout', async () => {
    const exec = vi.fn<ExecFn>(async () => ({ stdout: 'PATH=/x\0A=1\0', stderr: '' }));
    const env = await mac({ exec }).env.resolveLoginEnv();
    expect(env).toEqual({ PATH: '/x', A: '1' });
    expect(exec).toHaveBeenCalledWith('/bin/fish', ['-l', '-i', '-c', 'env -0'], { timeoutMs: 3000 });
  });
  it('darwin falls back on failure', async () => {
    const exec: ExecFn = async () => {
      throw new Error('timeout');
    };
    const env = await mac({ exec, env: { SHELL: '/bin/zsh', PATH: '/usr/bin:/usr/local/bin', X: '1' } }).env.resolveLoginEnv();
    expect(env.PATH).toBe('/usr/bin:/usr/local/bin:/opt/homebrew/bin');
    expect(env.X).toBe('1');
    expect(fallbackLoginEnv({}).PATH).toBe('/opt/homebrew/bin:/usr/local/bin');
  });
  it('darwin falls back when output has no PATH', async () => {
    const env = await mac({ exec: async () => ({ stdout: 'garbage', stderr: '' }) }).env.resolveLoginEnv();
    expect(env.PATH).toContain('/opt/homebrew/bin');
  });
  it('win32 returns process env strings', async () => {
    expect((await win({ env: { A: '1', B: undefined } }).env.resolveLoginEnv())).toEqual({ A: '1' });
  });
});

describe('fs', () => {
  it('darwin normalize / unsupported / reveal', async () => {
    const exec = vi.fn<ExecFn>(async () => ({ stdout: '', stderr: '' }));
    const a = mac({ exec });
    expect(a.fs.normalizeForId('/a/b/../c/')).toBe('/a/c');
    expect(a.fs.isUnsupportedPath('\\\\wsl$\\x')).toBe(false);
    await a.fs.revealInFileManager('/a/b');
    expect(exec).toHaveBeenCalledWith('open', ['-R', '/a/b']);
  });
  it('win32 normalize / unsupported / reveal', async () => {
    const exec = vi.fn<ExecFn>(async () => {
      throw new Error('exit 1');
    });
    const a = win({ exec });
    expect(a.fs.normalizeForId('C:/Users/U/Proj/')).toBe('c:\\users\\u\\proj');
    expect(a.fs.normalizeForId('C:\\')).toBe('c:\\');
    expect(a.fs.isUnsupportedPath('\\\\wsl$\\Ubuntu\\home')).toBe(true);
    expect(a.fs.isUnsupportedPath('\\\\WSL.localhost\\Ubuntu')).toBe(true);
    expect(a.fs.isUnsupportedPath('//wsl$/Ubuntu/x')).toBe(true);
    expect(a.fs.isUnsupportedPath('C:\\wsl$')).toBe(false);
    await expect(a.fs.revealInFileManager('C:\\a b\\c')).resolves.toBeUndefined();
    expect(exec).toHaveBeenCalledWith('explorer.exe', ['/select,C:\\a b\\c']);
  });
});
