import type { FolderView, ResolvedProfile, SessionView } from '@devpanel/shared';

export const isLive = (s: SessionView): boolean => s.state === 'starting' || s.state === 'running' || s.state === 'stopping';

export const isEnded = (s: SessionView): boolean => s.state === 'exited' || s.state === 'interrupted';

/** Live session for (folder, profile) — used to flip Run into Stop. */
export function findLiveSession(
  sessions: readonly SessionView[],
  folder: Pick<FolderView, 'id' | 'defaultProfileId'>,
  profileId: string | null,
): SessionView | undefined {
  const wanted = profileId ?? folder.defaultProfileId;
  return sessions.find(
    (s) => isLive(s) && s.folderId === folder.id && (wanted === null ? s.profileId !== null : s.profileId === wanted),
  );
}

export function pickDefaultProfile(profiles: readonly ResolvedProfile[], folder: Pick<FolderView, 'defaultProfileId'>): ResolvedProfile | undefined {
  return profiles.find((p) => p.id === folder.defaultProfileId) ?? profiles.find((p) => p.isDefault);
}

export function sortSessions(sessions: readonly SessionView[]): SessionView[] {
  return [...sessions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
