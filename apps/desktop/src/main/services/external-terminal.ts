import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';

export interface ExternalTerminalDeps {
  platform: NodeJS.Platform;
  /** Folder for the macOS launcher script (user-only temp dir). */
  tempDir: string;
  which(name: string): string | null;
  /** Injected in tests. */
  spawnDetached?(file: string, args: string[], verbatim: boolean): void;
  writeScript?(path: string, body: string): Promise<void>;
}

/** POSIX single-quoting: safe for any path. */
export const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * macOS: a self-deleting .command script opened with `open`, so the user's default terminal app
 * (Terminal, iTerm, …) runs it without asking for Automation access. When the CLI exits, a login
 * shell keeps the window usable.
 */
export function macLauncherScript(cwd: string, program: string): string {
  return ['#!/bin/sh', 'rm -f "$0"', `cd ${shQuote(cwd)} || exit 1`, 'clear', shQuote(program), 'exec "${SHELL:-/bin/zsh}" -l', ''].join('\n');
}

/** Windows: Windows Terminal when installed, else a new console window; cmd /k keeps it open. */
export function windowsLaunch(cwd: string, program: string, wt: string | null): { file: string; args: string[]; verbatim: boolean } {
  if (wt) return { file: wt, args: ['-d', cwd, 'cmd', '/k', program], verbatim: false };
  // `start ""` (empty window title) must reach cmd exactly as typed, so the line is passed verbatim.
  return { file: 'cmd.exe', args: ['/d', '/c', `start "" /D "${cwd}" cmd /k "${program}"`], verbatim: true };
}

function defaultSpawn(file: string, args: string[], verbatim: boolean): void {
  const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: verbatim });
  child.on('error', () => {});
  child.unref();
}

/** Opens `program` in `cwd` in a terminal window outside Dev Panel. */
export async function openInExternalTerminal(deps: ExternalTerminalDeps, cwd: string, program: string): Promise<void> {
  const run = deps.spawnDetached ?? defaultSpawn;
  if (deps.platform === 'darwin') {
    await mkdir(deps.tempDir, { recursive: true, mode: 0o700 });
    const file = posix.join(deps.tempDir, `open-cli-${randomBytes(6).toString('hex')}.command`);
    const write = deps.writeScript ?? ((p, b) => writeFile(p, b, { mode: 0o700 }));
    await write(file, macLauncherScript(cwd, program));
    run('open', [file], false);
    return;
  }
  const { file, args, verbatim } = windowsLaunch(cwd, program, deps.which('wt.exe'));
  run(file, args, verbatim);
}
