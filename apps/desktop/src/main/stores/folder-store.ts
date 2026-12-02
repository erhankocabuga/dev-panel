import { z } from 'zod';
import { Detection, ProfileSuggestion } from '@devpanel/shared';

/** folders.json: folder metadata + detection cache. */
export const FolderRecord = z.object({
  path: z.string(),
  name: z.string(),
  pinned: z.boolean().default(false),
  hidden: z.boolean().default(false),
  manuallyAdded: z.boolean().default(false),
  defaultProfileId: z.string().nullable().default(null),
  preferredSolution: z.string().nullable().default(null),
  lastSeenAt: z.string(),
  cache: z
    .object({
      signature: z.string(),
      recognized: z.boolean(),
      detections: z.array(Detection),
      primaryAdapterId: z.string().nullable(),
      suggestions: z.record(z.string(), z.array(ProfileSuggestion)),
    })
    .nullable()
    .default(null),
});
export type FolderRecord = z.infer<typeof FolderRecord>;

export const FoldersFile = z.object({
  schemaVersion: z.literal(1),
  folders: z.record(z.string(), FolderRecord),
});
export type FoldersFile = z.infer<typeof FoldersFile>;
