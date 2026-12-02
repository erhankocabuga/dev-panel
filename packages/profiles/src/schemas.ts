import { z } from 'zod';
import { CommandSpec, ProfileKind } from '@devpanel/shared';

export const UserProfile = z.object({
  id: z.string().regex(/^user:.+/),
  name: z.string().min(1),
  kind: ProfileKind,
  command: CommandSpec,
  cwd: z.string().default('.'),
  env: z.record(z.string(), z.string()).default({}),
  overrides: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type UserProfile = z.infer<typeof UserProfile>;

export const ProfilesFile = z.object({
  schemaVersion: z.literal(1),
  profiles: z.record(z.string(), z.array(UserProfile)),
});
export type ProfilesFile = z.infer<typeof ProfilesFile>;

export const TrustRecord = z.object({
  folderId: z.string(),
  folderRealPath: z.string(),
  profileId: z.string(),
  fingerprint: z.string().regex(/^sha256:[0-9a-f]+$/),
  approvedCommand: z.string(),
  approvedDetail: z.string().nullable().default(null),
  approvedAt: z.string(),
});
export type TrustRecord = z.infer<typeof TrustRecord>;

export const TrustFile = z.object({
  schemaVersion: z.literal(1),
  records: z.array(TrustRecord),
});
export type TrustFile = z.infer<typeof TrustFile>;

export const FILE_PROFILE_ID = /^[a-z0-9][a-z0-9-_]{0,31}$/;

export const ProjectFileProfile = z.object({
  id: z.string().regex(FILE_PROFILE_ID),
  name: z.string().min(1),
  kind: ProfileKind,
  command: z.union([z.string(), z.object({ darwin: z.string().optional(), win32: z.string().optional() })]),
  cwd: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
});
export type ProjectFileProfile = z.infer<typeof ProjectFileProfile>;

export const ProjectFile = z.object({
  version: z.literal(1),
  defaultProfile: z.string().optional(),
  profiles: z.array(ProjectFileProfile),
});
export type ProjectFile = z.infer<typeof ProjectFile>;
