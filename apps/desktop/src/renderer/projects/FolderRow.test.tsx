// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FolderRow } from './FolderRow';
import { folder } from '../lib/fixtures';
import { useEditors } from '../stores/editors';
import { useUi } from '../stores/ui';
import { useGit } from '../stores/git';
import type { EditorView } from '@devpanel/shared';

const editor = (over: Partial<EditorView> & { id: string; name: string }): EditorView => ({
  family: 'vscode',
  path: `/x/${over.id}`,
  source: 'known',
  showInList: true,
  isDefault: false,
  supportsWorkspace: false,
  opensSolutions: false,
  custom: false,
  ...over,
});

afterEach(cleanup);

const setHidden = vi.fn(() => Promise.resolve());
const open = vi.fn((..._args: unknown[]) => Promise.resolve());

beforeEach(() => {
  setHidden.mockClear();
  open.mockClear();
  useEditors.setState({ state: null });
  (window as unknown as { dl: unknown }).dl = { folders: { setHidden }, editors: { open } };
});

describe('FolderRow', () => {
  it('a hidden folder shows only an Unhide action instead of Run, editors and the menu', () => {
    render(<FolderRow folder={folder({ name: 'old-lmp', hidden: true })} selected={false} tabIndex={0} onFocusRow={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Run old-lmp' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for old-lmp' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open old-lmp in VS Code' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Unhide old-lmp' }));
    expect(setHidden).toHaveBeenCalledWith(expect.any(String), false);
  });

  it('a visible folder shows Run and the menu, and no Unhide', () => {
    render(<FolderRow folder={folder({ name: 'app' })} selected={false} tabIndex={0} onFocusRow={() => {}} />);
    expect(screen.getByRole('button', { name: 'Run app' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More actions for app' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unhide app' })).toBeNull();
  });

  it('shows icons only for editors with showInList, default first', () => {
    useEditors.setState({
      state: {
        defaultEditorId: 'cursor',
        missingCustom: [],
        editors: [
          editor({ id: 'vscode', name: 'VS Code' }),
          editor({ id: 'cursor', name: 'Cursor', isDefault: true }),
          editor({ id: 'webstorm', name: 'WebStorm', family: 'jetbrains', showInList: false }),
        ],
      },
    });
    render(<FolderRow folder={folder({ name: 'app' })} selected={false} tabIndex={0} onFocusRow={() => {}} />);
    const labels = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label')).filter((l) => l?.startsWith('Open app'));
    expect(labels).toEqual(['Open app in Cursor', 'Open app in VS Code']);
    fireEvent.click(screen.getByRole('button', { name: 'Open app in VS Code' }));
    expect(open).toHaveBeenCalledWith('vscode', [expect.any(String)]);
  });

  it('solution editors only get an icon for folders with a solution', () => {
    useEditors.setState({
      state: {
        defaultEditorId: 'vscode',
        missingCustom: [],
        editors: [editor({ id: 'vscode', name: 'VS Code', isDefault: true }), editor({ id: 'rider', name: 'Rider', family: 'jetbrains', opensSolutions: true })],
      },
    });
    const { unmount } = render(<FolderRow folder={folder({ name: 'plain' })} selected={false} tabIndex={0} onFocusRow={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Open plain in Rider' })).toBeNull();
    unmount();
    render(<FolderRow folder={folder({ name: 'sln', hasSolution: true, solutions: ['a.sln'] })} selected={false} tabIndex={0} onFocusRow={() => {}} />);
    expect(screen.getByRole('button', { name: 'Open sln in Rider' })).toBeTruthy();
  });

  it('the context menu has Open with <Name> for every listed editor, default first, even without showInList', () => {
    useEditors.setState({
      state: {
        defaultEditorId: 'cursor',
        missingCustom: [],
        editors: [
          editor({ id: 'vscode', name: 'VS Code' }),
          editor({ id: 'cursor', name: 'Cursor', isDefault: true }),
          editor({ id: 'rider', name: 'Rider', family: 'jetbrains', opensSolutions: true, showInList: false }),
        ],
      },
    });
    render(<FolderRow folder={folder({ name: 'app' })} selected={false} tabIndex={0} onFocusRow={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'More actions for app' }));
    const items = screen.getAllByRole('menuitem').map((m) => m.textContent);
    expect(items.slice(0, 3)).toEqual(['Open with Cursor', 'Open with VS Code', 'Open with Rider']);
    expect(screen.getAllByRole('separator').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open with Rider' }));
    expect(open).toHaveBeenCalledWith('rider', [expect.any(String)]);
  });

  it('the last row clicked or acted on keeps the hover background', () => {
    useUi.setState({ lastFolderId: null });
    render(
      <>
        <FolderRow folder={folder({ id: 'a', name: 'a' })} selected={false} tabIndex={0} onFocusRow={() => {}} />
        <FolderRow folder={folder({ id: 'b', name: 'b' })} selected={false} tabIndex={-1} onFocusRow={() => {}} />
      </>,
    );
    const row = (n: string) => screen.getByRole('listitem', { name: n });
    // A button inside the row (e.g. Run) counts, not only the row itself.
    fireEvent.pointerDown(within(row('a')).getAllByRole('button')[0]!);
    expect(row('a').getAttribute('data-last')).toBe('true');
    expect(row('a').className).toContain('bg-hover');
    fireEvent.pointerDown(row('b'));
    expect(row('a').hasAttribute('data-last')).toBe(false);
    expect(row('b').getAttribute('data-last')).toBe('true');
  });

  it('shows the current branch as a badge that copies it', async () => {
    const clipboardWrite = vi.fn(async () => undefined);
    (window as unknown as { dl: unknown }).dl = { ...(window as unknown as { dl: object }).dl, app: { clipboardWrite } };
    useGit.setState({ branches: { b1: 'feature/PROJ-7-login', b2: null } });
    render(
      <>
        <FolderRow folder={folder({ id: 'b1', name: 'repo' })} selected={false} tabIndex={0} onFocusRow={() => {}} />
        <FolderRow folder={folder({ id: 'b2', name: 'plain' })} selected={false} tabIndex={-1} onFocusRow={() => {}} />
      </>,
    );
    const badges = within(screen.getByRole('listitem', { name: 'repo' })).getAllByRole('button', { name: 'Copy branch name: feature/PROJ-7-login' });
    expect(badges.length).toBeGreaterThan(0);
    expect(within(screen.getByRole('listitem', { name: 'plain' })).queryByRole('button', { name: /Copy branch name/ })).toBeNull();
    fireEvent.click(badges[0]!);
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith('feature/PROJ-7-login'));
    // The copy icon turns into a check mark once copied.
    await waitFor(() => expect(badges[0]!.innerHTML).toContain('M5 12.5'));
    useGit.setState({ branches: {} });
  });

  it('Alt+ArrowUp/Down asks to move the row; plain arrows do not', () => {
    const onMove = vi.fn();
    render(<FolderRow folder={folder({ name: 'app' })} selected={false} tabIndex={0} onFocusRow={() => {}} onMove={onMove} />);
    const row = screen.getByRole('listitem', { name: 'app' });
    fireEvent.keyDown(row, { key: 'ArrowDown', altKey: true });
    fireEvent.keyDown(row, { key: 'ArrowUp', altKey: true });
    fireEvent.keyDown(row, { key: 'ArrowDown' });
    expect(onMove.mock.calls).toEqual([
      ['app', 1],
      ['app', -1],
    ]);
  });
});
