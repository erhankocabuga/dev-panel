import type { ApproveRequest, RunRequest, RunResult, SessionView } from '@devpanel/shared';
import { humanError } from '../lib/errors';
import { mapRunResult } from '../lib/runResult';
import { useSessions } from '../stores/sessions';
import { useUi } from '../stores/ui';
import { useSettings } from '../stores/settings';
import { isLive } from '../lib/sessions';

export function reportError(err: unknown): void {
  useUi.getState().toast('error', humanError(err));
}

/** Switch to the Terminals page and activate a session's tab. */
export function showSession(session: SessionView): void {
  useSessions.getState().upsert(session);
  const ui = useUi.getState();
  ui.setActiveTerminal(session.id);
  ui.setPage('terminals');
}

/** Row click: jump to the folder's terminal (a live one first). Returns false when it has none. */
export function showFolderSession(folderId: string): boolean {
  const own = useSessions.getState().sessions.filter((s) => s.folderId === folderId);
  const session = own.find(isLive) ?? own.at(-1);
  if (!session) return false;
  showSession(session);
  return true;
}

const dialogOpen = (s: ReturnType<typeof useUi.getState>) => !!(s.approval || s.choice || s.profileEditor);

/** Resolves once no run dialog (approval, profile choice, profile editor) is open, including one a dialog opens next. */
async function dialogsClosed(): Promise<void> {
  for (;;) {
    if (dialogOpen(useUi.getState())) {
      await new Promise<void>((resolve) => {
        const off = useUi.subscribe((s) => {
          if (!dialogOpen(s)) {
            off();
            resolve();
          }
        });
      });
    }
    // Choosing a profile can lead straight to an approval: give it a moment to appear.
    await new Promise((r) => setTimeout(r, 400));
    if (!dialogOpen(useUi.getState())) return;
  }
}

/**
 * Tray "Run All": runs each folder's default profile in turn. Folders that need an approval or a profile
 * choice ask one at a time. Ends on the Terminals page with the first started session active.
 */
export async function runAll(folderIds: readonly string[]): Promise<void> {
  for (const folderId of folderIds) {
    try {
      const result = await window.dl.sessions.run({ folderId });
      const action = mapRunResult(result);
      if (action.type === 'showSession') useSessions.getState().upsert(action.session);
      else {
        applyRunResult(folderId, result);
        await dialogsClosed();
      }
    } catch (err) {
      reportError(err);
    }
  }
  const sessions = useSessions.getState().sessions;
  const first = folderIds.map((id) => sessions.find((s) => s.folderId === id && isLive(s))).find((s) => s !== undefined);
  if (first) showSession(first);
}

/** Apply a RunResult to the UI (Flow 2). */
export function applyRunResult(folderId: string, result: RunResult): void {
  const ui = useUi.getState();
  const action = mapRunResult(result);
  switch (action.type) {
    case 'showSession':
      ui.openApproval(null);
      ui.openChoice(null);
      showSession(action.session);
      break;
    case 'chooseProfile':
      ui.openChoice({ folderId, candidates: action.candidates });
      break;
    case 'createProfile':
      ui.openProfileEditor({ folderId, editing: null, customising: null, thenRun: true });
      break;
    case 'approve':
      ui.openApproval({ token: action.token, preview: action.preview });
      break;
  }
}

export async function runFolder(req: RunRequest): Promise<void> {
  try {
    applyRunResult(req.folderId, await window.dl.sessions.run(req));
  } catch (err) {
    reportError(err);
  }
}

export async function approveRun(folderId: string, req: ApproveRequest): Promise<void> {
  try {
    useUi.getState().openApproval(null);
    applyRunResult(folderId, await window.dl.sessions.approve(req));
  } catch (err) {
    reportError(err);
  }
}

export async function rerunSession(session: SessionView): Promise<void> {
  try {
    const result = await window.dl.sessions.rerun(session.id);
    applyRunResult(session.folderId ?? '', result);
  } catch (err) {
    reportError(err);
  }
}

export async function stopSession(id: string): Promise<void> {
  try {
    await window.dl.sessions.stop(id);
  } catch (err) {
    reportError(err);
  }
}

export async function openShell(folderId: string): Promise<void> {
  try {
    showSession(await window.dl.sessions.openShell(folderId));
  } catch (err) {
    reportError(err);
  }
}

/** "Open with … CLI": asks where it should run unless the user chose once and for all (Settings › Terminal). */
export function openCli(folderId: string, cli: { id: string; name: string }): void {
  const where = useSettings.getState().settings?.ui.cliOpenIn ?? 'ask';
  if (where === 'ask') useUi.getState().askCliPlace({ folderId, cli });
  else void launchCli(folderId, cli, where);
}

export async function launchCli(folderId: string, cli: { id: string; name: string }, where: 'app' | 'external'): Promise<void> {
  try {
    if (where === 'app') showSession(await window.dl.sessions.openCli(folderId, cli.id));
    else {
      await window.dl.clis.openExternal(folderId, cli.id);
      useUi.getState().toast('info', `${cli.name} CLI opened in your terminal app`);
    }
  } catch (err) {
    reportError(err);
  }
}

/** Close a tab: live sessions are stopped first (after confirmation by the caller). */
export async function closeSession(session: SessionView): Promise<void> {
  try {
    if (session.state === 'starting' || session.state === 'running' || session.state === 'stopping') {
      await window.dl.sessions.stop(session.id);
    }
    await window.dl.sessions.remove(session.id);
  } catch (err) {
    reportError(err);
  }
}
