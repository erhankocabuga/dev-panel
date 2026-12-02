import type { DetectContext, DirEntry, RuntimeAdapter } from '@devpanel/detector';
import type { Detection, ProfileSuggestion } from '@devpanel/shared';
import { parseCsproj, parseSln, parseSlnx, type ProjectInfo } from './xml.js';

const IGNORED_DIRS = new Set(['bin', 'obj', 'node_modules']);
const MAX_DEPTH = 2;
const MAX_PROJECTS = 200;

const lower = (s: string): string => s.toLowerCase();
const isSolutionFile = (n: string): boolean => /\.(sln|slnx)$/i.test(n);
const isCsproj = (n: string): boolean => /\.csproj$/i.test(n);
const isIgnoredDir = (n: string): boolean => n.startsWith('.') || IGNORED_DIRS.has(lower(n));
const baseName = (p: string): string => (p.split('/').pop() ?? p).replace(/\.[^.]+$/, '');
const dirName = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);

interface ProjectFact {
  path: string;
  sdk: string | null;
  runnable: boolean;
  test: boolean;
  framework: 'aspnetcore' | 'blazor' | 'worker' | null;
}

function classify(path: string, info: ProjectInfo): ProjectFact {
  const sdk = info.sdk ? lower(info.sdk) : '';
  const test = info.isTestProject || info.hasTestSdkPackage;
  const ot = info.outputType ? lower(info.outputType) : '';
  const web = sdk === 'microsoft.net.sdk.web';
  const worker = sdk === 'microsoft.net.sdk.worker';
  const blazor = sdk === 'microsoft.net.sdk.blazorwebassembly';
  const runnable = !test && (web || worker || blazor || ot === 'exe' || ot === 'winexe');
  const framework = web ? 'aspnetcore' : blazor ? 'blazor' : worker ? 'worker' : null;
  return { path, sdk: info.sdk, runnable, test, framework };
}

async function discoverProjects(ctx: DetectContext): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string, depth: number, entries: readonly DirEntry[]): Promise<void> => {
    for (const e of entries) {
      if (e.kind === 'file' && isCsproj(e.name)) found.push(join(dir, e.name));
    }
    if (depth >= MAX_DEPTH) return;
    for (const e of entries) {
      if (ctx.signal.aborted || found.length >= MAX_PROJECTS) return;
      if (e.kind !== 'dir' || isIgnoredDir(e.name)) continue;
      const sub = join(dir, e.name);
      let children: DirEntry[];
      try {
        children = await ctx.fs.list(sub);
      } catch {
        continue;
      }
      await walk(sub, depth + 1, children);
    }
  };
  await walk('', 0, ctx.entries);
  return found;
}

async function readLaunchProfiles(ctx: DetectContext, projectPath: string): Promise<string[]> {
  const file = join(join(dirName(projectPath), 'Properties'), 'launchSettings.json');
  let data: unknown = null;
  try {
    data = await ctx.fs.readJson(file);
    if (data === null) {
      const text = await ctx.fs.readText(file);
      if (text !== null) {
        const cleaned = text
          .replace(/^﻿/, '')
          .replace(/("(?:[^"\\]|\\.)*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_m, str: string | undefined) => str ?? '')
          .replace(/,(\s*[}\]])/g, '$1');
        data = JSON.parse(cleaned);
      }
    }
  } catch {
    return [];
  }
  const profiles = (data as { profiles?: unknown } | null)?.profiles;
  if (!profiles || typeof profiles !== 'object') return [];
  const names: string[] = [];
  for (const [name, def] of Object.entries(profiles as Record<string, unknown>)) {
    const cmd = (def as { commandName?: unknown } | null)?.commandName;
    if (typeof cmd === 'string' && cmd === 'Project') names.push(name);
  }
  return names;
}

function uniq(values: string[]): string[] {
  return [...new Set(values)];
}

export const dotnetAdapter: RuntimeAdapter = {
  id: 'dotnet',
  displayName: '.NET',
  apiVersion: 1,
  signatureFiles: ['*.sln', '*.slnx', '*.csproj', 'global.json'],

  matches(entries) {
    return entries.some(
      (e) =>
        (e.kind === 'file' && (isSolutionFile(e.name) || isCsproj(e.name))) ||
        (e.kind === 'dir' && e.name === 'src'),
    );
  },

  async detect(ctx) {
    const solutions = ctx.entries
      .filter((e) => e.kind === 'file' && isSolutionFile(e.name))
      .map((e) => e.name)
      .sort();

    const solutionProjects = new Map<string, string[]>();
    const projectPaths: string[] = [];
    for (const sln of solutions) {
      const text = await ctx.fs.readText(sln);
      const paths = text === null ? [] : /\.slnx$/i.test(sln) ? parseSlnx(text) : parseSln(text);
      solutionProjects.set(sln, paths);
      projectPaths.push(...paths);
    }
    projectPaths.push(...(await discoverProjects(ctx)));

    const facts: ProjectFact[] = [];
    const infos = new Map<string, ProjectInfo>();
    for (const p of uniq(projectPaths)) {
      if (ctx.signal.aborted) break;
      const text = await ctx.fs.readText(p);
      if (text === null) continue; // missing or oversized
      const info = parseCsproj(text);
      infos.set(p, info);
      facts.push(classify(p, info));
    }

    if (facts.length === 0 && solutions.length === 0) return null;

    const runnable = facts.filter((f) => f.runnable);
    const tests = facts.filter((f) => f.test);
    const launchProfiles: Record<string, string[]> = {};
    for (const f of runnable) {
      const names = await readLaunchProfiles(ctx, f.path);
      if (names.length > 0) launchProfiles[f.path] = names;
    }

    const frameworks = uniq(facts.map((f) => f.framework).filter((x): x is NonNullable<typeof x> => x !== null));
    const targetFrameworks = uniq(facts.flatMap((f) => infos.get(f.path)?.targetFrameworks ?? []));

    const evidence: Detection['evidence'] = [];
    for (const sln of solutions) {
      const n = solutionProjects.get(sln)?.length ?? 0;
      evidence.push({ file: sln, note: `${n} ${n === 1 ? 'project' : 'projects'}` });
    }
    for (const f of facts) {
      const bits = [f.sdk ? `Sdk=${f.sdk}` : 'no Sdk attribute'];
      if (f.runnable) bits.push('runnable');
      if (f.test) bits.push('test project');
      evidence.push({ file: f.path, note: bits.join(', ') });
    }

    return {
      adapterId: 'dotnet',
      runtime: 'dotnet',
      frameworks,
      confidence: solutions.length > 0 || runnable.length > 0 ? 'high' : 'medium',
      evidence,
      facts: {
        solutions,
        runnableProjects: runnable.map((f) => f.path),
        testProjects: tests.map((f) => f.path),
        targetFrameworks,
        launchProfiles,
        projects: facts.map((f) => ({ path: f.path, sdk: f.sdk })),
      },
    } satisfies Detection;
  },

  async suggestProfiles(detection) {
    const f = detection.facts as {
      solutions?: string[];
      runnableProjects?: string[];
      testProjects?: string[];
      launchProfiles?: Record<string, string[]>;
      projects?: { path: string; sdk: string | null }[];
    };
    const solutions = f.solutions ?? [];
    const runnable = f.runnableProjects ?? [];
    const tests = f.testProjects ?? [];
    const launch = f.launchProfiles ?? {};
    const sdkOf = (p: string): string | undefined => f.projects?.find((x) => x.path === p)?.sdk ?? undefined;
    const prov = (file: string, detail?: string): ProfileSuggestion['provenance'] =>
      detail === undefined ? { file } : { file, detail };
    const argv = (...args: string[]): ProfileSuggestion['command'] => ({ type: 'argv', file: 'dotnet', args });

    const out: ProfileSuggestion[] = [];
    const single = runnable.length === 1;

    for (const p of runnable) {
      const name = baseName(p);
      const detail = sdkOf(p) ? `Sdk=${sdkOf(p)}` : 'OutputType=Exe';
      out.push({
        key: `run:${p}`,
        name: `run ${name}`,
        kind: 'dev',
        command: argv('run', '--project', p),
        confidence: 'high',
        defaultCandidate: single,
        provenance: prov(p, detail),
      });
      for (const l of launch[p] ?? []) {
        out.push({
          key: `run:${p}:${l}`,
          name: `run ${name} (${l})`,
          kind: 'dev',
          command: argv('run', '--project', p, '--launch-profile', l),
          confidence: 'medium',
          defaultCandidate: false,
          provenance: prov(join(dirName(p), 'Properties/launchSettings.json'), `profile ${l}`),
        });
      }
      out.push({
        key: `watch:${p}`,
        name: `watch ${name}`,
        kind: 'watch',
        command: argv('watch', '--project', p),
        confidence: 'medium',
        defaultCandidate: false,
        provenance: prov(p, detail),
      });
    }

    if (tests.length > 0) {
      if (solutions.length === 1) {
        out.push({
          key: 'test',
          name: 'test',
          kind: 'test',
          command: argv('test', solutions[0]!),
          confidence: 'high',
          defaultCandidate: false,
          provenance: prov(solutions[0]!, `${tests.length} test ${tests.length === 1 ? 'project' : 'projects'}`),
        });
      } else {
        for (const t of tests) {
          out.push({
            key: `test:${t}`,
            name: tests.length === 1 ? 'test' : `test ${baseName(t)}`,
            kind: 'test',
            command: argv('test', t),
            confidence: 'high',
            defaultCandidate: false,
            provenance: prov(t, 'Microsoft.NET.Test.Sdk'),
          });
        }
      }
    }

    const projects = (f.projects ?? []).map((x) => x.path);
    const buildTargets: string[] =
      solutions.length > 0 ? solutions : runnable.length > 0 ? runnable : projects;
    for (const t of buildTargets) {
      out.push({
        key: buildTargets.length === 1 ? 'build' : `build:${t}`,
        name: buildTargets.length === 1 ? 'build' : `build ${baseName(t)}`,
        kind: 'build',
        command: argv('build', t),
        confidence: 'high',
        defaultCandidate: false,
        provenance: prov(t),
      });
    }

    return out;
  },
};
