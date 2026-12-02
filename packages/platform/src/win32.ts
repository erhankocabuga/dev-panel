import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { BRAND, type IdeLocation } from '@devpanel/shared';
import type { ShellSpec } from '@devpanel/protocol';
import { cmdQuoteForce, dialectFor } from './dialects.js';
import { newestFirst, type EditorDef, type WinHints } from './editors.js';
import { getEnv, isAlive, sanitizeEnv, stringEnv, type Deps } from './common.js';
import type { PlatformAdapter } from './types.js';

const p = path.win32;

/** `/` -> `\`, lowercase, no trailing separator (except drive/UNC root). */
export function normalizeWin32(x: string): string {
  let r = p.resolve(x.replace(/\//g, '\\')).toLowerCase();
  while (r.length > 3 && r.endsWith('\\') && !/^\\\\[^\\]+\\[^\\]+\\$/.test(r)) r = r.slice(0, -1);
  return r;
}

/**
 * Pipe name suffix. A real user SID needs a native call (GetTokenInformation), which this
 * dependency-free package avoids; hashing USERNAME + USERDOMAIN is the MVP approximation.
 * Security does not rely on it: the Host also requires the token handshake.
 */
export function userHash(env: NodeJS.ProcessEnv): string {
  const user = getEnv(env, 'USERNAME', true) ?? '';
  const domain = getEnv(env, 'USERDOMAIN', true) ?? '';
  return createHash('sha256').update(`${domain}\\${user}`.toLowerCase()).digest('hex').slice(0, 16);
}

const isCmdScript = (f: string) => /\.(cmd|bat)$/i.test(f);

/**
 * Launch a file that may be a .cmd/.bat. Those cannot be spawned without a shell, so they go
 * through `cmd.exe /d /s /c ""script" "arg""` (outer quotes are stripped by /s). Arguments
 * with `"`, `%` or newlines are rejected: they cannot be quoted safely there. Targets come
 * from the scanner's validated folder list.
 */
function viaCmdIfScript(file: string, args: string[]): { file: string; args: string[]; shell: boolean } {
  if (!isCmdScript(file)) return { file, args, shell: false };
  for (const a of [file, ...args]) {
    if (/["%\r\n]/.test(a)) throw new Error(`Cannot safely pass "${a}" through cmd.exe`);
  }
  const line = [file, ...args].map(cmdQuoteForce).join(' ');
  return { file: 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], shell: false };
}

export function createWin32Adapter(deps: Deps): PlatformAdapter {
  const { env, homedir, fs, exec } = deps;
  const e = (n: string) => getEnv(env, n, true);
  const appData = () => e('APPDATA') ?? p.join(homedir, 'AppData', 'Roaming');
  const localAppData = () => e('LOCALAPPDATA') ?? p.join(homedir, 'AppData', 'Local');
  const userData = () => p.join(appData(), BRAND.dataDirName);
  const hostData = () => p.join(localAppData(), BRAND.dataDirName, 'host');

  const programFiles = () =>
    [e('ProgramFiles'), e('ProgramFiles(x86)'), e('ProgramW6432')].filter((x): x is string => !!x);

  const first = (cands: string[]) => cands.find((c) => fs.exists(c)) ?? null;

  const VS_EDITIONS = ['Enterprise', 'Professional', 'Community', 'Preview'];
  /** `2022` and `2019` are years; `18` is the 2026 release. Higher = newer. */
  const vsRank = (dir: string) => {
    const n = Number(dir);
    return Number.isFinite(n) ? (n < 100 ? n + 2008 : n) : 0;
  };

  const visualStudioCandidates = (): string[] => {
    const out: string[] = [];
    for (const pfDir of programFiles()) {
      const base = p.join(pfDir, 'Microsoft Visual Studio');
      const versions = fs.readdir(base).filter((d) => /^\d+$/.test(d)).sort((a, b) => vsRank(b) - vsRank(a));
      for (const v of versions) {
        for (const ed of VS_EDITIONS) out.push(p.join(base, v, ed, 'Common7', 'IDE', 'devenv.exe'));
      }
    }
    return out;
  };

  const winKnown = (hint: WinHints): string[] => {
    const out: string[] = [];
    for (const k of hint.known ?? []) {
      if (k.root === 'localAppData') out.push(p.join(localAppData(), ...k.path));
      else for (const pfDir of programFiles()) out.push(p.join(pfDir, ...k.path));
    }
    const jb = hint.jetbrains;
    if (jb) {
      // %ProgramFiles%\JetBrains\<prefix> <version>\bin\<exe> (newest first)
      for (const pfDir of programFiles()) {
        const root = p.join(pfDir, 'JetBrains');
        const dirs = fs.readdir(root).filter((n) => n.toLowerCase().startsWith(`${jb.prefix.toLowerCase()} `));
        for (const d of newestFirst(dirs)) out.push(p.join(root, d, 'bin', jb.exe));
      }
      for (const dir of jb.programsDirs) out.push(p.join(localAppData(), 'Programs', dir, 'bin', jb.exe));
      // Toolbox (best effort): %LOCALAPPDATA%\JetBrains\Toolbox\apps\<dir>\<channel>\<ver>\bin
      for (const dir of jb.toolbox) {
        const tb = p.join(localAppData(), 'JetBrains', 'Toolbox', 'apps', dir);
        for (const ch of fs.readdir(tb).sort()) {
          for (const ver of newestFirst(fs.readdir(p.join(tb, ch)))) out.push(p.join(tb, ch, ver, 'bin', jb.exe));
        }
      }
    }
    if (hint.visualStudio) out.push(...visualStudioCandidates());
    return out;
  };

  const locateEditor = async (def: EditorDef, manual: string | null): Promise<IdeLocation | null> => {
    if (manual && fs.exists(manual)) return { path: manual, source: 'settings' };
    const hint = def.win;
    if (!hint) return null;
    const k = first(winKnown(hint));
    if (k) return { path: k, source: 'known' };
    for (const name of hint.pathNames) {
      const found = deps.which(name);
      if (found) return { path: found, source: 'path' };
    }
    return null;
  };

  const gitBash = (): string => {
    const cands = [
      ...programFiles().map((pf) => p.join(pf, 'Git', 'bin', 'bash.exe')),
      p.join(localAppData(), 'Programs', 'Git', 'bin', 'bash.exe'),
    ];
    // Not PATH: System32\bash.exe is the WSL launcher, not Git Bash.
    return first(cands) ?? cands[0] ?? 'C:\\Program Files\\Git\\bin\\bash.exe';
  };

  const kindForPath = (file: string): ShellSpec => {
    const base = p.basename(file).toLowerCase().replace(/\.exe$/, '');
    if (base === 'cmd') return { file, args: [], kind: 'cmd' };
    if (['bash', 'sh', 'zsh', 'fish'].includes(base)) return { file, args: ['--login', '-i'], kind: 'posix' };
    if (base === 'powershell') return { file, args: ['-NoLogo'], kind: 'powershell' };
    // pwsh, and unknown executables: PowerShell is the most common interactive choice.
    return { file, args: ['-NoLogo'], kind: 'pwsh' };
  };

  return {
    id: 'win32',
    paths: {
      userData,
      hostData,
      temp: () => p.join(deps.tmpdir, BRAND.ipcPrefix),
    },
    ipc: {
      endpoint: () => `\\\\.\\pipe\\${BRAND.ipcPrefix}-${userHash(env)}`,
      async secureEndpoint() {
        // Windows: the directory inherits the per-user ACL of %LOCALAPPDATA%; mode bits are ignored.
        fs.mkdir(hostData(), 0o700);
      },
    },
    shell: {
      resolveDefault(settings) {
        const choice = settings.shell.win32;
        if (!choice || choice === 'auto') {
          const pwsh = deps.which('pwsh.exe');
          if (pwsh) return { file: pwsh, args: ['-NoLogo'], kind: 'pwsh' };
          return { file: deps.which('powershell.exe') ?? 'powershell.exe', args: ['-NoLogo'], kind: 'powershell' };
        }
        switch (choice.toLowerCase()) {
          case 'pwsh':
            return { file: deps.which('pwsh.exe') ?? 'pwsh.exe', args: ['-NoLogo'], kind: 'pwsh' };
          case 'powershell':
            return { file: deps.which('powershell.exe') ?? 'powershell.exe', args: ['-NoLogo'], kind: 'powershell' };
          case 'cmd':
            return { file: e('ComSpec') ?? 'cmd.exe', args: [], kind: 'cmd' };
          case 'gitbash':
            return { file: gitBash(), args: ['--login', '-i'], kind: 'posix' };
          default:
            return kindForPath(choice);
        }
      },
      dialect: (shell) => dialectFor(shell.kind),
    },
    process: {
      isAlive: (pid) => isAlive(deps, pid),
      async killTree(pid) {
        if (!Number.isInteger(pid) || pid <= 4) return;
        try {
          // No shell: pid is numeric and args are passed as an array.
          await exec('taskkill', ['/PID', String(pid), '/T', '/F']);
        } catch (err) {
          // taskkill exits non-zero when the process is already gone; that is success for us.
          if (isAlive(deps, pid)) throw err;
        }
      },
      sanitizeEnv,
    },
    editors: {
      locate: locateEditor,
      /**
       * Trade-off: the GUI exe (e.g. Code.exe, a sibling of bin\code.cmd) needs no shell and
       * opens folders/workspaces fine, but lacks the CLI entry (--wait, --install-extension...).
       * code.cmd offers the full CLI but must go through `cmd.exe /d /s /c`, with strict quoting
       * (we refuse targets containing `"` or `%`). So: the exe when present, cmd fallback.
       */
      launch(def, loc, target) {
        if (/\.exe$/i.test(loc.path)) return { file: loc.path, args: [target], shell: false };
        const sibling = def.win?.siblingExe;
        if (sibling && isCmdScript(loc.path)) {
          const exe = p.resolve(p.dirname(loc.path), '..', sibling);
          if (fs.exists(exe)) return { file: exe, args: [target], shell: false };
        }
        return viaCmdIfScript(loc.path, [target]);
      },
      launchCustom: (path, target) => viaCmdIfScript(path, [target]),
    },
    commands: { which: (name) => deps.which(name) },
    env: {
      resolveLoginEnv: async () => stringEnv(env),
    },
    fs: {
      normalizeForId: normalizeWin32,
      async revealInFileManager(x) {
        try {
          await exec('explorer.exe', [`/select,${x}`]);
        } catch {
          /* explorer.exe exits with 1 even on success */
        }
      },
      isUnsupportedPath(x) {
        const n = x.replace(/\//g, '\\').toLowerCase();
        return /^\\\\wsl(\$|\.localhost)(\\|$)/.test(n);
      },
    },
  };
}
