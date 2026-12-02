import { describe, expect, it } from 'vitest';
import { dotnetAdapter } from '../src/index.js';
import { parseSln, parseSlnx, parseCsproj } from '../src/xml.js';
import { fixtureContext } from './helpers.js';

async function run(name: string) {
  const ctx = await fixtureContext(name);
  const detection = await dotnetAdapter.detect(ctx);
  const suggestions = detection ? await dotnetAdapter.suggestProfiles(detection, ctx) : [];
  return { ctx, detection, suggestions };
}

const keys = (s: { key: string }[]) => s.map((x) => x.key);

describe('metadata and matches', () => {
  it('declares identity', () => {
    expect(dotnetAdapter.id).toBe('dotnet');
    expect(dotnetAdapter.apiVersion).toBe(1);
  });
  it('matches on solution, csproj, or src dir', () => {
    const f = (name: string) => ({ name, kind: 'file' as const });
    expect(dotnetAdapter.matches([f('a.sln')])).toBe(true);
    expect(dotnetAdapter.matches([f('a.slnx')])).toBe(true);
    expect(dotnetAdapter.matches([f('A.CSPROJ')])).toBe(true);
    expect(dotnetAdapter.matches([{ name: 'src', kind: 'dir' }])).toBe(true);
    expect(dotnetAdapter.matches([f('package.json')])).toBe(false);
  });
});

describe('parsers', () => {
  it('normalises backslashes in .sln and skips solution folders', () => {
    const t = 'Project("{F}") = "A", "src\\A\\A.csproj", "{1}"\nProject("{2150}") = "src", "src", "{2}"';
    expect(parseSln(t)).toEqual(['src/A/A.csproj']);
  });
  it('reads .slnx', () => {
    expect(parseSlnx('<Solution><Project Path="a\\b.csproj"/><Project Path="c/d.csproj" /></Solution>')).toEqual([
      'a/b.csproj',
      'c/d.csproj',
    ]);
  });
  it('reads csproj fields and ignores comments', () => {
    const i = parseCsproj(`<Project Sdk='Microsoft.NET.Sdk'>
      <!-- <OutputType>Library</OutputType> -->
      <PropertyGroup><OutputType>Exe</OutputType><TargetFrameworks>net8.0;net9.0</TargetFrameworks><IsTestProject>true</IsTestProject></PropertyGroup>
      <ItemGroup><PackageReference Include="Foo" Version="1"/></ItemGroup></Project>`);
    expect(i).toMatchObject({ sdk: 'Microsoft.NET.Sdk', outputType: 'Exe', isTestProject: true, packages: ['Foo'] });
    expect(i.targetFrameworks).toEqual(['net8.0', 'net9.0']);
  });
});

describe('single-web-api', () => {
  it('detects root csproj and defaults to plain run', async () => {
    const { detection, suggestions } = await run('single-web-api');
    expect(detection).toMatchObject({
      adapterId: 'dotnet',
      runtime: 'dotnet',
      frameworks: ['aspnetcore'],
      confidence: 'high',
    });
    expect(detection!.facts).toMatchObject({
      solutions: [],
      runnableProjects: ['Api.csproj'],
      testProjects: [],
      targetFrameworks: ['net8.0'],
      launchProfiles: {},
    });
    expect(keys(suggestions)).toEqual(['run:Api.csproj', 'watch:Api.csproj', 'build']);
    const r = suggestions[0]!;
    expect(r).toMatchObject({
      kind: 'dev',
      command: { type: 'argv', file: 'dotnet', args: ['run', '--project', 'Api.csproj'] },
      defaultCandidate: true,
      provenance: { file: 'Api.csproj', detail: 'Sdk=Microsoft.NET.Sdk.Web' },
    });
    expect(suggestions[1]).toMatchObject({ kind: 'watch', defaultCandidate: false });
    expect(suggestions[2]!.command).toEqual({ type: 'argv', file: 'dotnet', args: ['build', 'Api.csproj'] });
  });
});

describe('sln-two-runnables', () => {
  it('detects solution, runnables, tests, launch profiles', async () => {
    const { detection, suggestions } = await run('sln-two-runnables');
    expect(detection!.confidence).toBe('high');
    expect(detection!.frameworks).toEqual(['aspnetcore', 'worker']);
    expect(detection!.facts).toEqual(
      expect.objectContaining({
        solutions: ['TT.Lmp.sln'],
        runnableProjects: ['src/Api/Api.csproj', 'src/Worker/Worker.csproj'],
        testProjects: ['tests/Api.Tests/Api.Tests.csproj'],
        targetFrameworks: ['net8.0'],
        launchProfiles: { 'src/Api/Api.csproj': ['http', 'https'] },
      }),
    );
    expect(detection!.evidence[0]).toEqual({ file: 'TT.Lmp.sln', note: '3 projects' });
    expect(keys(suggestions)).toEqual([
      'run:src/Api/Api.csproj',
      'run:src/Api/Api.csproj:http',
      'run:src/Api/Api.csproj:https',
      'watch:src/Api/Api.csproj',
      'run:src/Worker/Worker.csproj',
      'watch:src/Worker/Worker.csproj',
      'test',
      'build',
    ]);
  });
  it('has no default candidate (AC-7) and builds the right argv', async () => {
    const { suggestions } = await run('sln-two-runnables');
    expect(suggestions.some((s) => s.defaultCandidate)).toBe(false);
    const by = (k: string) => suggestions.find((s) => s.key === k)!;
    expect(by('run:src/Api/Api.csproj:https')).toMatchObject({
      confidence: 'medium',
      command: {
        type: 'argv',
        file: 'dotnet',
        args: ['run', '--project', 'src/Api/Api.csproj', '--launch-profile', 'https'],
      },
    });
    expect(by('test')).toMatchObject({
      kind: 'test',
      command: { args: ['test', 'TT.Lmp.sln'] },
      provenance: { file: 'TT.Lmp.sln' },
    });
    expect(by('build')).toMatchObject({ kind: 'build', command: { args: ['build', 'TT.Lmp.sln'] } });
    expect(by('run:src/Worker/Worker.csproj').provenance.detail).toBe('Sdk=Microsoft.NET.Sdk.Worker');
    expect(suggestions.some((s) => s.key.includes('IIS'))).toBe(false);
  });
});

describe('slnx-format', () => {
  it('reads project paths from .slnx', async () => {
    const { detection, suggestions } = await run('slnx-format');
    expect(detection!.facts).toMatchObject({
      solutions: ['App.slnx'],
      runnableProjects: ['src/Web/Web.csproj'],
      targetFrameworks: ['net8.0', 'net9.0'],
    });
    expect(keys(suggestions)).toEqual(['run:src/Web/Web.csproj', 'watch:src/Web/Web.csproj', 'build']);
    expect(suggestions[0]!.defaultCandidate).toBe(true);
    expect(suggestions[2]!.command).toMatchObject({ args: ['build', 'App.slnx'] });
  });
});

describe('class-library-only', () => {
  it('is medium confidence with only a build profile', async () => {
    const { detection, suggestions } = await run('class-library-only');
    expect(detection).toMatchObject({ confidence: 'medium', frameworks: [] });
    expect(detection!.facts).toMatchObject({ runnableProjects: [], testProjects: [], targetFrameworks: ['netstandard2.0'] });
    expect(keys(suggestions)).toEqual(['build']);
    expect(suggestions[0]!.command).toMatchObject({ args: ['build', 'Lib.csproj'] });
  });
});

describe('nested-src-no-sln', () => {
  it('finds src/Api/Api.csproj two levels down and skips obj', async () => {
    const ctx = await fixtureContext('nested-src-no-sln');
    expect(dotnetAdapter.matches(ctx.entries)).toBe(true);
    const { detection, suggestions } = await run('nested-src-no-sln');
    expect(detection!.facts).toMatchObject({ solutions: [], runnableProjects: ['src/Api/Api.csproj'] });
    expect(detection!.confidence).toBe('high');
    expect(keys(suggestions)).toEqual(['run:src/Api/Api.csproj', 'watch:src/Api/Api.csproj', 'build']);
    expect(suggestions[0]!.defaultCandidate).toBe(true);
  });
});

describe('blazor-wasm', () => {
  it('is runnable with the blazor framework', async () => {
    const { detection, suggestions } = await run('blazor-wasm');
    expect(detection!.frameworks).toEqual(['blazor']);
    expect(detection!.facts).toMatchObject({ runnableProjects: ['Client.csproj'] });
    expect(suggestions[0]).toMatchObject({ key: 'run:Client.csproj', defaultCandidate: true });
  });
});

describe('no project', () => {
  it('returns null when nothing is found', async () => {
    const ctx = await fixtureContext('single-web-api');
    const empty = { ...ctx, entries: [], fs: { ...ctx.fs, list: async () => [] } };
    expect(await dotnetAdapter.detect(empty)).toBeNull();
  });
});
