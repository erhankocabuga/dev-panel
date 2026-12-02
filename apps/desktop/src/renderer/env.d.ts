import type { LauncherApi } from '@devpanel/shared';

declare global {
  interface Window {
    dl: LauncherApi;
  }
}

export {};
