import type { Detection, ProfileSuggestion } from '@devpanel/shared';
import type { DetectContext, DirEntry, RuntimeAdapter } from '@devpanel/detector';

type Confidence = 'high' | 'medium' | 'low';
type Kind = ProfileSuggestion['kind'];
type PmSource = 'field' | 'lockfile' | 'default';

const PM_NAMES = ['npm', 'pnpm', 'yarn', 'bun'] as const;

const LOCK_FILES: ReadonlyArray<readonly [string, string]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
];

const FRAMEWORKS: ReadonlyArray<readonly [string, string]> = [
  ['next', 'next'],
  ['react', 'react'],
  ['vue', 'vue'],
  ['nuxt', 'nuxt'],
  ['@angular/core', 'angular'],
  ['svelte', 'svelte'],
  ['vite', 'vite'],
  ['express', 'express'],
  ['@nestjs/core', 'nestjs'],
  ['expo', 'expo'],
  ['electron', 'electron'],
];

const KIND_BY_SCRIPT: Record<string, Kind> = {
  dev: 'dev',
  develop: 'dev',
  serve: 'dev',
  start: 'start',
  test: 'test',
  build: 'build',
  watch: 'watch',
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function stringRecord(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isRecord(v)) return out;
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'string') out[k] = val;
  }
  return out;
}

function hasFile(entries: readonly DirEntry[], name: string): boolean {
  return entries.some((e) => e.name === name && e.kind === 'file');
}

function lowDetection(note: string, facts: Record<string, unknown>): Detection {
  return {
    adapterId: 'node',
    runtime: 'node',
    frameworks: [],
    confidence: 'low',
    evidence: [{ file: 'package.json', note }],
    facts,
  };
}

export const nodeAdapter: RuntimeAdapter = {
  id: 'node',
  displayName: 'Node.js',
  apiVersion: 1,
  signatureFiles: [
    'package.json',
    'package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    'bun.lock',
    'bun.lockb',
    'pnpm-workspace.yaml',
  ],

  matches(entries) {
    return hasFile(entries, 'package.json');
  },

  /**
   * An unreadable or unparseable package.json does not yield `null`: the folder
   * is still a Node candidate, so we return a low-confidence detection carrying
   * the parse error as evidence and no scripts (hence no suggestions). `null`
   * is returned only when package.json is missing/unreadable (e.g. too large).
   */
  async detect(ctx: DetectContext) {
    const text = await ctx.fs.readText('package.json');
    if (text === null) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return lowDetection(`parse error: ${msg}`, {
        packageManager: 'npm',
        packageManagerSource: 'default',
        scripts: {},
        monorepo: false,
        packageName: null,
      });
    }
    if (!isRecord(parsed)) {
      return lowDetection('parse error: package.json is not a JSON object', {
        packageManager: 'npm',
        packageManagerSource: 'default',
        scripts: {},
        monorepo: false,
        packageName: null,
      });
    }

    const evidence: Detection['evidence'] = [{ file: 'package.json', note: 'found' }];
    const scripts = stringRecord(parsed['scripts']);
    const scriptCount = Object.keys(scripts).length;
    if (scriptCount > 0) {
      evidence.push({ file: 'package.json', note: `scripts: ${scriptCount} found` });
    }

    // Package manager
    let packageManager = 'npm';
    let source: PmSource = 'default';
    const field = parsed['packageManager'];
    if (typeof field === 'string') {
      const name = field.split('@')[0]?.trim() ?? '';
      if ((PM_NAMES as readonly string[]).includes(name)) {
        packageManager = name;
        source = 'field';
        evidence.push({ file: 'package.json', note: `packageManager field: ${field}` });
      }
    }
    if (source === 'default') {
      for (const [file, pm] of LOCK_FILES) {
        if (hasFile(ctx.entries, file)) {
          packageManager = pm;
          source = 'lockfile';
          evidence.push({ file, note: `package manager: ${pm}` });
          break;
        }
      }
    }
    if (source === 'default') {
      evidence.push({ file: 'package.json', note: 'no packageManager field or lock file; defaulting to npm' });
    }

    // Frameworks
    const deps = {
      ...stringRecord(parsed['devDependencies']),
      ...stringRecord(parsed['dependencies']),
    };
    const frameworks: string[] = [];
    for (const [dep, fw] of FRAMEWORKS) {
      if (dep in deps) {
        frameworks.push(fw);
        evidence.push({ file: 'package.json', note: `dependency: ${dep}` });
      }
    }

    // Monorepo
    const hasWorkspacesField = parsed['workspaces'] !== undefined && parsed['workspaces'] !== null;
    const hasPnpmWorkspace = hasFile(ctx.entries, 'pnpm-workspace.yaml');
    const monorepo = hasWorkspacesField || hasPnpmWorkspace;
    if (hasWorkspacesField) evidence.push({ file: 'package.json', note: 'workspaces field present' });
    if (hasPnpmWorkspace) evidence.push({ file: 'pnpm-workspace.yaml', note: 'pnpm workspace' });

    const name = parsed['name'];
    const confidence: Confidence = scriptCount > 0 ? 'high' : 'medium';

    return {
      adapterId: 'node',
      runtime: 'node',
      frameworks,
      confidence,
      evidence,
      facts: {
        packageManager,
        packageManagerSource: source,
        scripts,
        monorepo,
        packageName: typeof name === 'string' ? name : null,
      },
    };
  },

  async suggestProfiles(detection) {
    const facts = detection.facts;
    const scripts = stringRecord(facts['scripts']);
    const pm = typeof facts['packageManager'] === 'string' ? facts['packageManager'] : 'npm';
    const source = facts['packageManagerSource'];
    const confidence: Confidence = source === 'field' || source === 'lockfile' ? 'high' : 'medium';

    const names = Object.keys(scripts);
    const defaultName = names.includes('dev') ? 'dev' : names.includes('start') ? 'start' : null;

    return names.map((name): ProfileSuggestion => ({
      key: `script:${name}`,
      name,
      kind: Object.hasOwn(KIND_BY_SCRIPT, name) ? KIND_BY_SCRIPT[name]! : 'custom',
      command: { type: 'argv', file: pm, args: ['run', name] },
      confidence,
      defaultCandidate: name === defaultName,
      provenance: { file: 'package.json', detail: `scripts.${name} = ${scripts[name]}` },
    }));
  },
};
