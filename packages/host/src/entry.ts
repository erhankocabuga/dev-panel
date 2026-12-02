/**
 * Terminal Host process entry. Run as:
 *   ELECTRON_RUN_AS_NODE=1 <electron> entry.js --data-dir <dir> --app-version <v> [--persist-output 0|1] [--endpoint <path>]
 * This is the composition root: the only place that imports @devpanel/platform.
 */
import { chmodSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { collectDescendants, createPlatformAdapter, dialectFor, parsePsTable } from '@devpanel/platform';
import { startHost } from './host.js';
import { createHostLogger } from './host-log.js';
import { HostAlreadyRunningError, type HostPlatform } from './platform.js';

const execFileAsync = promisify(execFile);

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'data-dir': { type: 'string' },
      'app-version': { type: 'string' },
      'persist-output': { type: 'string' },
      endpoint: { type: 'string' },
    },
  });
  const dataDir = values['data-dir'];
  if (!dataDir) {
    process.stderr.write('missing --data-dir\n');
    process.exit(2);
  }
  const logger = createHostLogger(dataDir, () => new Date());
  process.on('uncaughtException', (e) => logger.error(`uncaughtException: ${e?.stack ?? e}`));
  process.on('unhandledRejection', (e) => logger.error(`unhandledRejection: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`));

  const adapter = createPlatformAdapter();
  const platform: HostPlatform = {
    supportsActivity: adapter.id !== 'win32',
    resolveDefaultShell: () => adapter.shell.resolveDefault({ shell: { darwin: null, win32: null } }),
    dialect: (kind) => dialectFor(kind),
    killTree: async (pid, mode, tracked = []) => {
      await adapter.process.killTree(pid, mode);
      if (mode === 'force') {
        // orphans the adapter's tree walk can no longer see (re-parented after their parent died)
        for (const p of tracked) {
          if (p > 1 && adapter.process.isAlive(p)) {
            try {
              process.kill(p, 'SIGKILL');
            } catch {
              /* gone */
            }
          }
        }
      }
    },
    listTree: async (pid) => {
      if (adapter.id === 'win32') return []; // Windows Job Objects are not used yet
      try {
        const { stdout } = await execFileAsync('ps', ['-Ao', 'pid=,ppid='], { maxBuffer: 8 * 1024 * 1024 });
        return collectDescendants(parsePsTable(stdout), pid);
      } catch {
        return [];
      }
    },
    isAlive: (pid) => adapter.process.isAlive(pid),
    sanitizeEnv: (env) => adapter.process.sanitizeEnv(env),
    secureDir: async (dir) => {
      await adapter.ipc.secureEndpoint();
      try {
        chmodSync(dir, 0o700);
      } catch {
        /* not applicable on Windows */
      }
    },
  };

  let host;
  try {
    host = await startHost({
      dataDir,
      endpoint: values.endpoint ?? adapter.ipc.endpoint(),
      platform,
      appVersion: values['app-version'] ?? '0.0.0',
      persistOutput: values['persist-output'] !== '0',
      onExit: () => process.exit(0),
    });
  } catch (e) {
    if (e instanceof HostAlreadyRunningError) {
      logger.info('another Host is already running; exiting');
      process.exit(0);
    }
    logger.error(`startup failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    process.exit(1);
  }
  const shutdown = (): void => {
    void host.close().finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void main();
