import { z } from 'zod';
import { SessionActivity, SessionState } from '@devpanel/shared';

/** A session as known by the Host; also the record shape of sessions.json. Env values are never stored. */
export const HostSession = z.object({
  id: z.string(),
  hostInstanceId: z.string(),
  state: SessionState,
  activity: SessionActivity,
  title: z.string(),
  cwd: z.string(),
  commandPreview: z.string().nullable(),
  shell: z.string(),
  pid: z.number().int().nullable(),
  labels: z.record(z.string(), z.string()),
  createdAt: z.string(),
  endedAt: z.string().nullable(),
  exitCode: z.number().int().nullable(),
  error: z.string().nullable(),
  /** Relative to the host data dir, e.g. `logs/<id>.log`; null when output persistence is off. */
  logFile: z.string().nullable(),
});
export type HostSession = z.infer<typeof HostSession>;

export const SessionsFile = z.object({
  schemaVersion: z.literal(1),
  sessions: z.array(HostSession),
});
export type SessionsFile = z.infer<typeof SessionsFile>;

/** host.json. */
export const HostInfo = z.object({
  pid: z.number().int(),
  instanceId: z.string(),
  startedAt: z.string(),
  protocolVersion: z.string(),
  appVersion: z.string(),
  endpoint: z.string(),
});
export type HostInfo = z.infer<typeof HostInfo>;
