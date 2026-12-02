import { create } from 'zustand';
import type { EditorsState } from '@devpanel/shared';

interface EditorsStore {
  state: EditorsState | null;
  scanning: boolean;
  init(): Promise<void>;
  rescan(): Promise<void>;
  update(id: string, patch: { showInList?: boolean }): Promise<void>;
  setDefault(id: string): Promise<void>;
  addCustom(path: string, name?: string): Promise<void>;
  removeCustom(id: string): Promise<void>;
}

export const useEditors = create<EditorsStore>((set) => ({
  state: null,
  scanning: false,
  async init() {
    set({ state: await window.dl.editors.list() });
  },
  async rescan() {
    set({ scanning: true });
    try {
      set({ state: await window.dl.editors.rescan() });
    } finally {
      set({ scanning: false });
    }
  },
  async update(id, patch) {
    set({ state: await window.dl.editors.update(id, patch) });
  },
  async setDefault(id) {
    set({ state: await window.dl.editors.setDefault(id) });
  },
  async addCustom(path, name) {
    set({ state: await window.dl.editors.addCustom({ path, ...(name ? { name } : {}) }) });
  },
  async removeCustom(id) {
    set({ state: await window.dl.editors.removeCustom(id) });
  },
}));
