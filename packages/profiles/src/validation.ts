import { AppError } from '@devpanel/shared';

export type ValidationResult = { ok: true } | { ok: false; reason: string };
const OK: ValidationResult = { ok: true };
const fail = (reason: string): ValidationResult => ({ ok: false, reason });

export const MAX_SHELL_LINE = 4096;
export const MAX_PROJECT_FILE_BYTES = 256 * 1024;

/** Shell line: non-empty, <= 4096 chars, no C0 control chars (except tab) and no DEL. */
export function validateShellLine(line: string): ValidationResult {
  if (typeof line !== 'string' || line.trim().length === 0) return fail('command is empty');
  if (line.length > MAX_SHELL_LINE) return fail(`command is longer than ${MAX_SHELL_LINE} characters`);
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (c === 0x0a || c === 0x0d) return fail('command must not contain line breaks');
    if ((c < 0x20 && c !== 0x09) || c === 0x7f) return fail('command contains control characters');
  }
  return OK;
}

export function validateArgv(file: string, args: readonly string[] = []): ValidationResult {
  if (typeof file !== 'string' || file.length === 0) return fail('command file is empty');
  if (file.includes('\0') || args.some((a) => a.includes('\0'))) return fail('command contains NUL');
  return OK;
}

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
export function validateEnv(env: Readonly<Record<string, string>>): ValidationResult {
  for (const [k, v] of Object.entries(env)) {
    if (!ENV_KEY.test(k)) return fail(`invalid env key '${k}'`);
    if (v.includes('\0')) return fail(`env value of '${k}' contains NUL`);
  }
  return OK;
}

/** Lexical check: relative, no drive/UNC/absolute, `..` never climbs above the folder. */
export function validateRelativeCwd(cwd: string): ValidationResult {
  if (cwd.includes('\0')) return fail('cwd contains NUL');
  if (cwd === '') return OK;
  if (/^[A-Za-z]:/.test(cwd) || cwd.startsWith('/') || cwd.startsWith('\\')) return fail('cwd must be relative');
  let depth = 0;
  for (const seg of cwd.split(/[\\/]+/)) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      depth--;
      if (depth < 0) return fail('cwd escapes the folder');
    } else depth++;
  }
  return OK;
}

export function detectSep(path: string): '/' | '\\' {
  return /^[A-Za-z]:/.test(path) || path.startsWith('\\\\') ? '\\' : '/';
}

/** Join a validated relative cwd onto the folder path using the folder's separator. */
export function joinCwd(folderRealPath: string, cwd: string): string {
  const sep = detectSep(folderRealPath);
  const base = folderRealPath.length > 1 ? folderRealPath.replace(/[\\/]+$/, '') : folderRealPath;
  const parts: string[] = [];
  for (const seg of cwd.split(/[\\/]+/)) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  if (parts.length === 0) return base;
  return (base.endsWith(sep) ? base : base + sep) + parts.join(sep);
}

/**
 * Resolves the cwd and verifies, after following symlinks via the injected
 * `realpath`, that it is still inside the folder.
 */
export async function resolveCwd(
  folderRealPath: string,
  cwd: string,
  realpath: (path: string) => Promise<string>,
): Promise<string> {
  const v = validateRelativeCwd(cwd);
  if (!v.ok) throw new AppError('PROFILE_INVALID', v.reason, { cwd });
  const joined = joinCwd(folderRealPath, cwd);
  let real: string;
  try {
    real = await realpath(joined);
  } catch {
    throw new AppError('CWD_MISSING', `Working directory does not exist: ${joined}`, { cwd });
  }
  const sep = detectSep(folderRealPath);
  const norm = (p: string) => {
    const t = p.length > 1 ? p.replace(/[\\/]+$/, '') : p;
    return sep === '\\' ? t.toLowerCase() : t;
  };
  const root = norm(folderRealPath);
  const target = norm(real);
  const prefix = root.endsWith(sep) ? root : root + sep;
  if (target !== root && !target.startsWith(prefix)) {
    throw new AppError('PROFILE_INVALID', 'Working directory resolves outside the folder', { cwd });
  }
  return real;
}
