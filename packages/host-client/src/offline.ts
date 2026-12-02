import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { SessionsFile, type HostSession } from '@devpanel/protocol';

/**
 * Reads sessions.json read-only while no Host runs: running/stopping/starting records are
 * shown as `interrupted`. Missing or corrupt file yields an empty list.
 */
export function readSessionsFileOffline(dataDir: string): HostSession[] {
  const path = join(dataDir, 'sessions.json');
  let sessions: HostSession[];
  try {
    sessions = SessionsFile.parse(JSON.parse(readFileSync(path, 'utf8'))).sessions;
  } catch {
    return [];
  }
  let mtime: string | null = null;
  try {
    mtime = statSync(path).mtime.toISOString();
  } catch {
    /* ignore */
  }
  return sessions.map((s) =>
    s.state === 'running' || s.state === 'stopping' || s.state === 'starting'
      ? { ...s, state: 'interrupted', activity: 'unknown', pid: null, endedAt: s.endedAt ?? mtime }
      : s,
  );
}

/** Log bytes for read-only display (FR-T9). Empty when persistence is off or the log is gone. */
export function readLog(dataDir: string, session: Pick<HostSession, 'logFile'>): Buffer {
  if (!session.logFile) return Buffer.alloc(0);
  const root = resolve(dataDir);
  const full = resolve(root, session.logFile);
  const rel = relative(root, full);
  if (rel.startsWith('..') || isAbsolute(rel)) return Buffer.alloc(0); // never read outside the data dir
  try {
    return readFileSync(full);
  } catch {
    return Buffer.alloc(0);
  }
}
