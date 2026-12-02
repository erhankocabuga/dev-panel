/**
 * Technology and editor logos (SVGs from devicon, MIT; see assets/logos/LICENSE-devicon.txt).
 * The logos are trademarks of their owners and are used only to identify the technology.
 */
const files = import.meta.glob<string>('../assets/logos/*.svg', { eager: true, query: '?url', import: 'default' });

function logo(name: string): string | null {
  return files[`../assets/logos/${name}.svg`] ?? null;
}

/** Logos drawn in black or very dark ink; inverted in the dark theme so they stay visible. */
const MONO = new Set(['express', 'nextjs', 'flask', 'django', 'cursor']);

/** Dark-coloured (not black) logos; brightened in the dark theme instead of inverted. */
const LIFT = new Set(['zed']);

export interface Logo {
  src: string;
  /** Needs inverting on dark backgrounds. */
  mono: boolean;
  /** Needs brightening on dark backgrounds. */
  lift: boolean;
  name: string;
}

function make(name: string): Logo | null {
  const src = logo(name);
  return src ? { src, mono: MONO.has(name), lift: LIFT.has(name), name } : null;
}

/** Framework logos win over the runtime logo, in this order of preference. */
const FRAMEWORK_LOGOS: [RegExp, string][] = [
  [/^next/, 'nextjs'],
  [/^nuxt/, 'nuxt'],
  [/^react/, 'react'],
  [/^vue/, 'vue'],
  [/^angular/, 'angular'],
  [/^svelte/, 'svelte'],
  [/^nest/, 'nestjs'],
  [/^express/, 'express'],
  [/^electron/, 'electron'],
  [/^vite/, 'vite'],
  [/^blazor/, 'blazor'],
  [/^django/, 'django'],
  [/^fastapi/, 'fastapi'],
  [/^flask/, 'flask'],
];

const RUNTIME_LOGOS: Record<string, string> = {
  node: 'nodejs',
  dotnet: 'dotnet',
  python: 'python',
  java: 'java',
};

/** Best logo for a project: a known framework first, else its runtime; null when unknown. */
export function projectLogo(runtime: string | undefined, frameworks: readonly string[]): Logo | null {
  const fws = frameworks.map((f) => f.toLowerCase());
  for (const [re, name] of FRAMEWORK_LOGOS) if (fws.some((f) => re.test(f))) return make(name);
  const r = runtime ? RUNTIME_LOGOS[runtime.toLowerCase()] : undefined;
  return r ? make(r) : null;
}

export const vscodeLogo = make('vscode');

/** Logo file per editor id. Editors without a file (Sublime Text, Windsurf, ...) get a monogram tile instead. */
const EDITOR_LOGOS: Record<string, string> = {
  vscode: 'vscode',
  'vscode-insiders': 'vscode',
  cursor: 'cursor',
  windsurf: 'windsurf',
  rider: 'rider',
  idea: 'intellij',
  webstorm: 'webstorm',
  pycharm: 'pycharm',
  goland: 'goland',
  phpstorm: 'phpstorm',
  rubymine: 'rubymine',
  clion: 'clion',
  visualstudio: 'visualstudio',
  zed: 'zed',
  sublime: 'sublime',
};

/** Logo for an editor id, or null when there is none (render a monogram). */
export function editorLogo(id: string): Logo | null {
  const name = EDITOR_LOGOS[id];
  return name ? make(name) : null;
}
