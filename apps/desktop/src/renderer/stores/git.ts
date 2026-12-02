import { create } from 'zustand';
import type { GitInfo } from '@devpanel/shared';

export type GitDialogKind = 'create' | 'commit' | 'changes' | 'history';

interface GitState {
  /** Last known git state per folder (read again each time the menu opens and after every git action). */
  info: Record<string, GitInfo>;
  loading: Record<string, boolean>;
  /** Current branch per folder for the project list (short hash when detached, null = not a repository). */
  branches: Record<string, string | null>;
  /** Reads the branch of these folders (cheap; on list changes and when the window gets focus). */
  loadBranches(folderIds: string[]): Promise<void>;
  /** Folders with a git action running (menu items are disabled meanwhile). */
  busy: Record<string, string>;
  dialog: { kind: GitDialogKind; folderId: string } | null;
  load(folderId: string): Promise<GitInfo | null>;
  setBusy(folderId: string, what: string | null): void;
  openDialog(kind: GitDialogKind, folderId: string): void;
  closeDialog(): void;
}

export const useGit = create<GitState>((set) => ({
  info: {},
  loading: {},
  branches: {},
  busy: {},
  dialog: null,
  async load(folderId) {
    set((s) => ({ loading: { ...s.loading, [folderId]: true } }));
    try {
      const info = await window.dl.git.info(folderId);
      const branch = info.isRepo ? info.branch || info.head || null : null;
      set((s) => ({ info: { ...s.info, [folderId]: info }, branches: { ...s.branches, [folderId]: branch } }));
      return info;
    } catch {
      return null;
    } finally {
      set((s) => ({ loading: { ...s.loading, [folderId]: false } }));
    }
  },
  async loadBranches(folderIds) {
    if (folderIds.length === 0) return;
    try {
      const got = await window.dl.git.branches(folderIds);
      set((s) => {
        const same = Object.entries(got).every(([id, b]) => s.branches[id] === b);
        return same ? s : { branches: { ...s.branches, ...got } };
      });
    } catch {
      // The list simply shows no branch.
    }
  },
  setBusy(folderId, what) {
    set((s) => {
      const busy = { ...s.busy };
      if (what) busy[folderId] = what;
      else delete busy[folderId];
      return { busy };
    });
  },
  openDialog: (kind, folderId) => set({ dialog: { kind, folderId } }),
  closeDialog: () => set({ dialog: null }),
}));
