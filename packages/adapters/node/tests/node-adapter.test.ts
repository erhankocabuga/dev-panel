import { describe, expect, it } from 'vitest';
import { nodeAdapter } from '../src/index.js';
import { makeContext } from './helpers.js';

async function run(fixture: string) {
  const ctx = await makeContext(fixture);
  const detection = await nodeAdapter.detect(ctx);
  const suggestions = detection ? await nodeAdapter.suggestProfiles(detection, ctx) : [];
  return { ctx, detection, suggestions };
}

describe('nodeAdapter metadata', () => {
  it('exposes the contract', () => {
    expect(nodeAdapter.id).toBe('node');
    expect(nodeAdapter.displayName).toBe('Node.js');
    expect(nodeAdapter.apiVersion).toBe(1);
    expect(nodeAdapter.signatureFiles).toEqual(
      expect.arrayContaining(['package.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'package-lock.json', 'pnpm-workspace.yaml']),
    );
  });
  it('matches only with package.json file', () => {
    expect(nodeAdapter.matches([{ name: 'package.json', kind: 'file' }])).toBe(true);
    expect(nodeAdapter.matches([{ name: 'package.json', kind: 'dir' }])).toBe(false);
    expect(nodeAdapter.matches([{ name: 'main.py', kind: 'file' }])).toBe(false);
  });
});

describe('pnpm-next', () => {
  it('detects pnpm via lockfile and next+react', async () => {
    const { ctx, detection, suggestions } = await run('pnpm-next');
    expect(nodeAdapter.matches(ctx.entries)).toBe(true);
    expect(detection).toEqual({
      adapterId: 'node',
      runtime: 'node',
      frameworks: ['next', 'react'],
      confidence: 'high',
      evidence: [
        { file: 'package.json', note: 'found' },
        { file: 'package.json', note: 'scripts: 4 found' },
        { file: 'pnpm-lock.yaml', note: 'package manager: pnpm' },
        { file: 'package.json', note: 'dependency: next' },
        { file: 'package.json', note: 'dependency: react' },
      ],
      facts: {
        packageManager: 'pnpm',
        packageManagerSource: 'lockfile',
        scripts: { dev: 'next dev', build: 'next build', start: 'next start', lint: 'next lint' },
        monorepo: false,
        packageName: 'pnpm-next',
      },
    });
    expect(suggestions).toEqual([
      { key: 'script:dev', name: 'dev', kind: 'dev', command: { type: 'argv', file: 'pnpm', args: ['run', 'dev'] }, confidence: 'high', defaultCandidate: true, provenance: { file: 'package.json', detail: 'scripts.dev = next dev' } },
      { key: 'script:build', name: 'build', kind: 'build', command: { type: 'argv', file: 'pnpm', args: ['run', 'build'] }, confidence: 'high', defaultCandidate: false, provenance: { file: 'package.json', detail: 'scripts.build = next build' } },
      { key: 'script:start', name: 'start', kind: 'start', command: { type: 'argv', file: 'pnpm', args: ['run', 'start'] }, confidence: 'high', defaultCandidate: false, provenance: { file: 'package.json', detail: 'scripts.start = next start' } },
      { key: 'script:lint', name: 'lint', kind: 'custom', command: { type: 'argv', file: 'pnpm', args: ['run', 'lint'] }, confidence: 'high', defaultCandidate: false, provenance: { file: 'package.json', detail: 'scripts.lint = next lint' } },
    ]);
  });
});

describe('yarn-vite', () => {
  it('uses yarn run', async () => {
    const { detection, suggestions } = await run('yarn-vite');
    expect(detection?.frameworks).toEqual(['vite']);
    expect(detection?.facts).toMatchObject({ packageManager: 'yarn', packageManagerSource: 'lockfile' });
    expect(suggestions.map((s) => [s.key, s.kind, s.defaultCandidate])).toEqual([
      ['script:dev', 'dev', true],
      ['script:build', 'build', false],
      ['script:preview', 'custom', false],
    ]);
    expect(suggestions[0]!.command).toEqual({ type: 'argv', file: 'yarn', args: ['run', 'dev'] });
  });
});

describe('npm-express', () => {
  it('falls back to start as default candidate', async () => {
    const { detection, suggestions } = await run('npm-express');
    expect(detection?.frameworks).toEqual(['express']);
    expect(detection?.facts).toMatchObject({ packageManager: 'npm', packageManagerSource: 'lockfile' });
    expect(suggestions).toEqual([
      { key: 'script:start', name: 'start', kind: 'start', command: { type: 'argv', file: 'npm', args: ['run', 'start'] }, confidence: 'high', defaultCandidate: true, provenance: { file: 'package.json', detail: 'scripts.start = node server.js' } },
    ]);
  });
});

describe('bun', () => {
  it('detects bun, serve->dev kind, no dev/start candidate', async () => {
    const { detection, suggestions } = await run('bun');
    expect(detection?.facts).toMatchObject({ packageManager: 'bun', packageManagerSource: 'lockfile' });
    expect(suggestions.map((s) => [s.name, s.kind, s.defaultCandidate])).toEqual([
      ['serve', 'dev', false],
      ['test', 'test', false],
      ['watch', 'watch', false],
    ]);
    expect(suggestions[0]!.command).toEqual({ type: 'argv', file: 'bun', args: ['run', 'serve'] });
  });
});

describe('no-scripts', () => {
  it('is medium confidence with npm default and no suggestions', async () => {
    const { detection, suggestions } = await run('no-scripts');
    expect(detection).toEqual({
      adapterId: 'node',
      runtime: 'node',
      frameworks: ['vue'],
      confidence: 'medium',
      evidence: [
        { file: 'package.json', note: 'found' },
        { file: 'package.json', note: 'no packageManager field or lock file; defaulting to npm' },
        { file: 'package.json', note: 'dependency: vue' },
      ],
      facts: { packageManager: 'npm', packageManagerSource: 'default', scripts: {}, monorepo: false, packageName: 'no-scripts' },
    });
    expect(suggestions).toEqual([]);
  });

  it('default pm gives medium-confidence suggestions', async () => {
    const ctx = await makeContext('no-scripts');
    const d = await nodeAdapter.detect(ctx);
    const out = await nodeAdapter.suggestProfiles({ ...d!, facts: { ...d!.facts, scripts: { dev: 'x' } } }, ctx);
    expect(out[0]).toMatchObject({ confidence: 'medium', defaultCandidate: true });
  });
});

describe('packageManager field overrides lockfile', () => {
  it('prefers field', async () => {
    const { detection, suggestions } = await run('pm-field-overrides');
    expect(detection?.facts).toMatchObject({ packageManager: 'pnpm', packageManagerSource: 'field' });
    expect(detection?.evidence).toContainEqual({ file: 'package.json', note: 'packageManager field: pnpm@9.1.0' });
    expect(suggestions[0]!.command).toEqual({ type: 'argv', file: 'pnpm', args: ['run', 'dev'] });
    expect(suggestions[0]!.confidence).toBe('high');
  });
});

describe('monorepo', () => {
  it('flags monorepo and only suggests root scripts', async () => {
    const { detection, suggestions } = await run('monorepo');
    expect(detection?.facts).toMatchObject({ monorepo: true, packageName: 'mono', packageManager: 'npm' });
    expect(suggestions.map((s) => s.provenance.detail)).toEqual(['scripts.dev = turbo dev', 'scripts.build = turbo build']);
  });
});

describe('invalid-json', () => {
  it('returns low-confidence detection with parse error evidence and no suggestions', async () => {
    const { detection, suggestions } = await run('invalid-json');
    expect(detection?.confidence).toBe('low');
    expect(detection?.evidence).toHaveLength(1);
    expect(detection?.evidence[0]).toMatchObject({ file: 'package.json' });
    expect(detection?.evidence[0]!.note).toMatch(/^parse error: /);
    expect(detection?.facts).toMatchObject({ scripts: {}, monorepo: false });
    expect(suggestions).toEqual([]);
  });
});
