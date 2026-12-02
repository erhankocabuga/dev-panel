import { BrowserWindow, app, nativeTheme, session, shell, type WebContents } from 'electron';
import { join } from 'node:path';
import { BRAND } from '@devpanel/shared';

const isSafeExternal = (url: string) => /^https?:\/\//i.test(url);

/** Electron hardening checklist. */
export function hardenSession(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
}

/** resources/icon.png next to out/ while developing. */
export function devIconPath(): string {
  return join(__dirname, '../../resources/icon.png');
}

export function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    title: BRAND.productName,
    // Packaged builds take the icon from the app bundle (electron-builder, resources/icon.png).
    ...(app.isPackaged ? {} : { icon: devIconPath() }),
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#11151a' : '#ffffff',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  lockDownNavigation(win.webContents);

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
  return win;
}

function lockDownNavigation(wc: WebContents): void {
  wc.setWindowOpenHandler(({ url }) => {
    if (isSafeExternal(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl && url.startsWith(devUrl)) return;
    e.preventDefault();
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());
}

export { isSafeExternal };
