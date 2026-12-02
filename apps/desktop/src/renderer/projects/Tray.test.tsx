// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { EditorView, RunResult, SessionView } from '@devpanel/shared';
import { Tray } from './Tray';
import { FolderRow } from './FolderRow';
import { folder } from '../lib/fixtures';
import { useEditors } from '../stores/editors';
import { useFolders } from '../stores/folders';
import { useSessions } from '../stores/sessions';
import { useUi } from '../stores/ui';

const session = (id: string, folderId: string, state: SessionView['state'] = 'running'): SessionView => ({
  id,
  title: id,
  folderId,
  profileId: 'dev',
  state,
  activity: 'busy',
  exitCode: null,
  createdAt: '2026-01-01T00:00:00Z',
  endedAt: null,
  error: null,
  connection: 'connected',
});

const vscode: EditorView = {
  id: 'vscode',
  name: 'VS Code',
  family: 'vscode',
  path: '/x/code',
  source: 'known',
  showInList: true,
  isDefault: true,
  supportsWorkspace: true,
  opensSolutions: false,
  custom: false,
};

let run: ReturnType<typeof vi.fn>;

beforeEach(() => {
  run = vi.fn();
  (window as unknown as { dl: unknown }).dl = { sessions: { run }, editors: { open: vi.fn(async () => undefined) }, app: { platform: 'darwin' } };
  useFolders.setState({ folders: [folder({ id: 'a', name: 'api' }), folder({ id: 'w', name: 'web' })] });
  useSessions.setState({ sessions: [] });
  useUi.setState({ tray: ['a', 'w'], selectedIds: [], page: 'projects', activeTerminalId: null, approval: null, choice: null, profileEditor: null, selectedFolderId: null });
});
afterEach(cleanup);

describe('Tray', () => {
  it('without VS Code: no VS Code logo or Open button, but Run All is there', () => {
    useEditors.setState({ state: { editors: [], defaultEditorId: null, missingCustom: [] } });
    render(<Tray />);
    expect(screen.queryByRole('button', { name: 'Open all tray projects in VS Code' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Run every tray project with its default profile' })).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });

  it('with VS Code: Run All sits left of Open', () => {
    useEditors.setState({ state: { editors: [vscode], defaultEditorId: 'vscode', missingCustom: [] } });
    render(<Tray />);
    const buttons = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(buttons.indexOf('Run every tray project with its default profile')).toBeLessThan(buttons.indexOf('Open all tray projects in VS Code'));
  });

  it('Run All starts every project, asks for an approval in turn, then shows the first terminal', async () => {
    useEditors.setState({ state: { editors: [], defaultEditorId: null, missingCustom: [] } });
    run.mockImplementation(async ({ folderId }: { folderId: string }): Promise<RunResult> =>
      folderId === 'a'
        ? ({ kind: 'needsApproval', approvalToken: 't', preview: {} } as unknown as RunResult)
        : { kind: 'started', session: session('s-w', 'w') },
    );
    render(<Tray />);
    fireEvent.click(screen.getByRole('button', { name: 'Run every tray project with its default profile' }));
    // The first project waits for its approval; the second has not been asked yet.
    await waitFor(() => expect(useUi.getState().approval?.token).toBe('t'));
    expect(run).toHaveBeenCalledTimes(1);
    // Approving starts it (what approveRun does) and closes the dialog.
    act(() => {
      useSessions.getState().upsert(session('s-a', 'a'));
      useUi.getState().openApproval(null);
    });
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2), { timeout: 2000 });
    await waitFor(() => expect(useUi.getState().page).toBe('terminals'));
    expect(useUi.getState().activeTerminalId).toBe('s-a');
  });
});

describe('Project row click', () => {
  beforeEach(() => useEditors.setState({ state: null }));

  it('jumps to the project terminal when it has one', () => {
    useSessions.setState({ sessions: [session('old', 'w', 'exited'), session('live', 'w')] });
    render(<FolderRow folder={folder({ id: 'w', name: 'web' })} selected={false} tabIndex={0} onFocusRow={() => {}} />);
    fireEvent.click(screen.getByRole('listitem', { name: 'web' }));
    expect(useUi.getState().page).toBe('terminals');
    expect(useUi.getState().activeTerminalId).toBe('live');
  });

  it('does nothing without a terminal (no details panel)', () => {
    render(<FolderRow folder={folder({ id: 'w', name: 'web' })} selected={false} tabIndex={0} onFocusRow={() => {}} />);
    fireEvent.click(screen.getByRole('listitem', { name: 'web' }));
    expect(useUi.getState().page).toBe('projects');
    expect(useUi.getState().selectedFolderId).toBeNull();
  });
});
