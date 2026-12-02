import type { Settings, SettingsPatch } from './settings.js';
import type {
  ApproveRequest,
  CliToolView,
  EditorsState,
  FolderView,
  GitCommit,
  GitInfo,
  ResolvedProfile,
  RunRequest,
  RunResult,
  SessionView,
  UserProfileDraft,
} from './views.js';

export type Unsubscribe = () => void;

/** Live terminal stream for one attached session (MessagePort backed). */
export interface TerminalChannel {
  readonly sessionId: string;
  /** Keyboard input. */
  write(data: string): void;
  /** Output bytes; first the snapshot, then live data. */
  onData(cb: (bytes: Uint8Array) => void): Unsubscribe;
  /** Flow control: number of bytes the terminal has processed. */
  ack(bytes: number): void;
  resize(cols: number, rows: number): void;
  close(): void;
}

/** The preload API exposed as `window.dl`. Renderer talks in ids, never commands/paths. */
export interface LauncherApi {
  folders: {
    list(): Promise<FolderView[]>;
    rescan(): Promise<void>;
    setPinned(folderId: string, pinned: boolean): Promise<void>;
    setHidden(folderId: string, hidden: boolean): Promise<void>;
    addManual(): Promise<FolderView | null>;
    /** Forgets every project and clears the projects root, so nothing is scanned until one is added. */
    clearAll(): Promise<void>;
    revealInFileManager(folderId: string): Promise<void>;
    copyPath(folderId: string): Promise<void>;
    onChanged(cb: (folders: FolderView[]) => void): Unsubscribe;
  };
  profiles: {
    list(folderId: string): Promise<ResolvedProfile[]>;
    saveUserProfile(folderId: string, draft: UserProfileDraft): Promise<ResolvedProfile>;
    deleteUserProfile(folderId: string, profileId: string): Promise<void>;
    setDefault(folderId: string, profileId: string | null): Promise<void>;
  };
  sessions: {
    list(): Promise<SessionView[]>;
    run(req: RunRequest): Promise<RunResult>;
    approve(req: ApproveRequest): Promise<RunResult>;
    /** New terminal tab in the folder running an installed AI CLI (see `clis.list`). */
    openCli(folderId: string, cliId: string): Promise<SessionView>;
    openShell(folderId: string): Promise<SessionView>;
    rerun(sessionId: string): Promise<RunResult>;
    stop(sessionId: string): Promise<void>;
    remove(sessionId: string): Promise<void>;
    readLog(sessionId: string): Promise<Uint8Array>;
    /** Save dialog, then writes the terminal's plain-text output; false when cancelled. */
    saveOutput(req: { name: string; text: string }): Promise<boolean>;
    attach(sessionId: string, size: { cols: number; rows: number }): Promise<TerminalChannel>;
    onChanged(cb: (sessions: SessionView[]) => void): Unsubscribe;
    /** Main asks the renderer to focus a session tab (e.g. after Run → focused). */
    onFocusRequest(cb: (sessionId: string) => void): Unsubscribe;
  };
  clis: {
    /** AI coding CLIs found on this machine (looked up again on every call). */
    list(): Promise<CliToolView[]>;
    /** Runs the CLI in the folder in a terminal window outside Dev Panel (Terminal/iTerm, Windows Terminal). */
    openExternal(folderId: string, cliId: string): Promise<void>;
  };
  /** Git in a project folder. Every call that changes something returns a short summary line. */
  git: {
    info(folderId: string): Promise<GitInfo>;
    /** Current branch per folder for the project list (short hash when detached, null when not a repository). */
    branches(folderIds: string[]): Promise<Record<string, string | null>>;
    /** Switches to a local branch. Uncommitted changes stay; git refuses when they would be overwritten. */
    checkout(folderId: string, branch: string): Promise<string>;
    /** Creates `name` from `from` (fetching first when `from` is a remote branch) and switches to it. */
    createBranch(folderId: string, name: string, from: string): Promise<string>;
    /** Fast-forward only: never creates a merge on its own. */
    pull(folderId: string): Promise<string>;
    /** Sets the upstream on the first push. Never forces. */
    push(folderId: string): Promise<string>;
    fetch(folderId: string): Promise<string>;
    /** Stages the given paths (null = every change) and commits them. */
    commit(folderId: string, message: string, paths: string[] | null): Promise<string>;
    history(folderId: string): Promise<GitCommit[]>;
    openRemote(folderId: string): Promise<void>;
  };
  editors: {
    list(): Promise<EditorsState>;
    /** Looks for installed editors again. */
    rescan(): Promise<EditorsState>;
    update(id: string, patch: { showInList?: boolean }): Promise<EditorsState>;
    setDefault(id: string): Promise<EditorsState>;
    /** Adds a user-chosen editor (app bundle or executable). Rejects a missing path or a duplicate. */
    addCustom(req: { path: string; name?: string }): Promise<EditorsState>;
    removeCustom(id: string): Promise<EditorsState>;
    /** Native file picker for an editor executable (macOS: .app bundles are selectable); null when cancelled. */
    pickExecutable(): Promise<string | null>;
    /** One folder opens it (or its solution); several need an editor with workspace support. */
    open(editorId: string, folderIds: string[], solutionPath?: string): Promise<void>;
  };
  settings: {
    get(): Promise<Settings>;
    update(patch: SettingsPatch): Promise<Settings>;
    pickDirectory(): Promise<string | null>;
    /** Opens the folder holding saved terminal output (session history). */
    openSessionLogsFolder(): Promise<void>;
  };
  app: {
    platform: 'darwin' | 'win32';
    version: string;
    openExternal(url: string): Promise<void>;
    /** System clipboard (the renderer has no clipboard permission). */
    clipboardWrite(text: string): Promise<void>;
    clipboardRead(): Promise<string>;
  };
}
