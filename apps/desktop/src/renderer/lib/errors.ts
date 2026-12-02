import { ErrorCode } from '@devpanel/shared';
import { en } from '../i18n/en';

const KNOWN = new Set<string>(ErrorCode.options);

/** Turn a rejected `window.dl` call (`{code,message}` or Error) into human text. */
export function humanError(err: unknown): string {
  let code: string | undefined;
  let message: string | undefined;
  if (typeof err === 'object' && err !== null) {
    const o = err as { code?: unknown; message?: unknown };
    if (typeof o.code === 'string') code = o.code;
    if (typeof o.message === 'string') message = o.message;
  } else if (typeof err === 'string') {
    message = err;
  }
  if (code && KNOWN.has(code)) {
    const base = en.errors[code as keyof typeof en.errors];
    return message && message !== base ? `${base} (${message})` : base;
  }
  return message ?? en.errors.INTERNAL;
}
