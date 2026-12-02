export const platform = (): 'darwin' | 'win32' => window.dl?.app.platform ?? 'darwin';

/** Primary modifier for app shortcuts: Cmd on macOS, Ctrl on Windows. */
export function hasMod(e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey'>): boolean {
  return platform() === 'darwin' ? e.metaKey : e.ctrlKey;
}
