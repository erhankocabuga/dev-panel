import { en } from '../i18n/en';
import { humanError } from '../lib/errors';
import { useGit } from '../stores/git';
import { useUi } from '../stores/ui';

const t = en.git;

/**
 * Runs one git action with a loading toast that turns into its result, then reads the folder's git
 * state again so branch and change counts are current. Returns false when it failed.
 */
export async function runGit(folderId: string, pending: string, action: () => Promise<string | void>): Promise<boolean> {
  const ui = useUi.getState();
  const git = useGit.getState();
  const id = ui.toast('loading', pending);
  git.setBusy(folderId, pending);
  try {
    const msg = await action();
    useUi.getState().updateToast(id, 'info', msg || t.done);
    return true;
  } catch (err) {
    useUi.getState().updateToast(id, 'error', humanError(err));
    return false;
  } finally {
    useGit.getState().setBusy(folderId, null);
    void useGit.getState().load(folderId);
  }
}

/** Switches branch; with uncommitted changes the user is told what happens to them first. */
export function checkoutBranch(folderId: string, branch: string): void {
  const info = useGit.getState().info[folderId];
  const go = () => void runGit(folderId, t.pending.checkout(branch), () => window.dl.git.checkout(folderId, branch));
  const changes = info?.isRepo ? info.changes.length : 0;
  if (changes === 0) return go();
  useUi.getState().askConfirm({
    title: t.checkoutDirtyTitle,
    body: t.checkoutDirtyBody(changes, branch),
    confirmLabel: t.checkoutDirtyAction(branch),
    onConfirm: go,
  });
}

export function pull(folderId: string) {
  void runGit(folderId, t.pending.pull, () => window.dl.git.pull(folderId));
}
export function push(folderId: string) {
  void runGit(folderId, t.pending.push, () => window.dl.git.push(folderId));
}
export function fetchAll(folderId: string) {
  void runGit(folderId, t.pending.fetch, () => window.dl.git.fetch(folderId));
}

export async function copyText(text: string, done: string): Promise<boolean> {
  try {
    await window.dl.app.clipboardWrite(text);
    useUi.getState().toast('info', done);
    return true;
  } catch (err) {
    useUi.getState().toast('error', humanError(err));
    return false;
  }
}

export function openRemote(folderId: string) {
  void window.dl.git.openRemote(folderId).catch((err: unknown) => useUi.getState().toast('error', humanError(err)));
}
