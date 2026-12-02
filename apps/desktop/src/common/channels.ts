/** IPC channel names shared by main and preload. Not a generic invoke surface: each one has a fixed handler. */
export const Invoke = {
  foldersList: 'folders.list',
  foldersRescan: 'folders.rescan',
  foldersSetPinned: 'folders.setPinned',
  foldersSetHidden: 'folders.setHidden',
  foldersAddManual: 'folders.addManual',
  foldersClearAll: 'folders.clearAll',
  foldersReveal: 'folders.reveal',
  foldersCopyPath: 'folders.copyPath',
  profilesList: 'profiles.list',
  profilesSave: 'profiles.save',
  profilesDelete: 'profiles.delete',
  profilesSetDefault: 'profiles.setDefault',
  sessionsList: 'sessions.list',
  sessionsRun: 'sessions.run',
  sessionsApprove: 'sessions.approve',
  sessionsOpenShell: 'sessions.openShell',
  sessionsOpenCli: 'sessions.openCli',
  clisList: 'clis.list',
  clisOpenExternal: 'clis.openExternal',
  sessionsRerun: 'sessions.rerun',
  sessionsStop: 'sessions.stop',
  sessionsRemove: 'sessions.remove',
  sessionsReadLog: 'sessions.readLog',
  sessionsSaveOutput: 'sessions.saveOutput',
  sessionsAttach: 'sessions.attach',
  gitInfo: 'git.info',
  gitBranches: 'git.branches',
  gitCheckout: 'git.checkout',
  gitCreateBranch: 'git.createBranch',
  gitPull: 'git.pull',
  gitPush: 'git.push',
  gitFetch: 'git.fetch',
  gitCommit: 'git.commit',
  gitHistory: 'git.history',
  gitOpenRemote: 'git.openRemote',
  editorsList: 'editors.list',
  editorsRescan: 'editors.rescan',
  editorsUpdate: 'editors.update',
  editorsSetDefault: 'editors.setDefault',
  editorsOpen: 'editors.open',
  editorsAddCustom: 'editors.addCustom',
  editorsRemoveCustom: 'editors.removeCustom',
  editorsPickExecutable: 'editors.pickExecutable',
  settingsGet: 'settings.get',
  settingsUpdate: 'settings.update',
  settingsPickDirectory: 'settings.pickDirectory',
  settingsOpenSessionLogs: 'settings.openSessionLogs',
  appOpenExternal: 'app.openExternal',
  appClipboardWrite: 'app.clipboardWrite',
  appClipboardRead: 'app.clipboardRead',
} as const;

export const Events = {
  foldersChanged: 'folders.changed',
  sessionsChanged: 'sessions.changed',
  sessionsFocus: 'sessions.focus',
  terminalPort: 'terminal.port',
} as const;

/** Envelope used by every invoke handler so typed errors survive the IPC hop. */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string; details?: unknown } };

/** Messages on a terminal MessagePort (renderer → main). Main → renderer messages are raw Uint8Array chunks. */
export type PortMessage =
  | { t: 'w'; d: string }
  | { t: 'ack'; n: number }
  | { t: 'resize'; cols: number; rows: number }
  | { t: 'close' };
