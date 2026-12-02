// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { GitInfo } from '@devpanel/shared';
import { Menu } from '../components/Menu';
import { gitMenuItem } from './gitMenu';
import { useGit } from '../stores/git';
import { useUi } from '../stores/ui';

afterEach(() => {
  cleanup();
  useUi.getState().askConfirm(null);
  useGit.setState({ info: {}, busy: {}, dialog: null });
});

const repo = (over: Partial<Extract<GitInfo, { isRepo: true }>> = {}): GitInfo => ({
  isRepo: true,
  root: '/r',
  branch: 'feature/PROJ-1-very-long-branch-name',
  head: 'abc1234',
  branches: ['main', 'feature/PROJ-1-very-long-branch-name'],
  remoteBranches: ['origin/main'],
  remotes: ['origin'],
  upstream: 'origin/feature/PROJ-1-very-long-branch-name',
  ahead: 1,
  behind: 0,
  changes: [{ path: 'a.ts', kind: 'modified' }],
  webUrl: 'https://github.com/o/r',
  ...over,
});

function setup(info: GitInfo | undefined) {
  const dl = {
    git: { checkout: vi.fn(async () => 'Switched to main.'), info: vi.fn(async () => info), pull: vi.fn(async () => 'ok') },
    app: { clipboardWrite: vi.fn(async () => undefined) },
  };
  (window as unknown as { dl: unknown }).dl = dl;
  if (info) useGit.setState({ info: { f1: info } });
  render(<Menu label="More" items={[gitMenuItem('f1', info)]} trigger="…" />);
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  return dl;
}

const openSub = (name: string | RegExp) => act(() => fireEvent.click(screen.getByRole('menuitem', { name })));

describe('Git menu', () => {
  it('groups the actions; current branch shows the full name and copies it', async () => {
    const dl = setup(repo());
    openSub(/^Git/);
    const labels = screen.getAllByRole('menuitem').map((m) => m.textContent);
    expect(labels.slice(1)).toEqual([
      'Current branch›',
      'Checkout branch›',
      'Create new branch…',
      'Pull',
      'Push↑1',
      'Fetch',
      'Commit…1',
      'View changes1',
      'Commit history',
      'Open remote repository',
    ]);
    openSub(/^Current branch/);
    expect(document.querySelector('[role="none"]')?.textContent).toBe('feature/PROJ-1-very-long-branch-name');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy branch name' }));
    await waitFor(() => expect(dl.app.clipboardWrite).toHaveBeenCalledWith('feature/PROJ-1-very-long-branch-name'));
  });

  it('checkout marks the active branch and warns about uncommitted changes first', async () => {
    const dl = setup(repo());
    openSub(/^Git/);
    openSub(/^Checkout branch/);
    const radios = screen.getAllByRole('menuitemradio');
    expect(radios.map((r) => [r.textContent?.replace('✓', ''), r.getAttribute('aria-checked')])).toEqual([
      ['main', 'false'],
      ['feature/PROJ-1-very-long-branch-name', 'true'],
    ]);
    fireEvent.click(radios[0]!);
    expect(dl.git.checkout).not.toHaveBeenCalled();
    expect(useUi.getState().confirm?.title).toBe('You have uncommitted changes');
    await act(async () => void (await useUi.getState().confirm!.onConfirm()));
    await waitFor(() => expect(dl.git.checkout).toHaveBeenCalledWith('f1', 'main'));
  });

  it('a clean tree switches without asking', async () => {
    const dl = setup(repo({ changes: [] }));
    openSub(/^Git/);
    openSub(/^Checkout branch/);
    fireEvent.click(screen.getByRole('menuitemradio', { name: /main/ }));
    expect(useUi.getState().confirm).toBeNull();
    await waitFor(() => expect(dl.git.checkout).toHaveBeenCalledWith('f1', 'main'));
  });

  it('outside a repository Git is shown disabled', () => {
    setup({ isRepo: false, reason: 'not-repo' });
    expect((screen.getByRole('menuitem', { name: 'Git — not a repository' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('no upstream / no remote / no changes disable the matching actions', () => {
    setup(repo({ upstream: null, remotes: [], webUrl: null, changes: [], ahead: 0 }));
    openSub(/^Git/);
    const disabled = (name: string) => (screen.getByRole('menuitem', { name: new RegExp(`^${name}`) }) as HTMLButtonElement).disabled;
    expect(disabled('Pull')).toBe(true);
    expect(disabled('Push')).toBe(true);
    expect(disabled('Fetch')).toBe(true);
    expect(disabled('Commit…')).toBe(true);
    expect(disabled('Open remote repository')).toBe(true);
    expect(disabled('View changes')).toBe(false);
  });

  it('ArrowRight opens a submenu and ArrowLeft returns to its item', () => {
    setup(repo());
    const git = screen.getByRole('menuitem', { name: /^Git/ });
    git.focus();
    fireEvent.keyDown(git, { key: 'ArrowRight' });
    expect(git.getAttribute('aria-expanded')).toBe('true');
    const first = screen.getByRole('menuitem', { name: /^Current branch/ });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    expect(git.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(git);
  });
});
