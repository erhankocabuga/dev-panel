import type { FolderView } from '@devpanel/shared';

export function folder(p: Partial<FolderView> & { name: string }): FolderView {
  return {
    id: p.id ?? p.name,
    path: `/p/${p.name}`,
    pinned: false,
    hidden: false,
    recognized: true,
    primary: { runtime: 'node', frameworks: [] },
    detections: [],
    hasSolution: false,
    solutions: [],
    profileCount: 1,
    defaultProfileId: null,
    liveSessionIds: [],
    warnings: [],
    ...p,
  };
}
