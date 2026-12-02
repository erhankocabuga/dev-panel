import { z } from 'zod';
import { EditorSource } from '@devpanel/shared';

/** One remembered editor. A record outlives the install: when the editor disappears, `path` keeps the last seen location. */
export const EditorRecord = z.object({
  path: z.string().nullable().default(null),
  source: EditorSource.nullable().default(null),
  /** Legacy, unused: only parsed so older editors.json files still load. */
  manualPath: z.string().nullable().default(null),
  /** Legacy, unused: only parsed so older editors.json files still load. */
  enabled: z.boolean().default(true),
  showInList: z.boolean().default(false),
  lastSeenAt: z.string().nullable().default(null),
});
export type EditorRecord = z.infer<typeof EditorRecord>;

/** An editor the user added by path. */
export const CustomEditorRecord = z.object({
  name: z.string(),
  path: z.string(),
  showInList: z.boolean().default(true),
  addedAt: z.string(),
});
export type CustomEditorRecord = z.infer<typeof CustomEditorRecord>;

/** editors.json: editors found by scans plus the user's preferences for them. */
export const EditorsFile = z.object({
  schemaVersion: z.literal(1),
  defaultEditorId: z.string().nullable().default(null),
  editors: z.record(z.string(), EditorRecord),
  /** User-added editors by id (`custom-<hex>`). */
  custom: z.record(z.string(), CustomEditorRecord).default({}),
});
export type EditorsFile = z.infer<typeof EditorsFile>;

/** Initial (empty) file: editors are auto-detected by the first scan. */
export function defaultEditorsFile(): EditorsFile {
  return { schemaVersion: 1, defaultEditorId: null, editors: {}, custom: {} };
}
