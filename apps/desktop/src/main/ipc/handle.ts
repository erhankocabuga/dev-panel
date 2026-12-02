import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import { AppError, toErrorPayload } from '@devpanel/shared';
import type { IpcResult } from '../../common/channels.js';

type Logger = (msg: string) => void;

/**
 * Registers a typed handler: validates the sender (main window frame only) and
 * the input with Zod, and wraps results/errors in an IpcResult envelope.
 */
export function createHandler(getWindow: () => BrowserWindow | null, log: Logger) {
  return function handle<S extends z.ZodType, R>(channel: string, schema: S, fn: (input: z.infer<S>, e: IpcMainInvokeEvent) => Promise<R> | R) {
    ipcMain.handle(channel, async (e, raw: unknown): Promise<IpcResult<R>> => {
      const win = getWindow();
      if (!win || e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Unauthorized sender' } };
      }
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: parsed.error.message } };
      }
      try {
        return { ok: true, value: await fn(parsed.data, e) };
      } catch (err) {
        const payload = toErrorPayload(err);
        if (!(err instanceof AppError)) log(`ipc ${channel} failed: ${(err as Error)?.stack ?? String(err)}`);
        return { ok: false, error: payload };
      }
    });
  };
}
