import { AppError, type ProfileKind } from '@devpanel/shared';
import type { UserProfile } from './schemas.js';
import { validateEnv, validateRelativeCwd, validateShellLine } from './validation.js';

export interface UserProfileDraft {
  name: string;
  kind: ProfileKind;
  line: string;
  cwd?: string;
  env?: Record<string, string>;
  overrides?: string | null;
}

function check(draft: UserProfileDraft): { cwd: string; env: Record<string, string> } {
  if (draft.name.trim().length === 0) throw new AppError('PROFILE_INVALID', 'Profile name is empty');
  const cwd = draft.cwd ?? '.';
  const env = draft.env ?? {};
  for (const r of [validateShellLine(draft.line), validateEnv(env), validateRelativeCwd(cwd)]) {
    if (!r.ok) throw new AppError('PROFILE_INVALID', r.reason);
  }
  return { cwd, env };
}

export function createUserProfile(draft: UserProfileDraft, now: Date | string, uuid: string): UserProfile {
  const { cwd, env } = check(draft);
  return {
    id: `user:${uuid}`,
    name: draft.name,
    kind: draft.kind,
    command: { type: 'shell', line: draft.line },
    cwd,
    env,
    overrides: draft.overrides ?? null,
    createdAt: typeof now === 'string' ? now : now.toISOString(),
  };
}

export function updateUserProfile(existing: UserProfile, draft: UserProfileDraft): UserProfile {
  const { cwd, env } = check(draft);
  return {
    ...existing,
    name: draft.name,
    kind: draft.kind,
    command: { type: 'shell', line: draft.line },
    cwd,
    env,
    overrides: draft.overrides === undefined ? existing.overrides : draft.overrides,
  };
}
