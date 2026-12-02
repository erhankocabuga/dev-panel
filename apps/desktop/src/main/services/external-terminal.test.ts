import { describe, expect, it, vi } from 'vitest';
import { macLauncherScript, openInExternalTerminal, shQuote, windowsLaunch } from './external-terminal';

describe('external terminal', () => {
  it('quotes paths with spaces and quotes for the shell', () => {
    expect(shQuote("/Users/me/My Projects/it's")).toBe("'/Users/me/My Projects/it'\\''s'");
  });

  it('macOS script: deletes itself, cds into the project, runs the CLI, then keeps a shell open', () => {
    expect(macLauncherScript('/Users/me/My App', '/opt/homebrew/bin/copilot').split('\n')).toEqual([
      '#!/bin/sh',
      'rm -f "$0"',
      "cd '/Users/me/My App' || exit 1",
      'clear',
      "'/opt/homebrew/bin/copilot'",
      'exec "${SHELL:-/bin/zsh}" -l',
      '',
    ]);
  });

  it('macOS opens the script with the default terminal app', async () => {
    const spawned: unknown[] = [];
    const written: string[] = [];
    await openInExternalTerminal(
      { platform: 'darwin', tempDir: '/tmp/dl-test', which: () => null, spawnDetached: (f, a) => spawned.push([f, a]), writeScript: async (p) => void written.push(p) },
      '/p',
      '/bin/claude',
    );
    expect(written[0]).toMatch(/^\/tmp\/dl-test\/open-cli-[0-9a-f]{12}\.command$/);
    expect(spawned).toEqual([['open', [written[0]]]]);
  });

  it('Windows: Windows Terminal when installed, otherwise a new cmd window', () => {
    expect(windowsLaunch('C:\\p', 'C:\\npm\\claude.cmd', 'C:\\wt.exe')).toEqual({ file: 'C:\\wt.exe', args: ['-d', 'C:\\p', 'cmd', '/k', 'C:\\npm\\claude.cmd'], verbatim: false });
    expect(windowsLaunch('C:\\my p', 'C:\\npm\\claude.cmd', null)).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/c', 'start "" /D "C:\\my p" cmd /k "C:\\npm\\claude.cmd"'],
      verbatim: true,
    });
  });

  it('Windows spawns without writing a script', async () => {
    const spawn = vi.fn();
    await openInExternalTerminal({ platform: 'win32', tempDir: 'x', which: () => null, spawnDetached: spawn }, 'C:\\p', 'C:\\c.cmd');
    expect(spawn).toHaveBeenCalledWith('cmd.exe', ['/d', '/c', 'start "" /D "C:\\p" cmd /k "C:\\c.cmd"'], true);
  });
});
