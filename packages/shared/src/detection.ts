import { z } from 'zod';

export const Confidence = z.enum(['high', 'medium', 'low']);
export type Confidence = z.infer<typeof Confidence>;

export const ProfileKind = z.enum(['dev', 'start', 'test', 'build', 'watch', 'custom']);
export type ProfileKind = z.infer<typeof ProfileKind>;

export const Evidence = z.object({ file: z.string(), note: z.string() });
export type Evidence = z.infer<typeof Evidence>;

/** Runtime and framework are separate fields; `facts` is adapter specific. */
export const Detection = z.object({
  adapterId: z.string(),
  runtime: z.string(),
  frameworks: z.array(z.string()),
  confidence: Confidence,
  evidence: z.array(Evidence),
  facts: z.record(z.string(), z.unknown()),
});
export type Detection = z.infer<typeof Detection>;

/** Adapters emit `argv`; user-written free-form lines are `shell`. */
export const CommandSpec = z.discriminatedUnion('type', [
  z.object({ type: z.literal('argv'), file: z.string(), args: z.array(z.string()) }),
  z.object({ type: z.literal('shell'), line: z.string() }),
]);
export type CommandSpec = z.infer<typeof CommandSpec>;

export const ProfileSuggestion = z.object({
  /** Stable key inside the adapter, e.g. `script:dev`. */
  key: z.string(),
  name: z.string(),
  kind: ProfileKind,
  command: CommandSpec,
  /** Relative to the folder. */
  cwd: z.string().optional(),
  confidence: Confidence,
  defaultCandidate: z.boolean(),
  provenance: z.object({ file: z.string(), detail: z.string().optional() }),
});
export type ProfileSuggestion = z.infer<typeof ProfileSuggestion>;

export type Platform = 'darwin' | 'win32';
