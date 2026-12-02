/** Pure keyboard decisions for the terminal. */
export type TerminalKeyAction = 'copy' | 'paste' | 'consume' | 'app' | 'pass';

export interface KeyInfo {
  type: string;
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * - `copy`/`paste`: handle via clipboard, do not forward to the process
 * - `consume`: swallow (e.g. Ctrl+Shift+C with nothing selected)
 * - `app`: leave to app-level shortcuts (tab switching), do not forward to the process
 * - `pass`: let xterm send it to the process
 */
export function decideTerminalKey(e: KeyInfo, platform: 'darwin' | 'win32', hasSelection: boolean): TerminalKeyAction {
  if (e.type !== 'keydown') return 'pass';
  const key = e.key.toLowerCase();
  const mod = platform === 'darwin' ? e.metaKey : e.ctrlKey;

  if (e.ctrlKey && key === 'tab') return 'app';
  if (mod && !e.altKey && /^[1-9]$/.test(key)) return 'app';
  if (platform === 'darwin' && e.metaKey && key === 'k') return 'app';

  if (platform === 'darwin') {
    if (e.metaKey && !e.ctrlKey && !e.altKey && key === 'c') return hasSelection ? 'copy' : 'consume';
    if (e.metaKey && !e.ctrlKey && !e.altKey && key === 'v') return 'paste';
    return 'pass';
  }

  // Windows
  if (e.ctrlKey && e.shiftKey && !e.altKey && key === 'c') return hasSelection ? 'copy' : 'consume';
  if (e.ctrlKey && e.shiftKey && !e.altKey && key === 'v') return 'paste';
  if (e.ctrlKey && !e.shiftKey && !e.altKey && key === 'c' && hasSelection) return 'copy';
  return 'pass';
}

/** Terminal links open only for http/https. */
export function isHttpUrl(uri: string): boolean {
  try {
    const u = new URL(uri);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}
