import type { Confidence, Detection, ProfileSuggestion } from '@devpanel/shared';
import type { DetectContext, DirEntry, RuntimeAdapter } from '@devpanel/detector';
import { parseToml, tomlArray, tomlHasTable, type TomlDoc } from './toml.js';

const MARKERS = [
  'pyproject.toml',
  'requirements.txt',
  'Pipfile',
  'uv.lock',
  'poetry.lock',
  'manage.py',
  'setup.py',
] as const;

const FRAMEWORKS = ['django', 'fastapi', 'flask', 'streamlit'] as const;
const VENV_DIRS = ['.venv', 'venv', 'env'] as const;

type Tool = 'uv' | 'poetry' | 'pipenv' | 'pip';

interface Facts {
  tool: Tool;
  venvPath: string | null;
  interpreter: string | null;
  dependencies: string[];
  hasPytest: boolean;
  scripts: Record<string, string>;
}

/** `Django[argon2]>=4.2 ; python_version>"3"` -> `django` */
export function normalizeDependency(spec: string): string | null {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(spec);
  return m ? m[1]!.toLowerCase().replace(/[_.]+/g, '-') : null;
}

function parseRequirements(text: string | null): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s#.*$/, '').trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) continue;
    if (/^(git\+|https?:|\.|\/)/.test(line)) continue;
    const n = normalizeDependency(line);
    if (n) out.push(n);
  }
  return out;
}

function tableKeys(doc: TomlDoc, table: string): string[] {
  const t = doc.get(table);
  return t ? [...t.keys()] : [];
}

function tableEntries(doc: TomlDoc, table: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of doc.get(table) ?? []) {
    out[k] = Array.isArray(v) ? v.join(' ') : v;
  }
  return out;
}

function unique(xs: string[]): string[] {
  return [...new Set(xs)];
}

function hasFile(entries: readonly DirEntry[], name: string): boolean {
  return entries.some((e) => e.name === name && e.kind !== 'dir');
}

interface Prefix {
  kind: 'tool' | 'interpreter' | 'python';
  file: string;
  args: string[];
  label: string;
}

function makePrefix(facts: Facts): Prefix {
  if (facts.tool === 'uv') return { kind: 'tool', file: 'uv', args: ['run'], label: 'uv run' };
  if (facts.tool === 'poetry') return { kind: 'tool', file: 'poetry', args: ['run'], label: 'poetry run' };
  if (facts.tool === 'pipenv') return { kind: 'tool', file: 'pipenv', args: ['run'], label: 'pipenv run' };
  if (facts.interpreter) return { kind: 'interpreter', file: facts.interpreter, args: [], label: facts.interpreter };
  return { kind: 'python', file: 'python', args: [], label: 'python' };
}

/** `python <args>` run through the prefix (never repeats python for a bare interpreter). */
function pythonCmd(p: Prefix, args: string[]) {
  if (p.kind === 'tool') return { type: 'argv' as const, file: p.file, args: [...p.args, 'python', ...args] };
  return { type: 'argv' as const, file: p.file, args };
}

/** An installed executable/module (pytest, streamlit, uvicorn). */
function moduleCmd(p: Prefix, name: string, args: string[]) {
  if (p.kind === 'tool') return { type: 'argv' as const, file: p.file, args: [...p.args, name, ...args] };
  return { type: 'argv' as const, file: p.file, args: ['-m', name, ...args] };
}

export const pythonAdapter: RuntimeAdapter = {
  id: 'python',
  displayName: 'Python',
  apiVersion: 1,
  signatureFiles: MARKERS,

  matches(entries) {
    return entries.some((e) => e.kind !== 'dir' && (MARKERS as readonly string[]).includes(e.name));
  },

  async detect(ctx: DetectContext): Promise<Detection | null> {
    const { fs, entries } = ctx;
    const evidence: Detection['evidence'] = [];
    const has = (n: string) => hasFile(entries, n);
    if (!MARKERS.some(has)) return null;

    const pyprojectText = has('pyproject.toml') ? await fs.readText('pyproject.toml') : null;
    const pyproject = pyprojectText ? parseToml(pyprojectText) : null;
    const pipfileText = has('Pipfile') ? await fs.readText('Pipfile') : null;
    const pipfile = pipfileText ? parseToml(pipfileText) : null;
    const reqText = has('requirements.txt') ? await fs.readText('requirements.txt') : null;

    // Tool
    let tool: Tool = 'pip';
    if (has('uv.lock') || (pyproject && tomlHasTable(pyproject, 'tool.uv'))) {
      tool = 'uv';
      evidence.push({ file: has('uv.lock') ? 'uv.lock' : 'pyproject.toml', note: 'uv project' });
    } else if (has('poetry.lock') || (pyproject && tomlHasTable(pyproject, 'tool.poetry'))) {
      tool = 'poetry';
      evidence.push({ file: has('poetry.lock') ? 'poetry.lock' : 'pyproject.toml', note: 'Poetry project' });
    } else if (has('Pipfile')) {
      tool = 'pipenv';
      evidence.push({ file: 'Pipfile', note: 'Pipenv project' });
    } else if (pyproject) {
      evidence.push({ file: 'pyproject.toml', note: 'pyproject.toml found' });
    }

    // Virtualenv
    let venvPath: string | null = null;
    let interpreter: string | null = null;
    for (const dir of VENV_DIRS) {
      if (await fs.exists(`${dir}/pyvenv.cfg`)) {
        venvPath = dir;
        interpreter = ctx.platform === 'win32' ? `${dir}/Scripts/python.exe` : `${dir}/bin/python`;
        evidence.push({ file: `${dir}/pyvenv.cfg`, note: 'virtualenv found' });
        break;
      }
    }

    // Dependencies
    const deps: string[] = [];
    const devDeps: string[] = [];
    const scripts: Record<string, string> = {};
    if (pyproject) {
      for (const s of tomlArray(pyproject, 'project', 'dependencies')) {
        const n = normalizeDependency(s);
        if (n) deps.push(n);
      }
      for (const t of tableKeys(pyproject, 'project.optional-dependencies')) {
        for (const s of tomlArray(pyproject, 'project.optional-dependencies', t)) {
          const n = normalizeDependency(s);
          if (n) devDeps.push(n);
        }
      }
      for (const t of tableKeys(pyproject, 'dependency-groups')) {
        for (const s of tomlArray(pyproject, 'dependency-groups', t)) {
          const n = normalizeDependency(s);
          if (n) devDeps.push(n);
        }
      }
      for (const t of tableKeys(pyproject, 'tool.uv')) {
        if (t === 'dev-dependencies') {
          for (const s of tomlArray(pyproject, 'tool.uv', t)) {
            const n = normalizeDependency(s);
            if (n) devDeps.push(n);
          }
        }
      }
      for (const k of tableKeys(pyproject, 'tool.poetry.dependencies')) {
        if (k !== 'python') deps.push(normalizeDependency(k) ?? k.toLowerCase());
      }
      for (const k of tableKeys(pyproject, 'tool.poetry.dev-dependencies')) {
        devDeps.push(normalizeDependency(k) ?? k.toLowerCase());
      }
      for (const t of pyproject.keys()) {
        if (/^tool\.poetry\.group\.[^.]+\.dependencies$/.test(t)) {
          for (const k of tableKeys(pyproject, t)) devDeps.push(normalizeDependency(k) ?? k.toLowerCase());
        }
      }
      Object.assign(scripts, tableEntries(pyproject, 'project.scripts'));
      if (tool === 'poetry' || Object.keys(scripts).length === 0) {
        Object.assign(scripts, tableEntries(pyproject, 'tool.poetry.scripts'));
      }
    }
    if (reqText) {
      deps.push(...parseRequirements(reqText));
      evidence.push({ file: 'requirements.txt', note: 'requirements.txt found' });
    }
    if (has('requirements-dev.txt')) devDeps.push(...parseRequirements(await fs.readText('requirements-dev.txt')));
    if (has('dev-requirements.txt')) devDeps.push(...parseRequirements(await fs.readText('dev-requirements.txt')));
    if (pipfile) {
      for (const k of tableKeys(pipfile, 'packages')) deps.push(normalizeDependency(k) ?? k.toLowerCase());
      for (const k of tableKeys(pipfile, 'dev-packages')) devDeps.push(normalizeDependency(k) ?? k.toLowerCase());
    }

    const dependencies = unique(deps);
    const frameworks = FRAMEWORKS.filter((f) => dependencies.includes(f));
    for (const f of frameworks) evidence.push({ file: 'dependencies', note: `${f} dependency` });
    const hasPytest = dependencies.includes('pytest') || devDeps.includes('pytest');
    if (has('manage.py')) evidence.push({ file: 'manage.py', note: 'manage.py found' });

    const clearEntry =
      has('manage.py') || Object.keys(scripts).length > 0 || has('main.py') || has('app.py');
    const hasProjectFile = has('pyproject.toml') || has('manage.py') || has('requirements.txt');
    const confidence: Confidence = hasProjectFile && clearEntry ? 'high' : 'medium';

    const facts: Facts = { tool, venvPath, interpreter, dependencies, hasPytest, scripts };
    return {
      adapterId: 'python',
      runtime: 'python',
      frameworks: [...frameworks],
      confidence,
      evidence,
      facts: { ...facts },
    };
  },

  async suggestProfiles(detection: Detection, ctx: DetectContext): Promise<ProfileSuggestion[]> {
    const facts = detection.facts as unknown as Facts;
    const prefix = makePrefix(facts);
    // A bare `python` is a guess: never above low confidence.
    const cap = (c: Confidence): Confidence => (prefix.kind === 'python' ? 'low' : c);
    const has = (n: string) => hasFile(ctx.entries, n);
    const out: ProfileSuggestion[] = [];
    const deps = facts.dependencies ?? [];

    if (has('manage.py')) {
      out.push({
        key: 'django:runserver',
        name: 'runserver',
        kind: 'dev',
        command: pythonCmd(prefix, ['manage.py', 'runserver']),
        confidence: cap('high'),
        defaultCandidate: true,
        provenance: { file: 'manage.py', detail: `manage.py found; ${prefix.label} manage.py runserver` },
      });
    }

    if (prefix.kind === 'tool') {
      for (const [name, target] of Object.entries(facts.scripts ?? {})) {
        out.push({
          key: `script:${name}`,
          name,
          kind: 'custom',
          command: { type: 'argv', file: prefix.file, args: [...prefix.args, name] },
          confidence: cap('medium'),
          defaultCandidate: false,
          provenance: { file: 'pyproject.toml', detail: `[project.scripts] ${name} = "${target}"` },
        });
      }
    }

    const entryFiles = ['main.py', 'app.py'].filter(has);
    const hasStreamlit = deps.includes('streamlit');
    const nonTestBefore = out.length;
    for (const f of entryFiles) {
      out.push({
        key: `file:${f}`,
        name: f,
        kind: 'start',
        command: pythonCmd(prefix, [f]),
        confidence: cap('medium'),
        defaultCandidate: false,
        provenance: { file: f, detail: `${f} found in project root` },
      });
    }
    // Only candidate: a single entry file, nothing else suggested, no streamlit alternative.
    if (nonTestBefore === 0 && entryFiles.length === 1 && !hasStreamlit) {
      const only = out.find((s) => s.key === `file:${entryFiles[0]}`);
      if (only) only.defaultCandidate = true;
    }

    if (hasStreamlit) {
      for (const f of entryFiles) {
        out.push({
          key: `streamlit:${f}`,
          name: `streamlit ${f}`,
          kind: 'dev',
          command: moduleCmd(prefix, 'streamlit', ['run', f]),
          confidence: cap('medium'),
          defaultCandidate: false,
          provenance: { file: f, detail: `streamlit dependency + ${f}` },
        });
      }
    }

    if (has('main.py')) {
      const src = await ctx.fs.readText('main.py');
      if (src && src.includes('FastAPI(')) {
        out.push({
          key: 'uvicorn:main',
          name: 'uvicorn main:app',
          kind: 'dev',
          command: moduleCmd(prefix, 'uvicorn', ['main:app', '--reload']),
          confidence: 'low',
          defaultCandidate: false,
          provenance: { file: 'main.py', detail: 'FastAPI( found in main.py; app object name is assumed' },
        });
      }
    }

    if (facts.hasPytest) {
      out.push({
        key: 'pytest',
        name: 'pytest',
        kind: 'test',
        command: moduleCmd(prefix, 'pytest', []),
        confidence: cap('medium'),
        defaultCandidate: false,
        provenance: { file: 'dependencies', detail: 'pytest dependency' },
      });
    }

    return out;
  },
};
