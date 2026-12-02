/**
 * Editor registry. Adding an editor = adding one entry to EDITORS (plus a logo in the
 * renderer if there is one). Everything here is best-effort install-location knowledge;
 * the adapters turn these hints into candidate paths and check them against the file system.
 */
export type EditorFamily = 'vscode' | 'jetbrains' | 'visualstudio' | 'zed' | 'sublime' | 'custom';

export interface MacHints {
  /** App bundle names looked up in /Applications and ~/Applications, e.g. `Visual Studio Code.app`. */
  apps: string[];
  /** CLI path inside the bundle (preferred over `open -a` when present). */
  cli?: string;
  /** JetBrains Toolbox app dir names: ~/Library/Application Support/JetBrains/Toolbox/apps/<dir>/<channel>/<ver>/<bundle>. */
  toolbox?: string[];
  /** Command names resolved through PATH. */
  pathNames: string[];
}

export interface WinKnown {
  root: 'localAppData' | 'programFiles';
  /** Path segments below the root. */
  path: string[];
}

export interface WinJetBrains {
  /** `%ProgramFiles%\JetBrains\<prefix> <version>\bin\<exe>` (prefix match, newest first). */
  prefix: string;
  exe: string;
  /** `%LOCALAPPDATA%\Programs\<dir>\bin\<exe>`. */
  programsDirs: string[];
  /** `%LOCALAPPDATA%\JetBrains\Toolbox\apps\<dir>\<channel>\<ver>\bin\<exe>`. */
  toolbox: string[];
}

export interface WinHints {
  /** Known install paths, in order of preference. */
  known?: WinKnown[];
  jetbrains?: WinJetBrains;
  /** `%ProgramFiles%\Microsoft Visual Studio\<year|18>\<edition>\Common7\IDE\devenv.exe`. */
  visualStudio?: boolean;
  /** When the located file is a .cmd/.bat, prefer this GUI exe next to its `bin` dir (`..\<exe>`). */
  siblingExe?: string;
  pathNames: string[];
}

export interface EditorDef {
  id: string;
  name: string;
  family: EditorFamily;
  /** Can open several folders at once through a generated `.code-workspace`. */
  supportsWorkspace?: boolean;
  /** Opens the folder's `.sln` when it has one (instead of the bare folder). */
  opensSolutions?: boolean;
  mac?: MacHints;
  win?: WinHints;
}

const jetbrainsMac = (apps: string[], toolbox: string[], pathNames: string[]): MacHints => ({ apps, toolbox, pathNames });
const lad = (...path: string[]): WinKnown => ({ root: 'localAppData', path });
const pf = (...path: string[]): WinKnown => ({ root: 'programFiles', path });

/** Order matters: it is the registry order used for defaults and for the project list. */
export const EDITORS: readonly EditorDef[] = [
  {
    id: 'vscode',
    name: 'VS Code',
    family: 'vscode',
    supportsWorkspace: true,
    mac: {
      apps: ['Visual Studio Code.app'],
      cli: 'Contents/Resources/app/bin/code',
      pathNames: ['code'],
    },
    win: {
      known: [lad('Programs', 'Microsoft VS Code', 'bin', 'code.cmd'), pf('Microsoft VS Code', 'bin', 'code.cmd')],
      siblingExe: 'Code.exe',
      pathNames: ['code'],
    },
  },
  {
    id: 'vscode-insiders',
    name: 'VS Code Insiders',
    family: 'vscode',
    supportsWorkspace: true,
    mac: {
      apps: ['Visual Studio Code - Insiders.app'],
      cli: 'Contents/Resources/app/bin/code-insiders',
      pathNames: ['code-insiders'],
    },
    win: {
      known: [
        lad('Programs', 'Microsoft VS Code Insiders', 'bin', 'code-insiders.cmd'),
        pf('Microsoft VS Code Insiders', 'bin', 'code-insiders.cmd'),
      ],
      siblingExe: 'Code - Insiders.exe',
      pathNames: ['code-insiders'],
    },
  },
  {
    id: 'cursor',
    name: 'Cursor',
    family: 'vscode',
    supportsWorkspace: true,
    mac: { apps: ['Cursor.app'], cli: 'Contents/Resources/app/bin/cursor', pathNames: ['cursor'] },
    win: {
      known: [lad('Programs', 'cursor', 'Cursor.exe'), lad('Programs', 'Cursor', 'Cursor.exe')],
      pathNames: ['cursor'],
    },
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    family: 'vscode',
    supportsWorkspace: true,
    mac: { apps: ['Windsurf.app'], cli: 'Contents/Resources/app/bin/windsurf', pathNames: ['windsurf'] },
    win: {
      known: [lad('Programs', 'Windsurf', 'Windsurf.exe')],
      pathNames: ['windsurf'],
    },
  },
  {
    id: 'rider',
    name: 'Rider',
    family: 'jetbrains',
    opensSolutions: true,
    mac: jetbrainsMac(['Rider.app'], ['Rider', 'rider'], ['rider']),
    win: {
      jetbrains: { prefix: 'JetBrains Rider', exe: 'rider64.exe', programsDirs: ['Rider'], toolbox: ['Rider'] },
      pathNames: ['rider'],
    },
  },
  {
    id: 'idea',
    name: 'IntelliJ IDEA',
    family: 'jetbrains',
    mac: jetbrainsMac(['IntelliJ IDEA.app', 'IntelliJ IDEA CE.app'], ['IDEA-U', 'IDEA-C'], ['idea']),
    win: {
      jetbrains: { prefix: 'IntelliJ IDEA', exe: 'idea64.exe', programsDirs: ['IntelliJ IDEA'], toolbox: ['IDEA-U', 'IDEA-C'] },
      pathNames: ['idea'],
    },
  },
  {
    id: 'webstorm',
    name: 'WebStorm',
    family: 'jetbrains',
    mac: jetbrainsMac(['WebStorm.app'], ['WebStorm'], ['webstorm']),
    win: {
      jetbrains: { prefix: 'WebStorm', exe: 'webstorm64.exe', programsDirs: ['WebStorm'], toolbox: ['WebStorm'] },
      pathNames: ['webstorm'],
    },
  },
  {
    id: 'pycharm',
    name: 'PyCharm',
    family: 'jetbrains',
    mac: jetbrainsMac(['PyCharm.app', 'PyCharm CE.app'], ['PyCharm-P', 'PyCharm-C'], ['pycharm']),
    win: {
      jetbrains: { prefix: 'PyCharm', exe: 'pycharm64.exe', programsDirs: ['PyCharm'], toolbox: ['PyCharm-P', 'PyCharm-C'] },
      pathNames: ['pycharm'],
    },
  },
  {
    id: 'goland',
    name: 'GoLand',
    family: 'jetbrains',
    mac: jetbrainsMac(['GoLand.app'], ['Goland', 'GoLand'], ['goland']),
    win: {
      jetbrains: { prefix: 'GoLand', exe: 'goland64.exe', programsDirs: ['GoLand'], toolbox: ['Goland', 'GoLand'] },
      pathNames: ['goland'],
    },
  },
  {
    id: 'phpstorm',
    name: 'PhpStorm',
    family: 'jetbrains',
    mac: jetbrainsMac(['PhpStorm.app'], ['PhpStorm'], ['phpstorm']),
    win: {
      jetbrains: { prefix: 'PhpStorm', exe: 'phpstorm64.exe', programsDirs: ['PhpStorm'], toolbox: ['PhpStorm'] },
      pathNames: ['phpstorm'],
    },
  },
  {
    id: 'rubymine',
    name: 'RubyMine',
    family: 'jetbrains',
    mac: jetbrainsMac(['RubyMine.app'], ['RubyMine'], ['rubymine']),
    win: {
      jetbrains: { prefix: 'RubyMine', exe: 'rubymine64.exe', programsDirs: ['RubyMine'], toolbox: ['RubyMine'] },
      pathNames: ['rubymine'],
    },
  },
  {
    id: 'clion',
    name: 'CLion',
    family: 'jetbrains',
    mac: jetbrainsMac(['CLion.app'], ['CLion'], ['clion']),
    win: {
      jetbrains: { prefix: 'CLion', exe: 'clion64.exe', programsDirs: ['CLion'], toolbox: ['CLion'] },
      pathNames: ['clion'],
    },
  },
  {
    id: 'visualstudio',
    name: 'Visual Studio',
    family: 'visualstudio',
    opensSolutions: true,
    win: { visualStudio: true, pathNames: ['devenv'] },
  },
  {
    id: 'zed',
    name: 'Zed',
    family: 'zed',
    mac: { apps: ['Zed.app'], cli: 'Contents/MacOS/cli', pathNames: ['zed'] },
    win: { known: [lad('Programs', 'Zed', 'Zed.exe')], pathNames: ['zed'] },
  },
  {
    id: 'sublime',
    name: 'Sublime Text',
    family: 'sublime',
    mac: { apps: ['Sublime Text.app'], cli: 'Contents/SharedSupport/bin/subl', pathNames: ['subl'] },
    win: {
      known: [pf('Sublime Text', 'subl.exe'), pf('Sublime Text 3', 'subl.exe'), pf('Sublime Text', 'sublime_text.exe')],
      pathNames: ['subl'],
    },
  },
];

export function editorById(id: string): EditorDef | undefined {
  return EDITORS.find((e) => e.id === id);
}

/** Whether the registry knows where to look for this editor on the given platform. */
export function editorSupportedOn(def: EditorDef, platform: 'darwin' | 'win32'): boolean {
  return platform === 'darwin' ? !!def.mac : !!def.win;
}

/** Orders directory names like `JetBrains Rider 2024.2` newest first (numeric version, then name). */
export function newestFirst(names: string[]): string[] {
  const ver = (n: string) => (/(\d+(?:\.\d+)*)\s*$/.exec(n)?.[1] ?? '0').split('.').map(Number);
  const cmp = (a: number[], b: number[]) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const d = (b[i] ?? 0) - (a[i] ?? 0);
      if (d !== 0) return d;
    }
    return 0;
  };
  return [...names].sort((a, b) => cmp(ver(a), ver(b)) || a.localeCompare(b));
}
