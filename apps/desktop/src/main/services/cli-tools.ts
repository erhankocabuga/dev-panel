import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import type { CliToolView } from '@devpanel/shared';

/** An AI coding CLI that can be started in a project's folder. Adding one = one entry here. */
export interface CliToolDef {
  id: string;
  name: string;
  /** Command names looked up on PATH (Windows adds PATHEXT: claude.cmd, …). */
  commands: string[];
  /** Install locations that are often not on PATH, per platform. */
  known?: Partial<Record<NodeJS.Platform, string[]>>;
}

const home = homedir();

export const CLI_TOOLS: CliToolDef[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    commands: ['claude'],
    known: {
      darwin: [posix.join(home, '.claude/local/claude'), posix.join(home, '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'],
      win32: [win32.join(home, '.local\\bin\\claude.exe'), win32.join(home, 'AppData\\Roaming\\npm\\claude.cmd')],
    },
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    commands: ['antigravity', 'agy'],
    known: {
      darwin: [posix.join(home, '.antigravity/antigravity/bin/antigravity'), '/Applications/Antigravity.app/Contents/Resources/app/bin/antigravity'],
      win32: [win32.join(home, 'AppData\\Local\\Programs\\Antigravity\\bin\\antigravity.cmd')],
    },
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    commands: ['copilot'],
    known: {
      darwin: ['/opt/homebrew/bin/copilot', '/usr/local/bin/copilot'],
      win32: [win32.join(home, 'AppData\\Roaming\\npm\\copilot.cmd')],
    },
  },
];

export interface CliToolDeps {
  which(name: string): string | null;
  exists?(path: string): boolean;
  platform: NodeJS.Platform;
}

/** Installed CLIs with the path they run from, in registry order. */
export function detectCliTools(deps: CliToolDeps, tools: CliToolDef[] = CLI_TOOLS): (CliToolView & { path: string })[] {
  const exists = deps.exists ?? existsSync;
  const found: (CliToolView & { path: string })[] = [];
  for (const t of tools) {
    const path = t.commands.map((c) => deps.which(c)).find((p): p is string => !!p) ?? (t.known?.[deps.platform] ?? []).find((p) => exists(p));
    if (path) found.push({ id: t.id, name: t.name, path });
  }
  return found;
}
