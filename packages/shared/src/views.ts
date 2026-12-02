import { z } from 'zod';
import { Detection, ProfileKind } from './detection.js';

/** View models sent to the renderer. */
export const FolderView = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  pinned: z.boolean(),
  hidden: z.boolean(),
  recognized: z.boolean(),
  primary: z.object({ runtime: z.string(), frameworks: z.array(z.string()) }).nullable(),
  detections: z.array(Detection),
  hasSolution: z.boolean(),
  solutions: z.array(z.string()),
  profileCount: z.number().int(),
  defaultProfileId: z.string().nullable(),
  liveSessionIds: z.array(z.string()),
  /** Warnings such as invalid `.devpanel.json` profiles. */
  warnings: z.array(z.string()),
});
export type FolderView = z.infer<typeof FolderView>;

export const ProfileSource = z.enum(['user', 'file', 'auto']);
export type ProfileSource = z.infer<typeof ProfileSource>;

export const TrustState = z.enum(['trusted', 'needsApproval', 'changed']);
export type TrustState = z.infer<typeof TrustState>;

export const ResolvedProfile = z.object({
  id: z.string(),
  name: z.string(),
  kind: ProfileKind,
  source: ProfileSource,
  commandPreview: z.string(),
  cwd: z.string(),
  envKeys: z.array(z.string()),
  trust: TrustState,
  isDefault: z.boolean(),
  availableOnThisPlatform: z.boolean(),
  confidence: z.enum(['high', 'medium', 'low']),
  /** For `user` profiles that customise a file/auto profile. */
  overrides: z.string().nullable(),
  provenance: z.object({ file: z.string(), detail: z.string().optional() }).nullable(),
});
export type ResolvedProfile = z.infer<typeof ResolvedProfile>;

export const SessionState = z.enum(['starting', 'running', 'stopping', 'exited', 'interrupted']);
export type SessionState = z.infer<typeof SessionState>;

export const SessionActivity = z.enum(['busy', 'idle', 'unknown']);
export type SessionActivity = z.infer<typeof SessionActivity>;

export const SessionView = z.object({
  id: z.string(),
  title: z.string(),
  folderId: z.string().nullable(),
  profileId: z.string().nullable(),
  state: SessionState,
  activity: SessionActivity,
  exitCode: z.number().int().nullable(),
  createdAt: z.string(),
  endedAt: z.string().nullable(),
  /** Set when the session could not start (e.g. shell missing). */
  error: z.string().nullable(),
  /** UI-only connection hint: Main is reconnecting to the Host. */
  connection: z.enum(['connected', 'reconnecting']),
});
export type SessionView = z.infer<typeof SessionView>;

export const LaunchPreview = z.object({
  folderId: z.string(),
  profileId: z.string(),
  profileName: z.string(),
  source: ProfileSource,
  commandLine: z.string(),
  cwd: z.string(),
  env: z.record(z.string(), z.string()),
  provenance: z.object({ file: z.string(), detail: z.string().optional() }).nullable(),
  /** Previously approved command when the fingerprint changed. */
  previousCommand: z.string().nullable(),
  previousDetail: z.string().nullable(),
  reason: z.enum(['firstRun', 'changed']),
});
export type LaunchPreview = z.infer<typeof LaunchPreview>;

export const RunResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('started'), session: SessionView }),
  z.object({ kind: z.literal('focused'), session: SessionView }),
  z.object({ kind: z.literal('needsApproval'), approvalToken: z.string(), preview: LaunchPreview }),
  z.object({ kind: z.literal('needsChoice'), candidates: z.array(ResolvedProfile) }),
  z.object({ kind: z.literal('needsProfile') }),
]);
export type RunResult = z.infer<typeof RunResult>;

export const RunRequest = z.object({
  folderId: z.string().min(1),
  profileId: z.string().min(1).optional(),
  forceNew: z.boolean().optional(),
  /** From the choice dialog: "make default for this folder". */
  makeDefault: z.boolean().optional(),
});
export type RunRequest = z.infer<typeof RunRequest>;

export const ApproveRequest = z.object({
  approvalToken: z.string().min(1),
  /** "Run and remember" vs "Run once". */
  remember: z.boolean(),
});
export type ApproveRequest = z.infer<typeof ApproveRequest>;

export const UserProfileDraft = z.object({
  /** Present when editing an existing user profile. */
  id: z.string().optional(),
  name: z.string().min(1).max(100),
  kind: ProfileKind,
  commandLine: z.string().min(1).max(4096),
  cwd: z.string().default('.'),
  env: z.record(z.string(), z.string()).default({}),
  /** Id of the file/auto profile being customised. */
  overrides: z.string().nullable().default(null),
});
export type UserProfileDraft = z.infer<typeof UserProfileDraft>;

export const IdeLocation = z.object({ path: z.string(), source: z.enum(['settings', 'known', 'path']), version: z.string().optional() });
export type IdeLocation = z.infer<typeof IdeLocation>;

export const EditorFamily = z.enum(['vscode', 'jetbrains', 'visualstudio', 'zed', 'sublime', 'custom']);
export type EditorFamily = z.infer<typeof EditorFamily>;

export const EditorSource = z.enum(['settings', 'known', 'path']);
export type EditorSource = z.infer<typeof EditorSource>;

/** One detected editor, as shown in Settings and the project list. Editors that are not found are not listed. */
export const EditorView = z.object({
  id: z.string(),
  name: z.string(),
  family: EditorFamily,
  /** Detected path. */
  path: z.string().nullable(),
  source: EditorSource.nullable(),
  showInList: z.boolean(),
  isDefault: z.boolean(),
  supportsWorkspace: z.boolean(),
  opensSolutions: z.boolean(),
  /** Added by the user (Settings › Editors › Add editor); `family` is then 'custom'. */
  custom: z.boolean(),
});
export type EditorView = z.infer<typeof EditorView>;

export const EditorsState = z.object({
  editors: z.array(EditorView),
  defaultEditorId: z.string().nullable(),
  /** Custom editors whose file is gone: shown (greyed) only in Settings so they can still be removed. */
  missingCustom: z.array(EditorView),
});
export type EditorsState = z.infer<typeof EditorsState>;

/** An installed AI coding CLI (Claude Code, Antigravity, Copilot) that can be opened in a project. */
export const CliToolView = z.object({ id: z.string(), name: z.string() });
export type CliToolView = z.infer<typeof CliToolView>;

/** One changed path in `git status` (paths are relative to the repository root). */
export type GitChangeKind = 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';
export interface GitChange {
  path: string;
  /** Renames: the old path. */
  from?: string;
  kind: GitChangeKind;
}

/** Git state of a project folder, read fresh each time the menu opens. */
export type GitInfo =
  | { isRepo: false; reason: 'not-repo' | 'no-git' }
  | {
      isRepo: true;
      /** Repository root (may be above the project folder). */
      root: string;
      /** Current branch; null on a detached HEAD. */
      branch: string | null;
      /** Short commit id of HEAD; '' before the first commit. */
      head: string;
      branches: string[];
      /** e.g. `origin/main` (no `origin/HEAD`). */
      remoteBranches: string[];
      remotes: string[];
      upstream: string | null;
      ahead: number;
      behind: number;
      changes: GitChange[];
      /** Browser address of the repository (https), when the remote is on a web host. */
      webUrl: string | null;
    };

export interface GitCommit {
  hash: string;
  date: string;
  author: string;
  subject: string;
}
