import { create } from 'zustand';
import type { CliToolView } from '@devpanel/shared';

/** AI coding CLIs installed on this machine; refreshed when the window regains focus (one may have been installed). */
export const useClis = create<{ clis: CliToolView[]; load(): Promise<void> }>((set) => ({
  clis: [],
  async load() {
    set({ clis: await window.dl.clis.list() });
  },
}));
