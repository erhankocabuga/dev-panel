import { describe, expect, it } from 'vitest';
import { branchFromClipboard, slugify } from './branchName';

describe('branchFromClipboard', () => {
  it.each([
    ['PROJ-123 Fix user authentication flow', 'feature/PROJ-123-fix-user-authentication-flow'],
    ['PROJ-123: Fix user authentication flow', 'feature/PROJ-123-fix-user-authentication-flow'],
    ['[ABC-9] Fix login for İstanbul, Bağcılar and Çeşme café!', 'feature/ABC-9-fix-login-for-istanbul-bagcilar-and-cesme-cafe'],
    ['  DEV2-45 — Add “smart” quotes & co.\nsecond line', 'feature/DEV2-45-add-smart-quotes-co'],
    ['PROJ-7', 'feature/PROJ-7'],
  ])('%s', (clip, out) => expect(branchFromClipboard(clip)).toBe(out));

  it.each(['fix login', 'proj-123 lower case key', 'https://jira.example.com/browse/PROJ-1', '', 'A-1 one letter project'])('no suggestion: %s', (clip) =>
    expect(branchFromClipboard(clip)).toBeNull(),
  );

  it('keeps long titles short, on a word boundary', () => {
    const s = slugify('a very long issue title that keeps going and going well past any sensible branch name length');
    expect(s.length).toBeLessThanOrEqual(60);
    expect(s.endsWith('-')).toBe(false);
  });
});
