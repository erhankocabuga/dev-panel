import { z } from 'zod';

/** Fixed list of error codes crossing the main → renderer boundary. */
export const ErrorCode = z.enum([
  'HOST_UNAVAILABLE',
  'SESSION_NOT_FOUND',
  'PROFILE_INVALID',
  'APPROVAL_REQUIRED',
  'CWD_MISSING',
  'IDE_NOT_FOUND',
  'SCAN_FAILED',
  'SHELL_NOT_FOUND',
  'FOLDER_NOT_FOUND',
  'INVALID_INPUT',
  'GIT_FAILED',
  'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorPayload = z.object({
  code: ErrorCode,
  message: z.string(),
  details: z.unknown().optional(),
});
export type ErrorPayload = z.infer<typeof ErrorPayload>;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;
  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }
  toPayload(): ErrorPayload {
    return { code: this.code, message: this.message, ...(this.details === undefined ? {} : { details: this.details }) };
  }
}

export function toErrorPayload(err: unknown): ErrorPayload {
  if (err instanceof AppError) return err.toPayload();
  const parsed = ErrorPayload.safeParse(err);
  if (parsed.success) return parsed.data;
  return { code: 'INTERNAL', message: err instanceof Error ? err.message : String(err) };
}
