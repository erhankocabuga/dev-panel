export * from './types.js';
export { posixDialect, pwshDialect, cmdDialect, dialectFor } from './dialects.js';
export { createPlatformAdapter } from './adapter.js';
export { parseEnvNul, fallbackLoginEnv, parsePsTable, collectDescendants } from './darwin.js';
export { normalizeWin32, userHash } from './win32.js';
export { makeWhich, sanitizeEnv } from './common.js';
export type { ExecFn, ExecResult, FsImpl, WhichFn, PlatformOptions } from './common.js';
export { EDITORS, editorById, editorSupportedOn, newestFirst } from './editors.js';
export type { EditorDef, EditorFamily, MacHints, WinHints, WinKnown, WinJetBrains } from './editors.js';
