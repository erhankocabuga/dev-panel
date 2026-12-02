import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, join, posix, win32 } from 'node:path';
import { randomBytes } from 'node:crypto';
import { AppError, type EditorsState, type EditorView, type IdeLocation } from '@devpanel/shared';
import { EDITORS, editorById, editorSupportedOn, type EditorDef, type PlatformAdapter } from '@devpanel/platform';
import type { JsonStore } from '../stores/json-store.js';
import type { CustomEditorRecord, EditorRecord, EditorsFile } from '../stores/editor-store.js';

const WORKSPACE_TTL_MS = 7 * 24 * 3600 * 1000;

/** The slice of the folder service the editor service needs. */
export interface FolderAccess {
  /** Folder path; throws for unknown ids. */
  path(folderId: string): string;
  view(folderId: string): Promise<{ path: string; solutions: string[] } | null>;
  preferredSolution(folderId: string): string | null;
  setPreferredSolution(folderId: string, solution: string): Promise<void>;
}

export type SpawnFn = (file: string, args: string[], opts: { shell: boolean }) => { on(ev: 'error', cb: (e: Error) => void): unknown; unref(): void };

export interface EditorPatch {
  showInList?: boolean | undefined;
}

/** A file, or (macOS) an `.app` bundle directory. */
const defaultExists = (path: string): boolean => {
  try {
    const s = statSync(path);
    return s.isFile() || (s.isDirectory() && /\.app$/i.test(path));
  } catch {
    return false;
  }
};

/** `Notepad++.app` → `Notepad++`, `notepad++.exe` → `notepad++`. */
export function defaultEditorName(path: string): string {
  const base = basename(path.replace(/[\\/]+$/, '').replace(/\\/g, '/'));
  const ext = extname(base);
  return (ext ? base.slice(0, -ext.length) : base) || base;
}

const defaultSpawn: SpawnFn = (file, args, opts) =>
  spawn(file, args, { detached: true, stdio: 'ignore', shell: opts.shell, windowsHide: true });

/** Finds, remembers and launches editors without a shell. */
export class EditorService {
  private scanning: Promise<unknown> | null = null;
  /** Ids found by the latest scan; null until the first scan finished. */
  private found: Set<string> | null = null;
  private readonly spawnFn: SpawnFn;
  private readonly exists: (path: string) => boolean;

  constructor(
    private readonly opts: {
      platform: PlatformAdapter;
      store: JsonStore<typeof EditorsFile>;
      folders: FolderAccess;
      log: (msg: string) => void;
      spawn?: SpawnFn;
      now?: () => Date;
      /** Whether a custom editor path exists (file, or `.app` bundle). */
      exists?: (path: string) => boolean;
    },
  ) {
    this.spawnFn = opts.spawn ?? defaultSpawn;
    this.exists = opts.exists ?? defaultExists;
  }

  private get platform() {
    return this.opts.platform;
  }

  private supported(): EditorDef[] {
    return EDITORS.filter((d) => editorSupportedOn(d, this.platform.id));
  }

  private newRecord(): EditorRecord {
    return { path: null, source: null, manualPath: null, enabled: true, showInList: false, lastSeenAt: null };
  }

  /** Current state; waits for a scan that is already running so the first answer is accurate. */
  async list(): Promise<EditorsState> {
    if (this.scanning) await this.scanning.catch(() => {});
    return this.state();
  }

  /** Locates every editor for this platform (auto-detect only); keeps preferences of vanished editors so they return with the editor. */
  rescan(): Promise<EditorsState> {
    const run = (async () => {
      const prior = this.opts.store.get();
      const defs = this.supported();
      const locs = await Promise.all(defs.map((d) => this.platform.editors.locate(d, null).catch(() => null)));
      const next: EditorsFile = { ...prior, editors: { ...prior.editors } };
      const found = new Set<string>();
      const created: string[] = [];
      defs.forEach((def, i) => {
        const loc = locs[i];
        if (!loc) return;
        found.add(def.id);
        if (!next.editors[def.id]) created.push(def.id);
        next.editors[def.id] = this.upsert(next.editors[def.id], loc);
      });
      next.defaultEditorId = this.pickDefault(next, found);
      for (const id of created) {
        // Only the default editor's icon is shown in the project list at first; others are opt-in in Settings.
        next.editors[id] = { ...next.editors[id]!, showInList: id === next.defaultEditorId };
      }
      this.found = found;
      await this.opts.store.set(next);
      return this.state();
    })();
    this.scanning = run;
    const clear = () => {
      if (this.scanning === run) this.scanning = null;
    };
    run.then(clear, clear);
    return run;
  }

  private upsert(rec: EditorRecord | undefined, loc: IdeLocation): EditorRecord {
    return { ...(rec ?? this.newRecord()), path: loc.path, source: loc.source, lastSeenAt: (this.opts.now?.() ?? new Date()).toISOString() };
  }

  private isAvailable(id: string, rec: EditorRecord | undefined, found: Set<string> | null = this.found): boolean {
    const custom = this.opts.store.get().custom[id];
    if (custom) return this.exists(custom.path);
    if (!rec || rec.path === null) return false;
    return found ? found.has(id) : true;
  }

  /** User's default while that editor is available; else VS Code, else the first available editor in registry order. */
  private pickDefault(file: EditorsFile, found: Set<string> | null): string | null {
    const ok = (id: string) => (file.custom[id] ? this.exists(file.custom[id]!.path) : this.isAvailable(id, file.editors[id], found));
    const cur = file.defaultEditorId;
    if (cur && ok(cur)) return cur;
    // Preference: VS Code, then Rider, then the first detected editor (registry order), then custom ones.
    for (const id of ['vscode', 'rider']) if (ok(id)) return id;
    return this.supported().find((d) => ok(d.id))?.id ?? Object.keys(file.custom).find(ok) ?? null;
  }

  /** Only editors that are currently available are listed. */
  private state(): EditorsState {
    const file = this.opts.store.get();
    const editors: EditorView[] = [];
    for (const def of this.supported()) {
      const rec = file.editors[def.id];
      if (!rec || !this.isAvailable(def.id, rec)) continue;
      editors.push({
        id: def.id,
        name: def.name,
        family: def.family,
        path: rec.path,
        source: rec.source,
        showInList: rec.showInList,
        isDefault: file.defaultEditorId === def.id,
        supportsWorkspace: !!def.supportsWorkspace,
        opensSolutions: !!def.opensSolutions,
        custom: false,
      });
    }
    const missingCustom: EditorView[] = [];
    for (const [id, rec] of Object.entries(file.custom)) {
      const view = this.customView(id, rec, file.defaultEditorId === id);
      if (this.exists(rec.path)) editors.push(view);
      else missingCustom.push({ ...view, isDefault: false });
    }
    return { editors, defaultEditorId: editors.some((e) => e.isDefault) ? file.defaultEditorId : null, missingCustom };
  }

  private customView(id: string, rec: CustomEditorRecord, isDefault: boolean): EditorView {
    return {
      id,
      name: rec.name,
      family: 'custom',
      path: rec.path,
      source: null,
      showInList: rec.showInList,
      isDefault,
      supportsWorkspace: false,
      opensSolutions: false,
      custom: true,
    };
  }

  /** Adds a user-chosen editor. Validates the path and rejects duplicates (message is shown in the dialog). */
  async addCustom(req: { path: string; name?: string | undefined }): Promise<EditorsState> {
    const path = req.path.trim();
    if (!path) throw new AppError('INVALID_INPUT', 'Choose an editor file.');
    if (!this.exists(path)) throw new AppError('INVALID_INPUT', `This path does not exist: ${path}`);
    const norm = this.platform.fs.normalizeForId(path);
    const file = this.opts.store.get();
    const dup = Object.values(file.custom).find((c) => this.platform.fs.normalizeForId(c.path) === norm);
    if (dup) throw new AppError('INVALID_INPUT', `This editor is already added as "${dup.name}".`);
    const name = req.name?.trim() || defaultEditorName(path);
    let id = '';
    do id = `custom-${randomBytes(4).toString('hex')}`;
    while (file.custom[id]);
    const rec: CustomEditorRecord = { name, path, showInList: true, addedAt: (this.opts.now?.() ?? new Date()).toISOString() };
    const next: EditorsFile = { ...file, custom: { ...file.custom, [id]: rec } };
    next.defaultEditorId = this.pickDefault(next, this.found);
    await this.opts.store.set(next);
    return this.state();
  }

  async removeCustom(id: string): Promise<EditorsState> {
    const file = this.opts.store.get();
    if (!file.custom[id]) throw new AppError('INVALID_INPUT', `Unknown custom editor: ${id}`);
    const custom = { ...file.custom };
    delete custom[id];
    const next: EditorsFile = { ...file, custom };
    if (file.defaultEditorId === id) next.defaultEditorId = this.pickDefault({ ...next, defaultEditorId: null }, this.found);
    await this.opts.store.set(next);
    return this.state();
  }

  private def(id: string): EditorDef {
    const d = editorById(id);
    if (!d || !editorSupportedOn(d, this.platform.id)) throw new AppError('INVALID_INPUT', `Unknown editor: ${id}`);
    return d;
  }

  /** Rejects unknown editors and editors that are not currently listed. */
  private listed(id: string): { name: string; rec: EditorRecord | CustomEditorRecord } {
    const custom = this.opts.store.get().custom[id];
    if (custom) {
      if (!this.exists(custom.path)) throw new AppError('INVALID_INPUT', `${custom.name} is not listed`);
      return { name: custom.name, rec: custom };
    }
    const def = this.def(id);
    const rec = this.opts.store.get().editors[id];
    if (!rec || !this.isAvailable(id, rec)) throw new AppError('INVALID_INPUT', `${def.name} is not listed`);
    return { name: def.name, rec };
  }

  async update(id: string, patch: EditorPatch): Promise<EditorsState> {
    const { rec } = this.listed(id);
    const file = this.opts.store.get();
    const next = { ...rec };
    if (patch.showInList !== undefined) next.showInList = patch.showInList;
    await this.opts.store.set(
      file.custom[id]
        ? { ...file, custom: { ...file.custom, [id]: next as CustomEditorRecord } }
        : { ...file, editors: { ...file.editors, [id]: next as EditorRecord } },
    );
    return this.state();
  }

  async setDefault(id: string): Promise<EditorsState> {
    this.listed(id);
    await this.opts.store.set({ ...this.opts.store.get(), defaultEditorId: id });
    return this.state();
  }

  private workspacesDir(): string {
    return join(this.platform.paths.temp(), 'workspaces');
  }

  /**
   * One folder → the folder (or its solution for solution-aware editors).
   * Several → a temporary multi-root workspace, only for editors that support it (FR-I2).
   */
  async open(editorId: string, folderIds: string[], solutionPath?: string): Promise<void> {
    const custom = this.opts.store.get().custom[editorId];
    if (custom) return this.openCustom(custom, folderIds);
    const def = this.def(editorId);
    const rec = this.opts.store.get().editors[editorId];
    if (!rec || !this.isAvailable(editorId, rec) || !rec.path || !rec.source) {
      throw new AppError('IDE_NOT_FOUND', `${def.name} was not found. Check Settings › Editors.`);
    }
    const loc: IdeLocation = { path: rec.path, source: rec.source };
    const ids = [...new Set(folderIds)];
    if (ids.length === 0) return;
    const f = this.opts.folders;
    const paths = [...new Set(ids.map((id) => f.path(id)))];

    let target: string;
    if (paths.length > 1) {
      if (!def.supportsWorkspace) throw new AppError('INVALID_INPUT', `${def.name} cannot open several folders at once.`);
      target = await this.writeWorkspace(paths);
    } else {
      target = paths[0]!;
      if (def.opensSolutions && ids.length === 1) target = await this.solutionTarget(ids[0]!, target, solutionPath);
    }
    this.launch(this.platform.editors.launch(def, loc, target), def.id);
  }

  private async openCustom(rec: CustomEditorRecord, folderIds: string[]): Promise<void> {
    if (!this.exists(rec.path)) throw new AppError('IDE_NOT_FOUND', `${rec.name} was not found. Check Settings › Editors.`);
    const ids = [...new Set(folderIds)];
    if (ids.length === 0) return;
    const paths = [...new Set(ids.map((id) => this.opts.folders.path(id)))];
    if (paths.length > 1) throw new AppError('INVALID_INPUT', `${rec.name} cannot open several folders at once.`);
    let cmd: { file: string; args: string[]; shell: boolean };
    try {
      cmd = this.platform.editors.launchCustom(rec.path, paths[0]!);
    } catch {
      throw new AppError('INVALID_INPUT', `${rec.name} cannot open this folder: its path has characters that cannot be passed safely.`);
    }
    this.launch(cmd, rec.name);
  }

  /** Only solutions found by the scanner are accepted (the renderer never supplies arbitrary paths). */
  private async solutionTarget(folderId: string, folderPath: string, solutionPath: string | undefined): Promise<string> {
    const view = await this.opts.folders.view(folderId);
    if (!view || view.solutions.length === 0) return folderPath;
    const given = solutionPath && view.solutions.includes(solutionPath) ? solutionPath : undefined;
    const preferred = this.opts.folders.preferredSolution(folderId);
    const rel = given ?? (preferred && view.solutions.includes(preferred) ? preferred : view.solutions[0]!);
    if (given) await this.opts.folders.setPreferredSolution(folderId, given);
    // The folder path follows the target platform's rules (the scanner stores it that way).
    return (this.platform.id === 'win32' ? win32 : posix).join(view.path, rel);
  }

  private async writeWorkspace(paths: string[]): Promise<string> {
    const dir = this.workspacesDir();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const short = paths.map((p) => basename(p)).join('+').replace(/[^A-Za-z0-9+_.-]/g, '').slice(0, 40) || 'workspace';
    const file = join(dir, `${short}-${randomBytes(4).toString('hex')}.code-workspace`);
    await writeFile(file, JSON.stringify({ folders: paths.map((path) => ({ path })) }, null, 2), { mode: 0o600 });
    return file;
  }

  private launch(cmd: { file: string; args: string[]; shell: boolean }, editor: string): void {
    this.opts.log(`launch ${editor}: ${cmd.file} ${cmd.args.join(' ')}`);
    try {
      const child = this.spawnFn(cmd.file, cmd.args, { shell: cmd.shell });
      child.on('error', (e) => this.opts.log(`launch ${editor} failed: ${e.message}`));
      child.unref();
    } catch {
      throw new AppError('IDE_NOT_FOUND', `Could not start ${editor}: ${cmd.file}`, { command: cmd.file });
    }
  }

  /** Deletes temporary workspace files older than 7 days. */
  async cleanupWorkspaces(): Promise<void> {
    const dir = this.workspacesDir();
    const entries = await readdir(dir).catch(() => [] as string[]);
    const now = Date.now();
    for (const name of entries) {
      if (!name.endsWith('.code-workspace')) continue;
      const file = join(dir, name);
      const s = await stat(file).catch(() => null);
      if (s && now - s.mtimeMs > WORKSPACE_TTL_MS) await unlink(file).catch(() => {});
    }
  }
}
