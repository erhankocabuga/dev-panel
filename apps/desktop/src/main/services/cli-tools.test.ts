import { describe, expect, it } from 'vitest';
import { CLI_TOOLS, detectCliTools } from './cli-tools';

describe('detectCliTools', () => {
  it('lists only installed CLIs, in registry order, from PATH or a known location', () => {
    const onPath: Record<string, string> = { copilot: '/opt/homebrew/bin/copilot', agy: '/usr/local/bin/agy' };
    const found = detectCliTools({
      which: (n) => onPath[n] ?? null,
      exists: (p) => p.endsWith('/.claude/local/claude'),
      platform: 'darwin',
    });
    expect(found).toEqual([
      { id: 'claude', name: 'Claude Code', path: expect.stringMatching(/\/\.claude\/local\/claude$/) },
      { id: 'antigravity', name: 'Antigravity', path: '/usr/local/bin/agy' },
      { id: 'copilot', name: 'GitHub Copilot', path: '/opt/homebrew/bin/copilot' },
    ]);
  });

  it('nothing installed: empty list', () => {
    expect(detectCliTools({ which: () => null, exists: () => false, platform: 'win32' })).toEqual([]);
  });

  it('covers Claude Code, Antigravity and GitHub Copilot', () => {
    expect(CLI_TOOLS.map((t) => t.id)).toEqual(['claude', 'antigravity', 'copilot']);
  });
});
