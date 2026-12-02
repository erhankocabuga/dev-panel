import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPlatformAdapter, type FsImpl } from '@devpanel/platform';
import { EditorService, type FolderAccess, type SpawnFn } from './editor-service.js';
import { JsonStore } from '../stores/json-store.js';
import { EditorsFile, defaultEditorsFile } from '../stores/editor-store.js';

const APPS = '/Applications';
const VSCODE = `${APPS}/Visual Studio Code.app/Contents/Resources/app/bin/code`;
const CURSOR = `${APPS}/Cursor.app/Contents/Resources/app/bin/cursor`;
const RIDER = `${APPS}/Rider.app`;
const WEBSTORM = `${APPS}/WebStorm.app`;
const ZED = `${APPS}/Zed.app/Contents/MacOS/cli`;

let dir: string;
let installed: Set<string>;
let spawned: { file: string; args: string[] }[];
const spawnFn: SpawnFn = (file, args) => {
  spawned.push({ file, args });
  return { on: () => undefined, unref: () => {} };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dp-editors-'));
  installed = new Set();
  spawned = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function make(folders?: Partial<FolderAccess>) {
  const fs: FsImpl = { exists: (p) => installed.has(p), readdir: () => [], mkdir: () => {}, chmod: () => {} };
  const platform = createPlatformAdapter({ platform: 'darwin', homedir: '/Users/u', tmpdir: dir, fsImpl: fs, which: () => null });
  const file = join(dir, 'editors.json');
  const store = new JsonStore(file, EditorsFile, () => defaultEditorsFile());
  const preferred = new Map<string, string>();
  const access: FolderAccess = {
    path: (id) => `/proj/${id}`,
    view: async (id) => ({ path: `/proj/${id}`, solutions: id === 'sln' ? ['a.sln', 'src/b.sln'] : [] }),
    preferredSolution: (id) => preferred.get(id) ?? null,
    setPreferredSolution: async (id, rel) => void preferred.set(id, rel),
    ...folders,
  };
  const service = new EditorService({ platform, store, folders: access, log: () => {}, spawn: spawnFn, exists: (p) => installed.has(p), now: () => new Date('2026-01-01T00:00:00Z') });
  return { service, store, file, preferred };
}

describe('EditorService.rescan', () => {
  it('lists found editors; only the default editor is shown in the project list at first', async () => {
    installed.add(VSCODE).add(CURSOR).add(RIDER).add(WEBSTORM);
    const { service, store } = make();
    await store.load();
    const s = await service.rescan();
    expect(s.editors.map((e) => e.id)).toEqual(['vscode', 'cursor', 'rider', 'webstorm']);
    const by = Object.fromEntries(s.editors.map((e) => [e.id, e]));
    expect(by['vscode']).toMatchObject({ showInList: true, isDefault: true, supportsWorkspace: true, path: VSCODE, source: 'known' });
    expect(by['vscode']).toMatchObject({ custom: false });
    expect(s.missingCustom).toEqual([]);
    expect(by['rider']).toMatchObject({ showInList: false, opensSolutions: true });
    expect(by['cursor']?.showInList).toBe(false);
    expect(by['webstorm']?.showInList).toBe(false);
    expect(s.defaultEditorId).toBe('vscode');
    expect(store.get().editors['vscode']?.lastSeenAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('a never-found editor is not listed; the default is shown in the list when it is another editor', async () => {
    installed.add(CURSOR);
    const { service, store } = make();
    await store.load();
    const s = await service.rescan();
    expect(s.editors.map((e) => e.id)).toEqual(['cursor']);
    expect(s.defaultEditorId).toBe('cursor');
    expect(s.editors[0]).toMatchObject({ isDefault: true, showInList: true });
  });

  it('missing editors are not listed, their preference is kept and restored when they reappear', async () => {
    installed.add(VSCODE).add(CURSOR).add(ZED);
    const { service, store } = make();
    await store.load();
    await service.rescan();
    await service.update('zed', { showInList: true });
    await service.update('vscode', { showInList: false });
    installed.delete(ZED);
    installed.delete(VSCODE);
    const s = await service.rescan();
    expect(s.editors.map((e) => e.id)).toEqual(['cursor']);
    expect(store.get().editors['zed']).toMatchObject({ showInList: true, path: ZED });
    await expect(service.update('zed', { showInList: false })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    installed.add(ZED).add(VSCODE);
    const again = await service.rescan();
    const by = Object.fromEntries(again.editors.map((e) => [e.id, e]));
    expect(by['zed']?.showInList).toBe(true);
    expect(by['vscode']?.showInList).toBe(false);
  });

  it('default: user choice kept while available, then vscode, then first available; null if none', async () => {
    installed.add(VSCODE).add(CURSOR);
    const { service, store } = make();
    await store.load();
    await service.rescan();
    expect((await service.setDefault('cursor')).defaultEditorId).toBe('cursor');
    expect((await service.rescan()).defaultEditorId).toBe('cursor');
    installed.delete(CURSOR);
    expect((await service.rescan()).defaultEditorId).toBe('vscode');
    installed.delete(VSCODE);
    installed.add(CURSOR);
    expect((await service.rescan()).defaultEditorId).toBe('cursor');
    installed.delete(CURSOR);
    const none = await service.rescan();
    expect(none.defaultEditorId).toBeNull();
    expect(none.editors).toEqual([]);
    await expect(service.setDefault('cursor')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('without vscode, Rider is the default even when an earlier registry editor is found', async () => {
    installed.add(CURSOR).add(WEBSTORM).add(RIDER).add(ZED);
    const { service, store } = make();
    await store.load();
    const s = await service.rescan();
    expect(s.defaultEditorId).toBe('rider');
    expect(s.editors.filter((e) => e.showInList).map((e) => e.id)).toEqual(['rider']);
  });

  it('without vscode and rider, the first detected editor is the default', async () => {
    installed.add(WEBSTORM).add(CURSOR).add(ZED);
    const { service, store } = make();
    await store.load();
    expect((await service.rescan()).defaultEditorId).toBe('cursor');
  });

  it('update only changes showInList and rejects unknown or unlisted editors', async () => {
    installed.add(VSCODE).add(CURSOR);
    const { service, store } = make();
    await store.load();
    await service.rescan();
    const s = await service.update('cursor', { showInList: true });
    expect(s.editors.find((e) => e.id === 'cursor')?.showInList).toBe(true);
    expect(store.get().editors['cursor']).toMatchObject({ manualPath: null, enabled: true });
    await expect(service.update('zed', { showInList: true })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(service.update('nope', { showInList: true })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('parses a legacy editors.json that still has manualPath and enabled', () => {
    const parsed = EditorsFile.parse({ schemaVersion: 1, editors: { vscode: { path: '/p', source: 'known', manualPath: '/m', enabled: false, showInList: true } } });
    expect(parsed.editors['vscode']).toMatchObject({ path: '/p', showInList: true });
  });

  it('persists to editors.json', async () => {
    installed.add(VSCODE);
    const { service, store, file } = make();
    await store.load();
    await service.rescan();
    const saved = JSON.parse(await readFile(file, 'utf8')) as EditorsFile;
    expect(saved.schemaVersion).toBe(1);
    expect(saved.defaultEditorId).toBe('vscode');
    expect(saved.editors['vscode']).toMatchObject({ path: VSCODE, source: 'known', showInList: true });
  });
});

describe('EditorService.open', () => {
  async function ready() {
    installed.add(VSCODE).add(RIDER).add(WEBSTORM);
    const ctx = make();
    await ctx.store.load();
    await ctx.service.rescan();
    return ctx;
  }

  it('opens one folder', async () => {
    const { service } = await ready();
    await service.open('vscode', ['a']);
    expect(spawned).toEqual([{ file: VSCODE, args: ['/proj/a'] }]);
    await service.open('webstorm', ['a']);
    expect(spawned[1]).toEqual({ file: 'open', args: ['-na', WEBSTORM, '--args', '/proj/a'] });
  });

  it('solution editors open the solution: given > preferred > first > folder', async () => {
    const { service, preferred } = await ready();
    await service.open('rider', ['sln']);
    expect(spawned[0]!.args).toEqual(['-na', RIDER, '--args', '/proj/sln/a.sln']);
    await service.open('rider', ['sln'], 'src/b.sln');
    expect(spawned[1]!.args.at(-1)).toBe('/proj/sln/src/b.sln');
    expect(preferred.get('sln')).toBe('src/b.sln');
    await service.open('rider', ['sln']);
    expect(spawned[2]!.args.at(-1)).toBe('/proj/sln/src/b.sln');
    await service.open('rider', ['sln'], '../evil.sln');
    expect(spawned[3]!.args.at(-1)).toBe('/proj/sln/src/b.sln');
    expect(preferred.get('sln')).toBe('src/b.sln');
    await service.open('rider', ['plain']);
    expect(spawned[4]!.args.at(-1)).toBe('/proj/plain');
  });

  it('several folders: workspace file for vscode family, rejected otherwise', async () => {
    const { service } = await ready();
    await service.open('vscode', ['a', 'b', 'a']);
    const target = spawned[0]!.args[0]!;
    expect(target.endsWith('.code-workspace')).toBe(true);
    expect(JSON.parse(await readFile(target, 'utf8'))).toEqual({ folders: [{ path: '/proj/a' }, { path: '/proj/b' }] });
    await expect(service.open('webstorm', ['a', 'b'])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(service.open('rider', ['a', 'b'])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(spawned).toHaveLength(1);
  });

  it('unavailable or unlisted editors fail with IDE_NOT_FOUND', async () => {
    const { service } = await ready();
    installed.delete(WEBSTORM);
    await service.rescan();
    await expect(service.open('webstorm', ['a'])).rejects.toMatchObject({ code: 'IDE_NOT_FOUND', message: 'WebStorm was not found. Check Settings › Editors.' });
    await expect(service.open('zed', ['a'])).rejects.toMatchObject({ code: 'IDE_NOT_FOUND' });
    installed.delete(RIDER);
    await service.rescan();
    await expect(service.open('rider', ['a'])).rejects.toMatchObject({ code: 'IDE_NOT_FOUND' });
    await expect(service.open('nope', ['a'])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});

describe('EditorService custom editors', () => {
  const NPP = `${APPS}/Notepad++.app`;
  const BBEDIT = `${APPS}/BBEdit.app`;

  async function ready() {
    installed.add(VSCODE);
    const ctx = make();
    await ctx.store.load();
    await ctx.service.rescan();
    return ctx;
  }

  it('adds an editor: default name from the file name, listed after registry editors, showInList true', async () => {
    installed.add(NPP);
    const { service, store } = await ready();
    const s = await service.addCustom({ path: NPP });
    expect(s.editors.map((e) => e.name)).toEqual(['VS Code', 'Notepad++']);
    const added = s.editors[1]!;
    expect(added).toMatchObject({ custom: true, family: 'custom', path: NPP, showInList: true, supportsWorkspace: false, opensSolutions: false, isDefault: false });
    expect(added.id).toMatch(/^custom-[0-9a-f]{8}$/);
    expect(store.get().custom[added.id]).toMatchObject({ name: 'Notepad++', path: NPP, showInList: true, addedAt: '2026-01-01T00:00:00.000Z' });
    installed.add(BBEDIT);
    const named = await service.addCustom({ path: BBEDIT, name: '  My BB  ' });
    expect(named.editors.at(-1)?.name).toBe('My BB');
  });

  it('rejects an empty or missing path and duplicates, with messages for the dialog', async () => {
    installed.add(NPP);
    const { service } = await ready();
    await expect(service.addCustom({ path: '  ' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(service.addCustom({ path: '/nope.app' })).rejects.toMatchObject({ code: 'INVALID_INPUT', message: expect.stringContaining('does not exist') });
    await service.addCustom({ path: NPP });
    await expect(service.addCustom({ path: NPP, name: 'again' })).rejects.toMatchObject({ code: 'INVALID_INPUT', message: expect.stringContaining('already added') });
  });

  it('a missing custom editor is not listed but stays stored, is returned in missingCustom and comes back', async () => {
    installed.add(NPP);
    const { service, store } = await ready();
    const id = (await service.addCustom({ path: NPP })).editors[1]!.id;
    installed.delete(NPP);
    const gone = await service.rescan();
    expect(gone.editors.map((e) => e.id)).toEqual(['vscode']);
    expect(gone.missingCustom.map((e) => e.id)).toEqual([id]);
    expect(store.get().custom[id]).toBeDefined();
    await expect(service.update(id, { showInList: false })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(service.open(id, ['a'])).rejects.toMatchObject({ code: 'IDE_NOT_FOUND' });
    installed.add(NPP);
    const back = await service.list();
    expect(back.editors.map((e) => e.id)).toEqual(['vscode', id]);
    expect(back.missingCustom).toEqual([]);
    installed.delete(NPP);
    const removed = await service.removeCustom(id);
    expect(removed.missingCustom).toEqual([]);
    expect(store.get().custom).toEqual({});
  });

  it('update, setDefault and remove work; removing the default falls back by the usual rule', async () => {
    installed.add(NPP).add(CURSOR);
    const { service } = await ready();
    const id = (await service.addCustom({ path: NPP })).editors.find((e) => e.custom)!.id;
    expect((await service.update(id, { showInList: false })).editors.find((e) => e.id === id)?.showInList).toBe(false);
    expect((await service.setDefault(id)).defaultEditorId).toBe(id);
    const after = await service.removeCustom(id);
    expect(after.defaultEditorId).toBe('vscode');
    expect(after.editors.some((e) => e.custom)).toBe(false);
    await expect(service.removeCustom(id)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(service.removeCustom('vscode')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('a custom editor can be the only editor and then is the default', async () => {
    installed.add(NPP);
    const ctx = make();
    await ctx.store.load();
    await ctx.service.rescan();
    expect((await ctx.service.addCustom({ path: NPP })).defaultEditorId).toMatch(/^custom-/);
  });

  it('opens one folder with open -a for .app bundles and spawns executables directly; several folders are rejected', async () => {
    installed.add(NPP).add('/usr/local/bin/mate');
    const { service } = await ready();
    const app = (await service.addCustom({ path: NPP })).editors.find((e) => e.custom)!.id;
    const bin = (await service.addCustom({ path: '/usr/local/bin/mate' })).editors.find((e) => e.path === '/usr/local/bin/mate')!;
    expect(bin.name).toBe('mate');
    await service.open(app, ['a']);
    expect(spawned[0]).toEqual({ file: 'open', args: ['-a', NPP, '/proj/a'] });
    await service.open(bin.id, ['sln']);
    expect(spawned[1]).toEqual({ file: '/usr/local/bin/mate', args: ['/proj/sln'] });
    await expect(service.open(app, ['a', 'b'])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(spawned).toHaveLength(2);
  });

  it('loads an editors.json from before custom editors existed', () => {
    expect(EditorsFile.parse({ schemaVersion: 1, editors: {} }).custom).toEqual({});
  });
});
