import { create } from 'zustand';
import type { FolderView } from '@devpanel/shared';

interface FoldersState {
  folders: FolderView[];
  loaded: boolean;
  scanning: boolean;
  /** Load once and mirror `onChanged`. Returns the unsubscribe function. */
  init(): () => void;
  rescan(): Promise<void>;
}

export const useFolders = create<FoldersState>((set) => ({
  folders: [],
  loaded: false,
  scanning: false,
  init() {
    let pushed = false;
    const off = window.dl.folders.onChanged((folders) => {
      pushed = true;
      set({ folders, loaded: true });
    });
    void window.dl.folders.list().then((folders) => {
      if (!pushed) set({ folders, loaded: true });
    });
    return off;
  },
  async rescan() {
    set({ scanning: true });
    try {
      await window.dl.folders.rescan();
    } finally {
      set({ scanning: false });
    }
  },
}));
