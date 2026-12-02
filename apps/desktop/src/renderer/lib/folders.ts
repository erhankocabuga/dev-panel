import type { FolderView } from '@devpanel/shared';

export interface FolderFilter {
  query: string;
  favoritesOnly: boolean;
  runningOnly: boolean;
  showUnrecognized: boolean;
  showHidden: boolean;
}

export const emptyFilter: FolderFilter = {
  query: '',
  favoritesOnly: false,
  runningOnly: false,
  showUnrecognized: false,
  showHidden: false,
};

/** Case-insensitive substring match on the folder name (AC-2). */
export function matchesQuery(folder: FolderView, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === '' || folder.name.toLowerCase().includes(q);
}

export function filterFolders(folders: readonly FolderView[], f: FolderFilter): FolderView[] {
  return folders.filter((folder) => {
    if (folder.hidden && !f.showHidden) return false;
    if (!folder.recognized && !f.showUnrecognized) return false;
    if (!matchesQuery(folder, f.query)) return false;
    if (f.favoritesOnly && !folder.pinned) return false;
    if (f.runningOnly && folder.liveSessionIds.length === 0) return false;
    return true;
  });
}

/**
 * Pinned first, then the rest. Within each group: folders in `order` (by index) first, then the
 * remaining ones alphabetically (case-insensitive, numeric-aware).
 */
export function sortFolders(folders: readonly FolderView[], order: readonly string[] = []): FolderView[] {
  const rank = new Map<string, number>();
  order.forEach((id, i) => {
    if (!rank.has(id)) rank.set(id, i);
  });
  return [...folders].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  });
}

export function visibleFolders(folders: readonly FolderView[], f: FolderFilter, order: readonly string[] = []): FolderView[] {
  return sortFolders(filterFolders(folders, f), order);
}
