export type DropPosition = 'before' | 'after';

/**
 * New full project order after moving `draggedIds` next to `targetId`.
 * The displayed order is kept (so the list does not jump), followed by stored ids that were not displayed.
 * Returns null when nothing changes (target is itself dragged, or unknown, or nothing to move).
 */
export function moveInOrder(
  displayedIds: readonly string[],
  storedOrder: readonly string[],
  draggedIds: readonly string[],
  targetId: string,
  position: DropPosition,
): string[] | null {
  const dragSet = new Set(draggedIds);
  if (dragSet.has(targetId) || !displayedIds.includes(targetId)) return null;
  const moved = displayedIds.filter((id) => dragSet.has(id));
  if (moved.length === 0) return null;
  const rest = displayedIds.filter((id) => !dragSet.has(id));
  const at = rest.indexOf(targetId) + (position === 'after' ? 1 : 0);
  const next = [...rest.slice(0, at), ...moved, ...rest.slice(at)];
  const shown = new Set(displayedIds);
  const result = [...next, ...storedOrder.filter((id) => !shown.has(id))];
  const unchanged = result.length === storedOrder.length && result.every((id, i) => id === storedOrder[i]);
  return unchanged ? null : result;
}

/** Move one row a single step up/down; `sameGroup(neighbourId)` stops moves across the favourites boundary. */
export function moveStep(
  displayedIds: readonly string[],
  storedOrder: readonly string[],
  id: string,
  dir: -1 | 1,
  sameGroup: (neighbourId: string) => boolean,
): string[] | null {
  const idx = displayedIds.indexOf(id);
  const neighbour = displayedIds[idx + dir];
  if (idx < 0 || neighbour === undefined || !sameGroup(neighbour)) return null;
  return moveInOrder(displayedIds, storedOrder, [id], neighbour, dir === 1 ? 'after' : 'before');
}

/** Dragged ids of the drag in progress (dataTransfer contents are unreadable during dragover). */
let dragging: string[] = [];
export const dragState = {
  set: (ids: string[]) => void (dragging = ids),
  get: () => dragging,
  clear: () => void (dragging = []),
};
