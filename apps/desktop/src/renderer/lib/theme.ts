import { useEffect, useState } from 'react';
import type { Settings } from '@devpanel/shared';

export type ThemeSetting = Settings['ui']['theme'];
export type ResolvedTheme = 'light' | 'dark';

/** Fired on `window` after `data-theme` changed, so canvas-based widgets (xterm) can re-read tokens. */
export const THEME_EVENT = 'dl:theme';

const query = () => window.matchMedia('(prefers-color-scheme: light)');

export function resolveTheme(setting: ThemeSetting): ResolvedTheme {
  if (setting === 'light' || setting === 'dark') return setting;
  return query().matches ? 'light' : 'dark';
}

/** The theme currently applied to the document. */
export function currentTheme(): ResolvedTheme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : document.documentElement.dataset.theme === 'dark' ? 'dark' : resolveTheme('system');
}

/** Applies the setting to `<html data-theme>` and follows the OS while the setting is `system`. */
export function useApplyTheme(setting: ThemeSetting | undefined): ResolvedTheme {
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme(setting ?? 'system'));
  useEffect(() => {
    if (!setting) return;
    const apply = () => {
      const next = resolveTheme(setting);
      document.documentElement.dataset.theme = next;
      setResolved(next);
      window.dispatchEvent(new Event(THEME_EVENT));
    };
    apply();
    if (setting !== 'system') return;
    const mq = query();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [setting]);
  return resolved;
}
