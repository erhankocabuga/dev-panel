// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SessionView } from '@devpanel/shared';

vi.mock('../terminal/TerminalView', () => ({ TerminalView: () => null }));

import { TerminalsPage } from './TerminalsPage';
import { useSessions } from '../stores/sessions';
import { useUi } from '../stores/ui';

afterEach(() => {
  cleanup();
  useSessions.setState({ sessions: [] });
  useUi.getState().setPage('projects');
});

const session = (id: string): SessionView => ({
  id,
  title: id,
  folderId: null,
  profileId: null,
  state: 'exited',
  activity: 'idle',
  exitCode: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  endedAt: null,
  error: null,
  connection: 'connected',
});

describe('TerminalsPage', () => {
  it('returns to Projects when the last terminal is closed', () => {
    useSessions.setState({ sessions: [session('a'), session('b')] });
    useUi.getState().setPage('terminals');
    render(<TerminalsPage visible />);

    act(() => useSessions.setState({ sessions: [session('b')] }));
    expect(useUi.getState().page).toBe('terminals');

    act(() => useSessions.setState({ sessions: [] }));
    expect(useUi.getState().page).toBe('projects');
  });

  it('stays on an already-empty Terminals page', () => {
    useUi.getState().setPage('terminals');
    render(<TerminalsPage visible />);
    expect(useUi.getState().page).toBe('terminals');
  });

  it('tab context menu closes the other tabs and the tabs to the right', async () => {
    const remove = vi.fn(() => Promise.resolve());
    (window as unknown as { dl: unknown }).dl = { sessions: { remove, stop: vi.fn() } };
    useSessions.setState({ sessions: [session('a'), session('b'), session('c')] });
    render(<TerminalsPage visible />);

    fireEvent.contextMenu(screen.getByRole('tab', { name: /b/ }));
    expect(screen.getByRole('menuitem', { name: 'Close tabs to the right' })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'Close other tabs' })));
    expect(remove.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['a', 'c']);
    expect(screen.queryByRole('menu')).toBeNull();

    remove.mockClear();
    fireEvent.contextMenu(screen.getByRole('tab', { name: /a/ }));
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'Close tabs to the right' })));
    expect(remove.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['b', 'c']);
  });

  it('middle click closes a tab; a live one asks first', async () => {
    const remove = vi.fn(() => Promise.resolve());
    (window as unknown as { dl: unknown }).dl = { sessions: { remove, stop: vi.fn() } };
    useSessions.setState({ sessions: [session('a'), { ...session('b'), state: 'running' }] });
    render(<TerminalsPage visible />);

    await act(async () => fireEvent(screen.getByRole('tab', { name: /a/ }), new MouseEvent('auxclick', { bubbles: true, button: 1 })));
    expect(remove.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['a']);

    // Right button is not a close.
    remove.mockClear();
    await act(async () => fireEvent(screen.getByRole('tab', { name: /b/ }), new MouseEvent('auxclick', { bubbles: true, button: 2 })));
    expect(useUi.getState().confirm).toBeNull();

    await act(async () => fireEvent(screen.getByRole('tab', { name: /b/ }), new MouseEvent('auxclick', { bubbles: true, button: 1 })));
    expect(remove).not.toHaveBeenCalled();
    expect(useUi.getState().confirm?.danger).toBe(true);
    act(() => useUi.getState().askConfirm(null));
  });
});
