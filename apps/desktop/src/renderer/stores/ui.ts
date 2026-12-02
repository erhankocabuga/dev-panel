import { create } from 'zustand';
import type { LaunchPreview, ResolvedProfile } from '@devpanel/shared';

export type Page = 'projects' | 'terminals' | 'settings';

export interface Toast {
  id: number;
  /** 'loading' stays until updated (see `updateToast`). */
  kind: 'info' | 'error' | 'loading';
  text: string;
}

export interface ApprovalState {
  token: string;
  preview: LaunchPreview;
}

export interface ChoiceState {
  folderId: string;
  candidates: ResolvedProfile[];
}

export interface ProfileEditorState {
  folderId: string;
  /** Existing user profile being edited. */
  editing: ResolvedProfile | null;
  /** File/auto profile being customised. */
  customising: ResolvedProfile | null;
  /** Run the profile right after saving (needsProfile flow). */
  thenRun: boolean;
}

export interface ConfirmState {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

/** "Open with … CLI" while the user picks where it runs. */
export interface CliPromptState {
  folderId: string;
  cli: { id: string; name: string };
}

interface UiState {
  page: Page;
  selectedFolderId: string | null;
  /** Multi-selected rows (Cmd/Ctrl-click). */
  selectedIds: string[];
  /** Row the user last clicked or acted on; keeps the hover background so it is easy to find again. */
  lastFolderId: string | null;
  /** "Open together in VS Code" tray; not persisted. */
  tray: string[];
  activeTerminalId: string | null;
  approval: ApprovalState | null;
  choice: ChoiceState | null;
  profileEditor: ProfileEditorState | null;
  confirm: ConfirmState | null;
  cliPrompt: CliPromptState | null;
  toasts: Toast[];
  /** Bumped to request focus on the search box. */
  searchFocusTick: number;

  setPage(page: Page): void;
  selectFolder(id: string | null): void;
  setSelectedIds(ids: string[]): void;
  setLastFolder(id: string | null): void;
  addToTray(ids: string[]): void;
  removeFromTray(id: string): void;
  clearTray(): void;
  setActiveTerminal(id: string | null): void;
  openApproval(a: ApprovalState | null): void;
  openChoice(c: ChoiceState | null): void;
  openProfileEditor(p: ProfileEditorState | null): void;
  askConfirm(c: ConfirmState | null): void;
  askCliPlace(c: CliPromptState | null): void;
  /** Returns the toast id (for `updateToast`). */
  toast(kind: Toast['kind'], text: string): number;
  /** Turns a toast (usually a 'loading' one) into its result and restarts its timer. */
  updateToast(id: number, kind: Toast['kind'], text: string): void;
  dismissToast(id: number): void;
  requestSearchFocus(): void;
}

let toastSeq = 0;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
function scheduleDismiss(id: number, kind: Toast['kind'], dismiss: (id: number) => void) {
  clearTimeout(toastTimers.get(id));
  toastTimers.delete(id);
  if (kind === 'loading') return;
  toastTimers.set(
    id,
    setTimeout(() => {
      toastTimers.delete(id);
      dismiss(id);
    }, kind === 'error' ? 8000 : 4000),
  );
}

export const useUi = create<UiState>((set, get) => ({
  page: 'projects',
  selectedFolderId: null,
  selectedIds: [],
  lastFolderId: null,
  tray: [],
  activeTerminalId: null,
  approval: null,
  choice: null,
  profileEditor: null,
  confirm: null,
  cliPrompt: null,
  toasts: [],
  searchFocusTick: 0,

  setPage: (page) => set({ page }),
  selectFolder: (id) => set({ selectedFolderId: id }),
  setSelectedIds: (ids) => set({ selectedIds: ids }),
  setLastFolder: (id) => set((s) => (s.lastFolderId === id ? s : { lastFolderId: id })),
  addToTray: (ids) => set((s) => ({ tray: [...s.tray, ...ids.filter((id) => !s.tray.includes(id))] })),
  removeFromTray: (id) => set((s) => ({ tray: s.tray.filter((t) => t !== id) })),
  clearTray: () => set({ tray: [] }),
  setActiveTerminal: (id) => set({ activeTerminalId: id }),
  openApproval: (approval) => set({ approval }),
  openChoice: (choice) => set({ choice }),
  openProfileEditor: (profileEditor) => set({ profileEditor }),
  askConfirm: (confirm) => set({ confirm }),
  askCliPlace: (cliPrompt) => set({ cliPrompt }),
  toast: (kind, text) => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
    scheduleDismiss(id, kind, get().dismissToast);
    return id;
  },
  updateToast: (id, kind, text) => {
    const exists = get().toasts.some((t) => t.id === id);
    set((s) => ({ toasts: exists ? s.toasts.map((t) => (t.id === id ? { id, kind, text } : t)) : [...s.toasts, { id, kind, text }] }));
    scheduleDismiss(id, kind, get().dismissToast);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  requestSearchFocus: () => set((s) => ({ searchFocusTick: s.searchFocusTick + 1 })),
}));
