import { z } from 'zod';
import { CommandSpec } from '@devpanel/shared';

/** Which quoting dialect a shell uses. */
export const ShellKind = z.enum(['posix', 'pwsh', 'powershell', 'cmd']);
export type ShellKind = z.infer<typeof ShellKind>;

export const ShellSpec = z.object({
  file: z.string().min(1),
  args: z.array(z.string()),
  kind: ShellKind,
});
export type ShellSpec = z.infer<typeof ShellSpec>;

/**
 * The single input of the Host. Produced by the profile engine in Main.
 * `labels` is opaque to the Host.
 */
export const LaunchSpec = z.object({
  cwd: z.string().min(1),
  /** Absent = empty interactive shell. */
  command: CommandSpec.optional(),
  env: z.record(z.string(), z.string()),
  title: z.string(),
  labels: z.record(z.string(), z.string()),
  /** Shell chosen by Main from settings; Host falls back to platform default. */
  shell: ShellSpec.optional(),
  /** Initial PTY size. */
  cols: z.number().int().positive().optional(),
  rows: z.number().int().positive().optional(),
});
export type LaunchSpec = z.infer<typeof LaunchSpec>;
