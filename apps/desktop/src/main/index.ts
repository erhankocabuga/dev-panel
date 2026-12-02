import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BrowserWindow, app, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron';
import { z } from 'zod';
import { createNodeScanFs, createRegistry, createScanService } from '@devpanel/detector';
import { nodeAdapter } from '@devpanel/adapter-node';
import { dotnetAdapter } from '@devpanel/adapter-dotnet';
import { pythonAdapter } from '@devpanel/adapter-python';
import { createPlatformAdapter, editorById } from '@devpanel/platform';
import { ProfilesFile, TrustFile } from '@devpanel/profiles';
import { createHostClient } from '@devpanel/host-client';
import {
  AppError,
  ApproveRequest,
  BRAND,
  RunRequest,
  Settings,
  SettingsPatch,
  UserProfileDraft,
  applySettingsPatch,
  defaultSettings,
} from '@devpanel/shared';
import { Events, Invoke } from '../common/channels.js';
import { createHandler } from './ipc/handle.js';
import { JsonStore } from './stores/json-store.js';
import { FoldersFile } from './stores/folder-store.js';
import { EditorsFile, defaultEditorsFile } from './stores/editor-store.js';
import { FolderService } from './services/folder-service.js';
import { ProfileService } from './services/profile-service.js';
import { SessionService } from './services/session-service.js';
import { EditorService } from './services/editor-service.js';
import { TerminalBridge } from './services/terminal-bridge.js';
import { checkNewInstall, installStamp } from './services/install-marker.js';
import { detectCliTools } from './services/cli-tools.js';
import { openInExternalTerminal } from './services/external-terminal.js';
import { GitService } from './services/git-service.js';
import { createLogger } from './services/logger.js';
import { createMainWindow, devIconPath, hardenSession, isSafeExternal } from './window.js';

/**
 * Runtime adapters are registered here. Adding a runtime = new adapter package + one line.
 */
const ADAPTERS = [nodeAdapter, dotnetAdapter, pythonAdapter];

// Dev-only: isolate all app + host data under another home directory (used by E2E tests).
const devHome = !app.isPackaged ? process.env['DEVPANEL_HOME'] : undefined;
const platform = createPlatformAdapter(devHome ? { homedir: devHome } : {});
app.setName(BRAND.productName);
// In development the Dock shows Electron's icon unless told otherwise.
if (!app.isPackaged && process.platform === 'darwin') void app.whenReady().then(() => app.dock?.setIcon(devIconPath()));
app.setPath('userData', platform.paths.userData());

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void main();
}

async function main(): Promise<void> {
  const log = createLogger();
  process.on('uncaughtException', (e) => log(`uncaught: ${e.stack ?? String(e)}`));
  process.on('unhandledRejection', (e) => log(`unhandled rejection: ${String((e as Error)?.stack ?? e)}`));

  await app.whenReady();
  hardenSession();

  // macOS GUI apps do not inherit the login shell PATH; resolve it once before anything spawns.
  try {
    const env = await platform.env.resolveLoginEnv();
    if (env['PATH']) process.env['PATH'] = env['PATH'];
  } catch (e) {
    log(`login env failed: ${String(e)}`);
  }

  const userData = platform.paths.userData();
  await migrateLegacyData(userData, log);
  const hostData = platform.paths.hostData();
  const settingsStore = new JsonStore(join(userData, 'settings.json'), Settings, () => defaultSettings(), log);
  const foldersStore = new JsonStore(join(userData, 'folders.json'), FoldersFile, () => ({ schemaVersion: 1 as const, folders: {} }), log);
  const profilesStore = new JsonStore(join(userData, 'profiles.json'), ProfilesFile, () => ({ schemaVersion: 1 as const, profiles: {} }), log);
  const trustStore = new JsonStore(join(userData, 'trust.json'), TrustFile, () => ({ schemaVersion: 1 as const, records: [] }), log);
  await Promise.all([settingsStore.load(), foldersStore.load(), profilesStore.load(), trustStore.load()]);
  const editorsStore = new JsonStore(join(userData, 'editors.json'), EditorsFile, () => defaultEditorsFile(), log);
  await editorsStore.load();
  const settings = () => settingsStore.get();
  // A reinstalled app (its data survived the uninstall) starts at the welcome screen again.
  if (app.isPackaged && (await checkNewInstall(userData, await installStamp(app.getPath('exe'), process.platform)))) {
    // Like a fresh install: light theme, no projects folder and no remembered project list, so nothing
    // from the old install is touched until a folder is chosen again. Approvals and profiles stay.
    await settingsStore.set(applySettingsPatch(settings(), { roots: [], ui: { welcomed: false, theme: 'light', projectOrder: [] } }));
    await foldersStore.set({ schemaVersion: 1, folders: {} });
    log('new install: showing the welcome screen');
  }
  // The renderer styles itself from prefers-color-scheme, which follows themeSource.
  nativeTheme.themeSource = settings().ui.theme;

  const scanFs = createNodeScanFs();
  const registry = createRegistry(ADAPTERS);
  const scan = createScanService({ scanFs, registry, platform: platform.id });

  await platform.ipc.secureEndpoint();
  // Identifies the Host bundle: an older Host still running from a previous build gets replaced.
  // e2e can pose as an older build to exercise the replacement.
  const hostBuild = (!app.isPackaged && process.env['DEVPANEL_E2E_HOST_BUILD']) || `${app.getVersion()}+${createHash('sha256').update(readFileSync(join(__dirname, 'host.js'))).digest('hex').slice(0, 12)}`;
  const client = createHostClient({
    endpoint: platform.ipc.endpoint(),
    dataDir: hostData,
    clientName: `${BRAND.productName}/${app.getVersion()}`,
    appVersion: app.getVersion(),
    isAlive: (pid) => platform.process.isAlive(pid),
    spawnHost: () => {
      // Detached sibling process that outlives the Launcher.
      const child = spawn(
        process.execPath,
        [join(__dirname, 'host.js'), '--data-dir', hostData, '--app-version', hostBuild, '--persist-output', settings().sessions.persistOutput ? '1' : '0', '--endpoint', platform.ipc.endpoint()],
        { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
      );
      child.on('error', (e) => log(`host spawn failed: ${e.message}`));
      child.unref();
      log(`spawned host pid=${child.pid}`);
    },
  });

  // Late-bound references break the folder ↔ profile ↔ session cycle.
  let sessions: SessionService | null = null;
  let profiles: ProfileService | null = null;
  const folders = new FolderService({
    store: foldersStore,
    scan,
    registry,
    scanFs,
    platform,
    settings,
    summarize: (id, r) => profiles!.summarize(id, r),
    liveSessionIds: (id) => sessions?.liveSessionIds(id) ?? [],
    log,
  });
  profiles = new ProfileService({ profiles: profilesStore, trust: trustStore, folders: () => folders, platform, settings });
  sessions = new SessionService({ client, hostDataDir: hostData, platform, settings, folders, profiles, log, hostBuild });
  const editors = new EditorService({
    platform,
    store: editorsStore,
    log,
    folders: {
      path: (id) => folders.record(id).path,
      view: (id) => folders.view(id),
      preferredSolution: (id) => folders.record(id).preferredSolution,
      setPreferredSolution: (id, rel) => folders.patch(id, { preferredSolution: rel }),
    },
  });
  const bridge = new TerminalBridge(client, log);
  const sessionService = sessions;
  const profileService = profiles;

  let win: BrowserWindow | null = null;
  const send = (channel: string, payload: unknown) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  folders.on('changed', (v) => send(Events.foldersChanged, v));
  sessionService.on('changed', (v) => send(Events.sessionsChanged, v));
  sessionService.on('focus', (id) => send(Events.sessionsFocus, id));

  // ---- IPC ----
  const handle = createHandler(() => win, log);
  const none = z.undefined().or(z.null()).optional();
  const folderIdIn = z.object({ folderId: z.string().min(1) });
  const sessionIdIn = z.object({ sessionId: z.string().min(1) });
  ipcMain.on('app.version', (e) => {
    e.returnValue = app.getVersion();
  });

  handle(Invoke.foldersList, none, () => folders.list());
  handle(Invoke.foldersRescan, none, () => folders.rescan());
  handle(Invoke.foldersSetPinned, folderIdIn.extend({ pinned: z.boolean() }), (i) => folders.patch(i.folderId, { pinned: i.pinned }));
  handle(Invoke.foldersSetHidden, folderIdIn.extend({ hidden: z.boolean() }), (i) => folders.patch(i.folderId, { hidden: i.hidden }));
  handle(Invoke.foldersAddManual, none, async () => {
    const res = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] });
    const p = res.filePaths[0];
    return res.canceled || !p ? null : folders.addManual(p);
  });
  handle(Invoke.foldersClearAll, none, async () => {
    // No root means no folder is scanned any more; only manually added projects appear from now on.
    await settingsStore.set(applySettingsPatch(settings(), { roots: [] }));
    await folders.clearAll();
  });
  handle(Invoke.foldersReveal, folderIdIn, (i) => platform.fs.revealInFileManager(folders.record(i.folderId).path));
  handle(Invoke.foldersCopyPath, folderIdIn, (i) => clipboard.writeText(folders.record(i.folderId).path));

  handle(Invoke.profilesList, folderIdIn, (i) => profileService.list(i.folderId));
  handle(Invoke.profilesSave, folderIdIn.extend({ draft: UserProfileDraft }), (i) => profileService.saveUserProfile(i.folderId, i.draft));
  handle(Invoke.profilesDelete, folderIdIn.extend({ profileId: z.string().min(1) }), (i) => profileService.deleteUserProfile(i.folderId, i.profileId));
  handle(Invoke.profilesSetDefault, folderIdIn.extend({ profileId: z.string().min(1).nullable() }), (i) => profileService.setDefault(i.folderId, i.profileId));

  handle(Invoke.sessionsList, none, () => sessionService.list());
  handle(Invoke.sessionsRun, RunRequest, (i) => sessionService.run(i));
  handle(Invoke.sessionsApprove, ApproveRequest, (i) => sessionService.approve(i));
  handle(Invoke.sessionsOpenShell, folderIdIn, (i) => sessionService.openShell(i.folderId));
  const clis = () => detectCliTools({ which: (n) => platform.commands.which(n), platform: process.platform });
  handle(Invoke.clisList, none, () => clis().map(({ id, name }) => ({ id, name })));
  const cliTool = (id: string) => {
    const tool = clis().find((c) => c.id === id);
    if (!tool) throw new AppError('INVALID_INPUT', 'That CLI is not installed on this computer any more.');
    return tool;
  };
  const cliIn = z.object({ folderId: z.string(), cliId: z.string() });
  handle(Invoke.sessionsOpenCli, cliIn, (i) => sessionService.openCli(i.folderId, cliTool(i.cliId)));
  handle(Invoke.clisOpenExternal, cliIn, async (i) => {
    const tool = cliTool(i.cliId);
    const cwd = folders.record(i.folderId).path;
    log(`open ${tool.name} CLI in an external terminal cwd=${cwd}`);
    if (!app.isPackaged && process.env['DEVPANEL_E2E_NO_OPEN']) return; // e2e: no terminal window
    await openInExternalTerminal({ platform: process.platform, tempDir: platform.paths.temp(), which: (n) => platform.commands.which(n) }, cwd, tool.path);
  });
  // ---- Git (project menu) ----
  const git = new GitService({ platform: process.platform, which: (n) => platform.commands.which(n) });
  const dirOf = (folderId: string) => folders.record(folderId).path;
  const branchName = z.string().min(1).max(250);
  handle(Invoke.gitInfo, folderIdIn, (i) => git.info(dirOf(i.folderId)));
  handle(Invoke.gitBranches, z.object({ folderIds: z.array(z.string().min(1)).max(5000) }), (i) => {
    const dirs: Record<string, string> = {};
    for (const id of i.folderIds) {
      try {
        dirs[id] = dirOf(id);
      } catch {
        // A folder removed meanwhile: skip it.
      }
    }
    return git.branches(dirs);
  });
  handle(Invoke.gitCheckout, folderIdIn.extend({ branch: branchName }), (i) => git.checkout(dirOf(i.folderId), i.branch));
  handle(Invoke.gitCreateBranch, folderIdIn.extend({ name: branchName, from: z.string().max(250) }), (i) =>
    git.createBranch(dirOf(i.folderId), i.name, i.from),
  );
  handle(Invoke.gitPull, folderIdIn, (i) => git.pull(dirOf(i.folderId)));
  handle(Invoke.gitPush, folderIdIn, (i) => git.push(dirOf(i.folderId)));
  handle(Invoke.gitFetch, folderIdIn, (i) => git.fetch(dirOf(i.folderId)));
  handle(
    Invoke.gitCommit,
    folderIdIn.extend({ message: z.string().min(1).max(20_000), paths: z.array(z.string().min(1).max(4096)).max(50_000).nullable() }),
    (i) => git.commit(dirOf(i.folderId), i.message, i.paths),
  );
  handle(Invoke.gitHistory, folderIdIn, (i) => git.history(dirOf(i.folderId)));
  handle(Invoke.gitOpenRemote, folderIdIn, async (i) => {
    const url = await git.webUrl(dirOf(i.folderId));
    if (!isSafeExternal(url)) throw new AppError('GIT_FAILED', 'The remote address cannot be opened in a browser.');
    await shell.openExternal(url);
  });
  handle(Invoke.sessionsRerun, sessionIdIn, (i) => sessionService.rerun(i.sessionId));
  handle(Invoke.sessionsStop, sessionIdIn, (i) => sessionService.stop(i.sessionId));
  handle(Invoke.sessionsRemove, sessionIdIn, (i) => sessionService.remove(i.sessionId));
  handle(Invoke.sessionsReadLog, sessionIdIn, (i) => sessionService.readLog(i.sessionId));
  handle(Invoke.sessionsSaveOutput, z.object({ name: z.string().max(200), text: z.string().max(50_000_000) }), async (i) => {
    const safe = i.name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').trim() || 'terminal-output';
    const res = await dialog.showSaveDialog(win!, {
      defaultPath: join(app.getPath('downloads'), `${safe}.txt`),
      filters: [{ name: 'Text', extensions: ['txt', 'log'] }],
    });
    if (res.canceled || !res.filePath) return false;
    await writeFile(res.filePath, i.text, 'utf8');
    return true;
  });
  handle(
    Invoke.sessionsAttach,
    sessionIdIn.extend({ cols: z.number().int().min(1).max(999), rows: z.number().int().min(1).max(999), requestId: z.string().min(1).max(64) }),
    async (i, e) => {
      sessionService.get(i.sessionId);
      if (!sessionService.isOnline()) throw new AppError('HOST_UNAVAILABLE', 'The terminal host is not running');
      await bridge.attach(i.sessionId, i.cols, i.rows, i.requestId, e.sender);
    },
  );

  const editorIdIn = z.object({ id: z.string().min(1).max(64).refine((id) => !!editorById(id) || /^custom-[0-9a-f]{8}$/.test(id), 'Unknown editor') });
  handle(Invoke.editorsList, none, () => editors.list());
  handle(Invoke.editorsRescan, none, () => editors.rescan());
  handle(
    Invoke.editorsUpdate,
    editorIdIn.extend({
      patch: z.object({ showInList: z.boolean().optional() }),
    }),
    (i) => editors.update(i.id, i.patch),
  );
  handle(Invoke.editorsSetDefault, editorIdIn, (i) => editors.setDefault(i.id));
  handle(Invoke.editorsAddCustom, z.object({ path: z.string().min(1).max(4096), name: z.string().max(100).optional() }), (i) => editors.addCustom(i));
  handle(Invoke.editorsRemoveCustom, editorIdIn, (i) => editors.removeCustom(i.id));
  handle(Invoke.editorsPickExecutable, none, async () => {
    const res = await dialog.showOpenDialog(win!, {
      properties: ['openFile'],
      ...(platform.id === 'win32'
        ? { filters: [{ name: 'Applications (*.exe, *.cmd, *.bat)', extensions: ['exe', 'cmd', 'bat'] }, { name: 'All files', extensions: ['*'] }] }
        : { defaultPath: '/Applications' }),
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });
  handle(
    Invoke.editorsOpen,
    z.object({
      editorId: editorIdIn.shape.id,
      folderIds: z.array(z.string().min(1)).min(1).max(50),
      solutionPath: z.string().optional(),
    }),
    (i) => editors.open(i.editorId, i.folderIds, i.solutionPath),
  );

  handle(Invoke.settingsGet, none, () => settings());
  handle(Invoke.settingsUpdate, SettingsPatch, async (patch) => {
    const before = settings();
    const next = applySettingsPatch(before, patch);
    await settingsStore.set(next);
    nativeTheme.themeSource = next.ui.theme;
    // Finishing the welcome screen starts the first scan even when the folder did not change.
    const welcomedNow = !before.ui.welcomed && next.ui.welcomed;
    if (JSON.stringify(before.roots) !== JSON.stringify(next.roots) || patch.scan || welcomedNow) {
      await folders.primeFromCache();
      void folders.rescan().catch((e) => log(`rescan failed: ${String(e)}`));
    } else if (patch.shell || patch.trust) {
      await folders.emitChanged();
    }
    return next;
  });
  handle(Invoke.settingsPickDirectory, none, async () => {
    const res = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'] });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });
  // The Host writes one readable log per session to <hostData>/logs (raw replay data is in replay/).
  handle(Invoke.settingsOpenSessionLogs, none, async () => {
    const dir = join(hostData, 'logs');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (!app.isPackaged && process.env['DEVPANEL_E2E_NO_OPEN']) return; // e2e: no Finder window
    const err = await shell.openPath(dir);
    if (err) throw new AppError('INTERNAL', err);
  });
  handle(Invoke.appOpenExternal, z.object({ url: z.string().url() }), async (i) => {
    if (!isSafeExternal(i.url)) throw new AppError('INVALID_INPUT', 'Only http and https links can be opened');
    await shell.openExternal(i.url);
  });
  handle(Invoke.appClipboardWrite, z.object({ text: z.string().max(10_000_000) }), (i) => clipboard.writeText(i.text));
  handle(Invoke.appClipboardRead, none, () => clipboard.readText());

  // ---- Startup: cached list first, then scan and host reconnection in the background ----
  await folders.primeFromCache();
  const openWindow = () => {
    win = createMainWindow();
    win.on('focus', () => folders.rescanIfStale());
    win.on('closed', () => {
      win = null;
    });
  };
  openWindow();
  void folders.rescan().catch((e) => log(`initial scan failed: ${String(e)}`));
  void sessionService.init().catch((e) => log(`session init failed: ${String(e)}`));
  void editors.rescan().catch((e) => log(`editor scan failed: ${String(e)}`));
  void editors.cleanupWorkspaces();

  app.on('activate', () => {
    if (!win) openWindow();
  });
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  // ---- Quit (Flow 5): sessions keep running by default; inform once. ----
  let quitting = false;
  app.on('before-quit', (e) => {
    if (quitting) return;
    const live = sessionService.liveCount();
    const s = settings();
    const needsAsk = live > 0 && (s.sessions.onQuit === 'ask' || (s.sessions.onQuit === 'keepRunning' && !s.sessions.quitNoticeShown));
    if (live === 0 || (!needsAsk && s.sessions.onQuit === 'keepRunning')) {
      void client.close();
      return;
    }
    e.preventDefault();
    void (async () => {
      let stopAll = s.sessions.onQuit === 'stopAll';
      if (needsAsk) {
        const res = await dialog.showMessageBox({
          type: 'info',
          message: `${live} session${live === 1 ? '' : 's'} will keep running in the background.`,
          detail: `You can reconnect to ${live === 1 ? 'it' : 'them'} the next time you open ${BRAND.productName}.`,
          buttons: ['Keep running', 'Stop all and quit'],
          defaultId: 0,
          cancelId: 0,
        });
        stopAll = res.response === 1;
        await settingsStore.set(applySettingsPatch(settings(), { sessions: { quitNoticeShown: true } }));
      }
      if (stopAll) await sessionService.stopAllAndShutdown();
      await client.close();
      quitting = true;
      app.quit();
    })();
  });
}

/**
 * The product was renamed from DevLauncher to DevPanel. Copy the user's settings,
 * folders, profiles and approvals from the old data directory once, if the new one is empty.
 */
async function migrateLegacyData(userData: string, log: (m: string) => void): Promise<void> {
  const legacy = join(dirname(userData), 'DevLauncher');
  if (legacy === userData || existsSync(join(userData, 'settings.json')) || !existsSync(legacy)) return;
  await mkdir(userData, { recursive: true });
  for (const f of ['settings.json', 'folders.json', 'profiles.json', 'trust.json']) {
    try {
      if (existsSync(join(legacy, f))) await copyFile(join(legacy, f), join(userData, f));
    } catch (e) {
      log(`legacy migration of ${f} failed: ${String(e)}`);
    }
  }
  log(`migrated settings from ${legacy}`);
}
