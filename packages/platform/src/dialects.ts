import type { ShellKind } from '@devpanel/protocol';
import type { CommandSpec } from '@devpanel/shared';
import type { ShellDialect } from './types.js';

function build(
  kind: ShellKind,
  quoteArg: (arg: string) => string,
  quoteFile: (file: string) => string,
): ShellDialect {
  return {
    kind,
    quoteArg,
    enter: '\r',
    render(cmd: CommandSpec): string {
      if (cmd.type === 'shell') return cmd.line;
      return [quoteFile(cmd.file), ...cmd.args.map(quoteArg)].join(' ');
    },
  };
}

// ---------------------------------------------------------------- POSIX

const POSIX_SAFE = /^[A-Za-z0-9_@%+=:,./-]+$/;

function posixQuote(arg: string): string {
  if (arg !== '' && POSIX_SAFE.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** sh/bash/zsh. Single quotes; `'` is written as `'\''`. Newlines survive inside single quotes. */
export const posixDialect: ShellDialect = build('posix', posixQuote, posixQuote);

// ---------------------------------------------------------------- PowerShell

// Bare words only. `@` (splatting), `%` (alias), `,` (array operator), `$`, `;`, `&`,
// backtick, `#`, braces, quotes etc. are all quoted. Backslash is literal in PowerShell.
const PS_SAFE = /^[A-Za-z0-9_+=:./\\-]+$/;

function psNeedsQuote(s: string): boolean {
  return s === '' || !PS_SAFE.test(s);
}

/**
 * PowerShell treats the typographic single quotes U+2018..U+201B as quote characters too,
 * so each of them is doubled like a plain `'`.
 *
 * Known limit: Windows PowerShell 5.1 re-parses embedded `"` in arguments passed to native
 * executables (legacy behaviour); args containing `"` may need extra care there. pwsh 7.3+
 * passes them verbatim.
 */
function psQuote(arg: string): string {
  if (!psNeedsQuote(arg)) return arg;
  return `'${arg.replace(/['‘’‚‛]/g, (c) => c + c)}'`;
}

function psQuoteFile(file: string): string {
  // A quoted string at the start of a line is an expression, not a command: needs `& `.
  return psNeedsQuote(file) ? `& ${psQuote(file)}` : file;
}

/** Windows PowerShell and pwsh (also used for ShellKind 'powershell'). */
export const pwshDialect: ShellDialect = build('pwsh', psQuote, psQuoteFile);

// ---------------------------------------------------------------- cmd.exe

const CMD_SPECIAL = /[\s&|<>^()%!",;=]/;

/**
 * cmd.exe quoting for a line TYPED into an interactive cmd (not a batch file).
 * - args with whitespace or cmd metacharacters are wrapped in `"`; `"` is escaped as `""`.
 * - `%`: cmd expands `%VAR%` even inside quotes, so each `%` is emitted outside the quotes
 *   as `^%` (e.g. `a%b` -> `"a"^%"b"`). Best effort; no escape is perfect on the command line.
 * Limits: `!` is only safe when delayed expansion is off (default); embedded newlines cannot
 * be represented; `""` is understood by MSVCRT-style programs but other parsers may differ.
 */
function cmdQuote(arg: string): string {
  if (arg !== '' && !CMD_SPECIAL.test(arg)) return arg;
  const body = arg.replace(/"/g, '""').replace(/%/g, '"^%"');
  return `"${body}"`;
}

export const cmdDialect: ShellDialect = build('cmd', cmdQuote, cmdQuote);

/** Always-quoted cmd form, for building `cmd /s /c "..."` arguments (see ide launch). */
export function cmdQuoteForce(arg: string): string {
  return `"${arg.replace(/"/g, '""')}"`;
}

export function dialectFor(kind: ShellKind): ShellDialect {
  switch (kind) {
    case 'posix':
      return posixDialect;
    case 'pwsh':
    case 'powershell':
      return pwshDialect;
    case 'cmd':
      return cmdDialect;
  }
}
