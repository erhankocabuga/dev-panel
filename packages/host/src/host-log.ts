import { appendFileSync, renameSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export interface HostLogger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

/**
 * Simple rotating text log (host.log -> host.log.1). Callers must never pass env values or terminal
 * content; only lifecycle facts (ids, pids, error messages).
 */
export function createHostLogger(dataDir: string, now: () => Date, maxBytes = 512 * 1024): HostLogger {
  const file = join(dataDir, 'host.log');
  const rotated = join(dataDir, 'host.log.1');
  const write = (level: string, msg: string): void => {
    try {
      let size = 0;
      try {
        size = statSync(file).size;
      } catch {
        /* missing */
      }
      if (size > maxBytes) {
        rmSync(rotated, { force: true });
        renameSync(file, rotated);
      }
      appendFileSync(file, `${now().toISOString()} ${level} ${msg.replace(/\r?\n/g, ' ')}\n`, { mode: 0o600 });
    } catch {
      /* logging must never throw */
    }
  };
  return { info: (m) => write('INFO', m), warn: (m) => write('WARN', m), error: (m) => write('ERROR', m) };
}
