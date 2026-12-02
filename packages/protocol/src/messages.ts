import { z } from 'zod';
import { LaunchSpec } from './launch-spec.js';
import { HostSession } from './session.js';

const req = { requestId: z.string().optional() };

// ---- Client → Host ----
export const Hello = z.object({ type: z.literal('hello'), ...req, protocolVersion: z.string(), token: z.string(), client: z.string() });
export const SessionCreate = z.object({ type: z.literal('session.create'), ...req, spec: LaunchSpec });
export const SessionList = z.object({ type: z.literal('session.list'), ...req });
export const SessionAttach = z.object({
  type: z.literal('session.attach'),
  ...req,
  sessionId: z.string(),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
});
export const SessionDetach = z.object({ type: z.literal('session.detach'), ...req, channel: z.number().int() });
export const SessionResize = z.object({
  type: z.literal('session.resize'),
  ...req,
  sessionId: z.string(),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
});
export const SessionAck = z.object({ type: z.literal('session.ack'), channel: z.number().int(), bytes: z.number().int().nonnegative() });
export const SessionStop = z.object({ type: z.literal('session.stop'), ...req, sessionId: z.string(), mode: z.enum(['graceful', 'force']) });
export const SessionRemove = z.object({ type: z.literal('session.remove'), ...req, sessionId: z.string() });
export const HostShutdown = z.object({ type: z.literal('host.shutdown'), ...req, stopSessions: z.boolean() });
export const HostPing = z.object({ type: z.literal('host.ping'), ...req });

export const ClientMessage = z.discriminatedUnion('type', [
  Hello,
  SessionCreate,
  SessionList,
  SessionAttach,
  SessionDetach,
  SessionResize,
  SessionAck,
  SessionStop,
  SessionRemove,
  HostShutdown,
  HostPing,
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

// ---- Host → Client ----
export const HostErrorCode = z.enum([
  'AUTH_FAILED',
  'VERSION_MISMATCH',
  'BAD_MESSAGE',
  'SESSION_NOT_FOUND',
  'CWD_MISSING',
  'SHELL_NOT_FOUND',
  'SESSION_LIVE',
  'INTERNAL',
]);
export type HostErrorCode = z.infer<typeof HostErrorCode>;

export const Welcome = z.object({ type: z.literal('welcome'), ...req, protocolVersion: z.string(), instanceId: z.string(), appVersion: z.string() });
export const SessionCreated = z.object({ type: z.literal('session.created'), ...req, session: HostSession });
export const SessionListResult = z.object({ type: z.literal('session.list.result'), ...req, sessions: z.array(HostSession) });
export const SessionAttached = z.object({
  type: z.literal('session.attached'),
  ...req,
  sessionId: z.string(),
  channel: z.number().int(),
  snapshotBytes: z.number().int().nonnegative(),
});
/** Sent when the Host closes a channel on its own (session removed, another client took over). */
export const ChannelClosed = z.object({ type: z.literal('channel.closed'), channel: z.number().int(), reason: z.string() });
export const SessionStateMsg = z.object({ type: z.literal('session.state'), session: HostSession });
export const SessionRemoved = z.object({ type: z.literal('session.removed'), sessionId: z.string() });
export const Ok = z.object({ type: z.literal('ok'), ...req });
export const ErrorMsg = z.object({ type: z.literal('error'), ...req, code: HostErrorCode, message: z.string() });

export const HostMessage = z.discriminatedUnion('type', [
  Welcome,
  SessionCreated,
  SessionListResult,
  SessionAttached,
  ChannelClosed,
  SessionStateMsg,
  SessionRemoved,
  Ok,
  ErrorMsg,
]);
export type HostMessage = z.infer<typeof HostMessage>;
