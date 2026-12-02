import { describe, expect, it } from 'vitest';
import { pythonAdapter } from '../src/index.js';
import { parseToml, tomlArray } from '../src/toml.js';
import { makeContext } from './helpers.js';

async function run(fixture: string, platform: 'darwin' | 'win32' = 'darwin') {
  const ctx = await makeContext(fixture, platform);
  const det = await pythonAdapter.detect(ctx);
  if (!det) throw new Error('no detection');
  const sugg = await pythonAdapter.suggestProfiles(det, ctx);
  return { ctx, det, sugg, byKey: (k: string) => sugg.find((s) => s.key === k) };
}

describe('contract', () => {
  it('metadata and matches', () => {
    expect(pythonAdapter.id).toBe('python');
    expect(pythonAdapter.apiVersion).toBe(1);
    expect(pythonAdapter.signatureFiles).toContain('manage.py');
    expect(pythonAdapter.matches([{ name: 'Pipfile', kind: 'file' }])).toBe(true);
    expect(pythonAdapter.matches([{ name: 'README.md', kind: 'file' }])).toBe(false);
  });
  it('returns null without markers', async () => {
    const ctx = { ...(await makeContext('django-venv')), entries: [] };
    expect(await pythonAdapter.detect(ctx)).toBeNull();
  });
});

describe('toml', () => {
  it('parses multi-line arrays, comments and tables', () => {
    const d = parseToml('[project]\nname = "x" # c\ndependencies = [\n "a", # one\n "b>=1",\n]\n[project.scripts]\ngo = "m:f"\n');
    expect(tomlArray(d, 'project', 'dependencies')).toEqual(['a', 'b>=1']);
    expect(d.get('project.scripts')?.get('go')).toBe('m:f');
  });
});

describe('django-venv', () => {
  it('darwin', async () => {
    const { det, byKey } = await run('django-venv');
    expect(det.frameworks).toEqual(['django']);
    expect(det.confidence).toBe('high');
    expect(det.facts).toMatchObject({ tool: 'pip', venvPath: '.venv', interpreter: '.venv/bin/python' });
    const s = byKey('django:runserver')!;
    expect(s.command).toEqual({ type: 'argv', file: '.venv/bin/python', args: ['manage.py', 'runserver'] });
    expect(s).toMatchObject({ kind: 'dev', confidence: 'high', defaultCandidate: true });
    expect(s.provenance.file).toBe('manage.py');
  });
  it('win32 interpreter path', async () => {
    const { det, byKey } = await run('django-venv', 'win32');
    expect(det.facts.interpreter).toBe('.venv/Scripts/python.exe');
    expect(byKey('django:runserver')!.command).toMatchObject({ file: '.venv/Scripts/python.exe' });
  });
});

describe('fastapi-uv', () => {
  it('uses uv run and low-confidence uvicorn', async () => {
    const { det, byKey } = await run('fastapi-uv');
    expect(det.facts).toMatchObject({ tool: 'uv', hasPytest: true });
    expect(det.frameworks).toEqual(['fastapi']);
    const u = byKey('uvicorn:main')!;
    expect(u.command).toEqual({ type: 'argv', file: 'uv', args: ['run', 'uvicorn', 'main:app', '--reload'] });
    expect(u).toMatchObject({ confidence: 'low', defaultCandidate: false, kind: 'dev' });
    expect(byKey('file:main.py')!.command).toEqual({ type: 'argv', file: 'uv', args: ['run', 'python', 'main.py'] });
    expect(byKey('pytest')!.command).toEqual({ type: 'argv', file: 'uv', args: ['run', 'pytest'] });
  });
});

describe('flask-requirements', () => {
  it('falls back to bare python at low confidence', async () => {
    const { det, byKey, sugg } = await run('flask-requirements');
    expect(det.frameworks).toEqual(['flask']);
    expect(det.facts).toMatchObject({ tool: 'pip', venvPath: null, interpreter: null });
    const s = byKey('file:app.py')!;
    expect(s.command).toEqual({ type: 'argv', file: 'python', args: ['app.py'] });
    expect(s.confidence).toBe('low');
    expect(s.defaultCandidate).toBe(true);
    expect(sugg.some((x) => x.key === 'uvicorn:main')).toBe(false);
  });
});

describe('poetry-scripts', () => {
  it('suggests scripts via poetry run', async () => {
    const { det, byKey } = await run('poetry-scripts');
    expect(det.facts).toMatchObject({ tool: 'poetry', scripts: { serve: 'cli.app:main' } });
    const s = byKey('script:serve')!;
    expect(s.command).toEqual({ type: 'argv', file: 'poetry', args: ['run', 'serve'] });
    expect(s).toMatchObject({ kind: 'custom', confidence: 'medium' });
    expect(s.provenance.detail).toContain('serve = "cli.app:main"');
  });
});

describe('pipenv-streamlit', () => {
  it('detects streamlit', async () => {
    const { det, byKey } = await run('pipenv-streamlit');
    expect(det.facts.tool).toBe('pipenv');
    expect(det.frameworks).toEqual(['streamlit']);
    expect(byKey('streamlit:app.py')!.command).toEqual({
      type: 'argv',
      file: 'pipenv',
      args: ['run', 'streamlit', 'run', 'app.py'],
    });
    expect(byKey('file:app.py')!.defaultCandidate).toBe(false);
  });
});

describe('pytest-only', () => {
  it('finds pytest in dependency-groups', async () => {
    const { det, sugg } = await run('pytest-only');
    expect(det.facts.hasPytest).toBe(true);
    expect(det.confidence).toBe('medium');
    expect(sugg).toHaveLength(1);
    expect(sugg[0]).toMatchObject({
      kind: 'test',
      command: { type: 'argv', file: 'python', args: ['-m', 'pytest'] },
    });
  });
});
