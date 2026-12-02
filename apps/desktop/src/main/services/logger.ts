/**
 * Main's diagnostics go to stderr only (visible when started from a terminal, e.g. `pnpm dev`);
 * the app keeps no log files of its own. Commands may be logged, env values and terminal content never.
 */
export function createLogger() {
  return (msg: string) => {
    try {
      process.stderr.write(`${new Date().toISOString()} ${msg}\n`);
    } catch {
      /* logging must never throw */
    }
  };
}
