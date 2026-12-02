import { create } from 'zustand';
import type { Settings, SettingsPatch } from '@devpanel/shared';

interface SettingsState {
  settings: Settings | null;
  init(): Promise<void>;
  update(patch: SettingsPatch): Promise<void>;
}

export const useSettings = create<SettingsState>((set) => ({
  settings: null,
  async init() {
    set({ settings: await window.dl.settings.get() });
  },
  async update(patch) {
    set({ settings: await window.dl.settings.update(patch) });
  },
}));
