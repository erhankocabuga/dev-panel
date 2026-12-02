// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WelcomePage } from './WelcomePage';
import { useSettings } from '../stores/settings';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(picked: string | null) {
  const update = vi.fn(async () => undefined);
  useSettings.setState({ update } as never);
  (window as unknown as { dl: unknown }).dl = { settings: { pickDirectory: vi.fn(async () => picked) } };
  render(<WelcomePage />);
  return update;
}

describe('WelcomePage', () => {
  it('focuses Choose folder and saves the picked folder as the projects root', async () => {
    const update = setup('/Users/me/code');
    const choose = screen.getByRole('button', { name: 'Choose folder…' });
    expect(document.activeElement).toBe(choose);
    fireEvent.click(choose);
    await waitFor(() => expect(update).toHaveBeenCalledWith({ roots: ['/Users/me/code'], ui: { welcomed: true } }));
  });

  it('cancelling the folder picker stays on the welcome screen', async () => {
    const update = setup(null);
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder…' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(update).not.toHaveBeenCalled();
  });

  it('Start empty finishes with no projects folder', async () => {
    const update = setup(null);
    fireEvent.click(screen.getByRole('button', { name: 'Start empty' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ roots: [], ui: { welcomed: true } }));
  });
});
