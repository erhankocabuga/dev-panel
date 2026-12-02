import { describe, expect, it } from 'vitest';
import type { CommandSpec, ProfileSuggestion } from '@devpanel/shared';
import { AppError } from '@devpanel/shared';
import {
  createProfileEngine, createUserProfile, updateUserProfile, fingerprint, parseProjectFile, recordTrust, resolveCwd,
  validateArgv, validateEnv, validateRelativeCwd, validateShellLine, type FolderInput, type UserProfile,
} from '../src/index.js';

const render = (c: CommandSpec) => (c.type === 'shell' ? c.line : [c.file, ...c.args].join(' '));
const engine = createProfileEngine({ platform: 'darwin', renderCommand: render });

const sug = (key: string, over: Partial<ProfileSuggestion> = {}): ProfileSuggestion => ({
  key, name: key, kind: 'dev', command: { type: 'argv', file: 'pnpm', args: ['run', key] },
  confidence: 'high', defaultCandidate: false, provenance: { file: 'package.json', detail: 'vite' }, ...over,
});

const base = (over: Partial<FolderInput> = {}): FolderInput => ({
  folderId: 'f1', folderName: 'app', folderRealPath: '/work/app', primaryAdapterId: 'node',
  suggestions: {}, projectFileText: null, userProfiles: [], userDefaultProfileId: null, trustRecords: [],
  reapproveAutoOnChange: true, ...over,
});

const user = (id: string, over: Partial<UserProfile> = {}): UserProfile => ({
  id: `user:${id}`, name: `u-${id}`, kind: 'custom', command: { type: 'shell', line: 'echo hi' }, cwd: '.', env: {},
  overrides: null, createdAt: '2026-01-01T00:00:00Z', ...over,
});

const pf = (profiles: unknown[], extra: object = {}) => JSON.stringify({ version: 1, profiles, ...extra });

describe('priority & overrides (AC-8)', () => {
  it('lists all three sources and hides overridden profile', () => {
    const input = base({
      suggestions: { node: [sug('script:dev')] },
      projectFileText: pf([{ id: 'dev', name: 'Dev', kind: 'dev', command: 'pnpm dev' }]),
      userProfiles: [user('1', { overrides: 'file:dev' }), user('2', { overrides: 'auto:node:script:dev' })],
    });
    const { profiles } = engine.listProfiles(input);
    expect(profiles.map((p) => p.id)).toEqual(['user:1', 'user:2']);
    const plain = engine.listProfiles({ ...input, userProfiles: [] }).profiles;
    expect(plain.map((p) => [p.id, p.source])).toEqual([['file:dev', 'file'], ['auto:node:script:dev', 'auto']]);
  });
  it('user profiles work with broken project file and unrecognised folder', () => {
    const r = engine.listProfiles(base({ primaryAdapterId: null, projectFileText: '{nope', userProfiles: [user('1')] }));
    expect(r.profiles).toHaveLength(1);
    expect(r.warnings).toHaveLength(1);
  });
  it('lists suggestions of non-primary adapters too', () => {
    const r = engine.listProfiles(base({ suggestions: { node: [sug('a')], python: [sug('b')] } }));
    expect(r.profiles.map((p) => p.id).sort()).toEqual(['auto:node:a', 'auto:python:b']);
  });
});

describe('project file parsing (AC-9)', () => {
  it('rejects cwd ../.. with warning and keeps the others', () => {
    const r = parseProjectFile(pf([
      { id: 'x', name: 'X', kind: 'dev', command: 'a', cwd: '../..' },
      { id: 'ok', name: 'OK', kind: 'dev', command: 'b' },
    ]), 'darwin');
    expect(r.profiles.map((p) => p.id)).toEqual(['ok']);
    expect(r.warnings).toEqual(["Profile 'x' skipped: cwd escapes the folder"]);
  });
  it('null, oversize, bad json, bad version', () => {
    expect(parseProjectFile(null, 'darwin')).toEqual({ profiles: [], defaultProfile: null, warnings: [] });
    expect(parseProjectFile('x'.repeat(256 * 1024 + 1), 'darwin').warnings).toHaveLength(1);
    expect(parseProjectFile('{', 'darwin').warnings).toHaveLength(1);
    expect(parseProjectFile('{"version":2,"profiles":[]}', 'darwin').warnings).toHaveLength(1);
  });
  it('invalid id, duplicates, injection, unknown fields', () => {
    const r = parseProjectFile(pf([
      { id: 'Bad', name: 'x', kind: 'dev', command: 'a' },
      { id: 'a', name: 'A', kind: 'dev', command: 'a', extra: 1 },
      { id: 'a', name: 'A2', kind: 'dev', command: 'b' },
      { id: 'n', name: 'N', kind: 'dev', command: 'a\nrm -rf /' },
    ], { defaultProfile: 'a' }), 'darwin');
    expect(r.profiles.map((p) => p.name)).toEqual(['A']);
    expect(r.warnings).toHaveLength(3);
    expect(r.defaultProfile).toBe('a');
  });
  it('platform-specific commands', () => {
    const text = pf([{ id: 't', name: 'T', kind: 'test', command: { win32: 'run.cmd' } }]);
    const mac = parseProjectFile(text, 'darwin').profiles[0]!;
    expect(mac.available).toBe(false);
    expect(parseProjectFile(text, 'win32').profiles[0]).toMatchObject({ available: true, line: 'run.cmd' });
    const input = base({ projectFileText: text });
    expect(engine.listProfiles(input).profiles[0]!.availableOnThisPlatform).toBe(false);
    expect(engine.resolve(input, 'file:t').kind).toBe('invalid');
  });
});

describe('default selection', () => {
  it('user default beats project default beats auto', () => {
    const input = base({
      suggestions: { node: [sug('dev', { defaultCandidate: true })] },
      projectFileText: pf([{ id: 'p', name: 'P', kind: 'dev', command: 'x' }], { defaultProfile: 'p' }),
      userProfiles: [user('1')], userDefaultProfileId: 'user:1',
    });
    expect(engine.resolve(input).kind).toBe('launch');
    expect((engine.resolve(input) as { profile: { id: string } }).profile.id).toBe('user:1');
    const noUser = { ...input, userDefaultProfileId: 'user:gone' };
    expect(engine.resolve(noUser)).toMatchObject({ kind: 'needsApproval', profile: { id: 'file:p' } });
    const auto = { ...noUser, projectFileText: null };
    expect(engine.resolve(auto)).toMatchObject({ profile: { id: 'auto:node:dev' } });
  });
  it('never picks the first: no default candidate among many -> needsChoice', () => {
    const input = base({ suggestions: { node: [sug('a'), sug('b')] } });
    expect(engine.resolve(input).kind).toBe('needsChoice');
  });
  it('defaultCandidate of a non-primary adapter or low confidence is ignored', () => {
    expect(engine.resolve(base({ suggestions: { python: [sug('a', { defaultCandidate: true })], node: [sug('b')] } })).kind).toBe('needsChoice');
    expect(engine.resolve(base({ suggestions: { node: [sug('a', { defaultCandidate: true, confidence: 'medium' }), sug('b')] } })).kind).toBe('needsChoice');
  });
  it('two runnable .NET projects -> choice (AC-7)', () => {
    const dn = (k: string) => sug(k, { command: { type: 'argv', file: 'dotnet', args: ['run', '--project', k] } });
    const out = engine.resolve(base({ primaryAdapterId: 'dotnet', suggestions: { dotnet: [dn('Api'), dn('Worker')] } }));
    expect(out.kind).toBe('needsChoice');
  });
  it('0 -> needsProfile; single high -> used; single low -> choice', () => {
    expect(engine.resolve(base()).kind).toBe('needsProfile');
    expect(engine.resolve(base({ suggestions: { node: [sug('a')] } })).kind).toBe('needsApproval');
    expect(engine.resolve(base({ suggestions: { node: [sug('a', { confidence: 'low' })] } })).kind).toBe('needsChoice');
  });
  it('explicit unknown profile -> invalid; marks isDefault', () => {
    expect(engine.resolve(base(), 'user:zzz').kind).toBe('invalid');
    const l = engine.listProfiles(base({ suggestions: { node: [sug('a', { defaultCandidate: true }), sug('b')] } })).profiles;
    expect(l.map((p) => p.isDefault)).toEqual([true, false]);
  });
});

describe('trust (AC-5, AC-6)', () => {
  const input = (detail: string, extra: Partial<FolderInput> = {}) =>
    base({ suggestions: { node: [sug('script:dev', { defaultCandidate: true, provenance: { file: 'package.json', detail } })] }, ...extra });

  it('first run needsApproval, then launch after recordTrust; user profiles launch directly', () => {
    const first = engine.resolve(input('vite'));
    if (first.kind !== 'needsApproval') throw new Error('expected needsApproval');
    expect(first.preview).toMatchObject({ reason: 'firstRun', cwd: '/work/app', commandLine: 'pnpm run script:dev', previousCommand: null });
    const records = recordTrust([], {
      folderId: 'f1', folderRealPath: '/work/app', profileId: first.profile.id, fingerprint: first.fingerprint,
      approvedCommand: first.preview.commandLine, approvedDetail: 'vite',
    }, new Date('2026-01-01T00:00:00Z'));
    expect(engine.resolve(input('vite', { trustRecords: records })).kind).toBe('launch');
    expect(engine.resolve(base({ userProfiles: [user('1')] }), 'user:1').kind).toBe('launch');

    const changed = engine.resolve(input('vite --host evil', { trustRecords: records }));
    if (changed.kind !== 'needsApproval') throw new Error('expected needsApproval');
    expect(changed.profile.trust).toBe('changed');
    expect(changed.preview).toMatchObject({ reason: 'changed', previousCommand: 'pnpm run script:dev', previousDetail: 'vite' });
  });
  it('record key includes folder real path', () => {
    const first = engine.resolve(input('vite'));
    if (first.kind !== 'needsApproval') throw new Error();
    const rec = recordTrust([], { folderId: 'f1', folderRealPath: '/other', profileId: first.profile.id, fingerprint: first.fingerprint, approvedCommand: 'x', approvedDetail: null }, 'now');
    expect(engine.resolve(input('vite', { trustRecords: rec })).kind).toBe('needsApproval');
  });
  it('recordTrust replaces same key', () => {
    const a = { folderId: 'f', folderRealPath: '/p', profileId: 'x', fingerprint: 'sha256:aa', approvedCommand: 'c', approvedDetail: null };
    const r1 = recordTrust([], a, 't1');
    const r2 = recordTrust(r1, { ...a, fingerprint: 'sha256:bb' }, 't2');
    expect(r2).toHaveLength(1);
    expect(r2[0]).toMatchObject({ fingerprint: 'sha256:bb', approvedAt: 't2' });
    expect(r1[0]!.fingerprint).toBe('sha256:aa');
  });
  it('reapproveAutoOnChange=false trusts changed auto but never file profiles', () => {
    const rec = (profileId: string) => [{ folderId: 'f1', folderRealPath: '/work/app', profileId, fingerprint: 'sha256:old', approvedCommand: 'old', approvedDetail: null, approvedAt: 't' }];
    const auto = engine.resolve(input('new', { trustRecords: rec('auto:node:script:dev'), reapproveAutoOnChange: false }));
    expect(auto.kind).toBe('launch');
    const unapprovedAuto = engine.resolve(input('new', { reapproveAutoOnChange: false }));
    expect(unapprovedAuto.kind).toBe('needsApproval');
    const file = engine.resolve(base({
      projectFileText: pf([{ id: 'dev', name: 'D', kind: 'dev', command: 'x' }]),
      trustRecords: rec('file:dev'), reapproveAutoOnChange: false,
    }), 'file:dev');
    expect(file).toMatchObject({ kind: 'needsApproval', profile: { trust: 'changed' } });
  });
  it('fingerprint changes with script body, env, cwd and is stable', () => {
    const f = (sourceDetail: string | null, env = {}, cwd = '.') => fingerprint({ command: { type: 'shell', line: 'a' }, cwd, env, sourceDetail });
    expect(f('x')).toBe(f('x'));
    expect(f('x')).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(f('x')).not.toBe(f('y'));
    expect(f('x')).not.toBe(f('x', { A: '1' }));
    expect(f('x')).not.toBe(f('x', {}, 'sub'));
  });
});

describe('launch spec & preview', () => {
  it('builds spec with title and labels; win32 preview cwd uses backslashes', () => {
    const input = base({ userProfiles: [user('1', { cwd: 'sub/dir', env: { A: '1' } })] });
    const spec = engine.buildLaunchSpec(input, 'user:1', '/work/app/sub/dir');
    expect(spec).toMatchObject({ cwd: '/work/app/sub/dir', env: { A: '1' }, title: 'app · u-1', command: { type: 'shell', line: 'echo hi' } });
    expect(spec.labels).toMatchObject({ folderId: 'f1', profileId: 'user:1' });
    expect(spec.labels['fingerprint']).toMatch(/^sha256:/);
    const win = createProfileEngine({ platform: 'win32', renderCommand: render });
    const p = win.previewFor(base({ folderRealPath: 'C:\\w\\app', userProfiles: [user('1', { cwd: 'sub/dir' })] }), 'user:1');
    expect(p!.cwd).toBe('C:\\w\\app\\sub\\dir');
    expect(engine.previewFor(base(), 'nope')).toBeNull();
  });
});

describe('validation', () => {
  it('shell line', () => {
    expect(validateShellLine('echo a\tb').ok).toBe(true);
    for (const bad of ['', '   ', 'a\nb', 'a\rb', 'a\x00b', 'a\x1bb', 'a\x7fb', 'x'.repeat(4097)]) expect(validateShellLine(bad).ok).toBe(false);
    expect(validateShellLine('x'.repeat(4096)).ok).toBe(true);
  });
  it('argv & env', () => {
    expect(validateArgv('node', ['a']).ok).toBe(true);
    expect(validateArgv('').ok).toBe(false);
    expect(validateArgv('node', ['a\0']).ok).toBe(false);
    expect(validateEnv({ A_1: 'x', _b: '' }).ok).toBe(true);
    expect(validateEnv({ '1A': 'x' }).ok).toBe(false);
    expect(validateEnv({ 'A-B': 'x' }).ok).toBe(false);
    expect(validateEnv({ A: 'x\0' }).ok).toBe(false);
  });
  it('relative cwd', () => {
    for (const ok of ['.', '', 'a/b', 'a/../b', './x']) expect(validateRelativeCwd(ok).ok).toBe(true);
    for (const bad of ['..', '../x', '../..', 'a/../../b', '/etc', 'C:\\x', 'C:x', '\\\\srv\\s', '..\\x']) expect(validateRelativeCwd(bad).ok).toBe(false);
  });
  it('resolveCwd detects symlink escape', async () => {
    const fake = (map: Record<string, string>) => async (p: string) => {
      if (!(p in map)) throw new Error('ENOENT');
      return map[p]!;
    };
    await expect(resolveCwd('/w/app', 'sub', fake({ '/w/app/sub': '/w/app/sub' }))).resolves.toBe('/w/app/sub');
    await expect(resolveCwd('/w/app', '.', fake({ '/w/app': '/w/app' }))).resolves.toBe('/w/app');
    await expect(resolveCwd('/w/app', 'link', fake({ '/w/app/link': '/etc' }))).rejects.toMatchObject({ code: 'PROFILE_INVALID' });
    await expect(resolveCwd('/w/app', 'link', fake({ '/w/app/link': '/w/app-evil' }))).rejects.toBeInstanceOf(AppError);
    await expect(resolveCwd('/w/app', 'gone', fake({}))).rejects.toMatchObject({ code: 'CWD_MISSING' });
    await expect(resolveCwd('/w/app', '../x', fake({}))).rejects.toMatchObject({ code: 'PROFILE_INVALID' });
  });
  it('user profile helpers validate', () => {
    const p = createUserProfile({ name: 'N', kind: 'dev', line: 'ls' }, new Date('2026-01-01T00:00:00Z'), 'abc');
    expect(p).toMatchObject({ id: 'user:abc', cwd: '.', createdAt: '2026-01-01T00:00:00.000Z', overrides: null });
    expect(() => createUserProfile({ name: 'N', kind: 'dev', line: 'ls\nrm' }, new Date(), 'x')).toThrow(AppError);
    expect(() => createUserProfile({ name: 'N', kind: 'dev', line: 'ls', env: { '1': 'x' } }, new Date(), 'x')).toThrow(AppError);
    expect(() => updateUserProfile(p, { name: 'N', kind: 'dev', line: 'ls', cwd: '../x' })).toThrow(AppError);
    expect(updateUserProfile(p, { name: 'M', kind: 'test', line: 'pwd' })).toMatchObject({ id: 'user:abc', name: 'M', command: { line: 'pwd' } });
  });
});
