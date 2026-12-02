// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CliPlaceDialog } from './CliPlaceDialog';
import { openCli } from '../actions/runFlow';
import { useSettings } from '../stores/settings';
import { useUi } from '../stores/ui';

afterEach(() => {
  cleanup();
  useUi.getState().askCliPlace(null);
});

const cli = { id: 'claude', name: 'Claude Code' };

function setup(cliOpenIn: 'ask' | 'app' | 'external' = 'ask') {
  const dl = {
    sessions: { openCli: vi.fn(async () => ({ id: 's1' })) },
    clis: { openExternal: vi.fn(async () => undefined) },
  };
  (window as unknown as { dl: unknown }).dl = dl;
  const update = vi.fn(async () => undefined);
  useSettings.setState({ settings: { ui: { cliOpenIn } }, update } as never);
  return { dl, update };
}

describe('Open with … CLI', () => {
  it('asks where to run it; Dev Panel tab opens a session', async () => {
    const { dl, update } = setup();
    openCli('f1', cli);
    render(<CliPlaceDialog state={useUi.getState().cliPrompt!} />);
    expect(screen.getByText('Open Claude Code CLI')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Dev Panel tab/ }));
    await waitFor(() => expect(dl.sessions.openCli).toHaveBeenCalledWith('f1', 'claude'));
    expect(update).not.toHaveBeenCalled();
    expect(useUi.getState().cliPrompt).toBeNull();
  });

  it('Terminal app + remember: opens externally and saves the choice', async () => {
    const { dl, update } = setup();
    openCli('f1', cli);
    render(<CliPlaceDialog state={useUi.getState().cliPrompt!} />);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Terminal app/ }));
    await waitFor(() => expect(dl.clis.openExternal).toHaveBeenCalledWith('f1', 'claude'));
    expect(update).toHaveBeenCalledWith({ ui: { cliOpenIn: 'external' } });
  });

  it('a remembered choice opens directly, without asking', async () => {
    const { dl } = setup('external');
    openCli('f1', cli);
    expect(useUi.getState().cliPrompt).toBeNull();
    await waitFor(() => expect(dl.clis.openExternal).toHaveBeenCalledWith('f1', 'claude'));
  });
});
