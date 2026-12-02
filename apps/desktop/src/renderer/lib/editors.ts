import type { EditorView, EditorsState } from '@devpanel/shared';

/** Default editor first, then registry order (the service already returns registry order). */
function defaultFirst(editors: EditorView[]): EditorView[] {
  return [...editors.filter((e) => e.isDefault), ...editors.filter((e) => !e.isDefault)];
}

/** Every detected editor, default first: used by the row context menu. */
export function allEditors(state: EditorsState | null): EditorView[] {
  return state ? defaultFirst(state.editors) : [];
}

/** Editors shown as buttons in the project list: opted in via "Show in projects", default first. */
export function listedEditors(state: EditorsState | null): EditorView[] {
  return defaultFirst((state?.editors ?? []).filter((e) => e.showInList));
}

/** True once the editor list is known and the editor is not listed (not found). */
export function editorUnavailable(state: EditorsState | null, id: string): boolean {
  if (!state) return false;
  return !state.editors.some((x) => x.id === id);
}
