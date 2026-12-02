import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { LauncherApi, TerminalChannel, Unsubscribe } from '@devpanel/shared';
import { Events, Invoke, type IpcResult, type PortMessage } from '../common/channels.js';

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as IpcResult<T>;
  if (res.ok) return res.value;
  // Plain object rejection: survives contextBridge cloning with code + message intact.
  throw { code: res.error.code, message: res.error.message, details: res.error.details };
}

function subscribe<T>(channel: string, cb: (value: T) => void): Unsubscribe {
  const listener = (_e: IpcRendererEvent, value: T) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// Terminal MessagePorts arrive out of band, keyed by the attach request id.
const pendingPorts = new Map<string, (port: MessagePort) => void>();
ipcRenderer.on(Events.terminalPort, (e, msg: { requestId: string }) => {
  const port = e.ports[0];
  const resolve = pendingPorts.get(msg.requestId);
  if (port && resolve) {
    pendingPorts.delete(msg.requestId);
    resolve(port);
  }
});

let attachSeq = 0;
async function attach(sessionId: string, size: { cols: number; rows: number }): Promise<TerminalChannel> {
  const requestId = `${Date.now()}-${++attachSeq}`;
  const portPromise = new Promise<MessagePort>((resolve, reject) => {
    pendingPorts.set(requestId, resolve);
    setTimeout(() => {
      if (pendingPorts.delete(requestId)) reject({ code: 'HOST_UNAVAILABLE', message: 'Terminal channel timed out' });
    }, 10_000);
  });
  await call<void>(Invoke.sessionsAttach, { sessionId, cols: size.cols, rows: size.rows, requestId });
  const port = await portPromise;
  const listeners = new Set<(bytes: Uint8Array) => void>();
  port.onmessage = (ev: MessageEvent) => {
    const data = ev.data instanceof Uint8Array ? ev.data : new Uint8Array(ev.data as ArrayBuffer);
    for (const l of listeners) l(data);
  };
  port.start();
  const send = (m: PortMessage) => port.postMessage(m);
  let closed = false;
  return {
    sessionId,
    write: (d) => send({ t: 'w', d }),
    onData: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    ack: (n) => send({ t: 'ack', n }),
    resize: (cols, rows) => send({ t: 'resize', cols, rows }),
    close: () => {
      if (closed) return;
      closed = true;
      send({ t: 'close' });
      listeners.clear();
      port.close();
    },
  };
}

const platform = process.platform === 'win32' ? 'win32' : 'darwin';
const version = ipcRenderer.sendSync('app.version') as string;

const api: LauncherApi = {
  folders: {
    list: () => call(Invoke.foldersList),
    rescan: () => call(Invoke.foldersRescan),
    setPinned: (folderId, pinned) => call(Invoke.foldersSetPinned, { folderId, pinned }),
    setHidden: (folderId, hidden) => call(Invoke.foldersSetHidden, { folderId, hidden }),
    addManual: () => call(Invoke.foldersAddManual),
    clearAll: () => call(Invoke.foldersClearAll),
    revealInFileManager: (folderId) => call(Invoke.foldersReveal, { folderId }),
    copyPath: (folderId) => call(Invoke.foldersCopyPath, { folderId }),
    onChanged: (cb) => subscribe(Events.foldersChanged, cb),
  },
  profiles: {
    list: (folderId) => call(Invoke.profilesList, { folderId }),
    saveUserProfile: (folderId, draft) => call(Invoke.profilesSave, { folderId, draft }),
    deleteUserProfile: (folderId, profileId) => call(Invoke.profilesDelete, { folderId, profileId }),
    setDefault: (folderId, profileId) => call(Invoke.profilesSetDefault, { folderId, profileId }),
  },
  sessions: {
    list: () => call(Invoke.sessionsList),
    run: (req) => call(Invoke.sessionsRun, req),
    approve: (req) => call(Invoke.sessionsApprove, req),
    openShell: (folderId) => call(Invoke.sessionsOpenShell, { folderId }),
    openCli: (folderId, cliId) => call(Invoke.sessionsOpenCli, { folderId, cliId }),
    rerun: (sessionId) => call(Invoke.sessionsRerun, { sessionId }),
    stop: (sessionId) => call(Invoke.sessionsStop, { sessionId }),
    remove: (sessionId) => call(Invoke.sessionsRemove, { sessionId }),
    readLog: (sessionId) => call(Invoke.sessionsReadLog, { sessionId }),
    saveOutput: (req) => call(Invoke.sessionsSaveOutput, req),
    attach,
    onChanged: (cb) => subscribe(Events.sessionsChanged, cb),
    onFocusRequest: (cb) => subscribe(Events.sessionsFocus, cb),
  },
  git: {
    info: (folderId) => call(Invoke.gitInfo, { folderId }),
    branches: (folderIds) => call(Invoke.gitBranches, { folderIds }),
    checkout: (folderId, branch) => call(Invoke.gitCheckout, { folderId, branch }),
    createBranch: (folderId, name, from) => call(Invoke.gitCreateBranch, { folderId, name, from }),
    pull: (folderId) => call(Invoke.gitPull, { folderId }),
    push: (folderId) => call(Invoke.gitPush, { folderId }),
    fetch: (folderId) => call(Invoke.gitFetch, { folderId }),
    commit: (folderId, message, paths) => call(Invoke.gitCommit, { folderId, message, paths }),
    history: (folderId) => call(Invoke.gitHistory, { folderId }),
    openRemote: (folderId) => call(Invoke.gitOpenRemote, { folderId }),
  },
  clis: {
    list: () => call(Invoke.clisList),
    openExternal: (folderId, cliId) => call(Invoke.clisOpenExternal, { folderId, cliId }),
  },
  editors: {
    list: () => call(Invoke.editorsList),
    rescan: () => call(Invoke.editorsRescan),
    update: (id, patch) => call(Invoke.editorsUpdate, { id, patch }),
    setDefault: (id) => call(Invoke.editorsSetDefault, { id }),
    open: (editorId, folderIds, solutionPath) => call(Invoke.editorsOpen, { editorId, folderIds, solutionPath }),
    addCustom: (req) => call(Invoke.editorsAddCustom, req),
    removeCustom: (id) => call(Invoke.editorsRemoveCustom, { id }),
    pickExecutable: () => call(Invoke.editorsPickExecutable),
  },
  settings: {
    get: () => call(Invoke.settingsGet),
    update: (patch) => call(Invoke.settingsUpdate, patch),
    pickDirectory: () => call(Invoke.settingsPickDirectory),
    openSessionLogsFolder: () => call(Invoke.settingsOpenSessionLogs),
  },
  app: {
    platform,
    version,
    openExternal: (url) => call(Invoke.appOpenExternal, { url }),
    clipboardWrite: (text) => call(Invoke.appClipboardWrite, { text }),
    clipboardRead: () => call(Invoke.appClipboardRead),
  },
};

contextBridge.exposeInMainWorld('dl', api);
