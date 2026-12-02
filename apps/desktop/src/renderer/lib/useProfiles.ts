import { useCallback, useEffect, useState } from 'react';
import type { FolderView, ResolvedProfile } from '@devpanel/shared';

/** Load profiles for a folder; reloads when the folder's profile-related fields change. */
export function useProfiles(folder: Pick<FolderView, 'id' | 'profileCount' | 'defaultProfileId'>, enabled = true) {
  const [profiles, setProfiles] = useState<ResolvedProfile[] | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    window.dl.profiles
      .list(folder.id)
      .then((p) => {
        if (!cancelled) setProfiles(p);
      })
      .catch(() => {
        if (!cancelled) setProfiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [folder.id, folder.profileCount, folder.defaultProfileId, enabled, tick]);

  return [profiles, reload] as const;
}
