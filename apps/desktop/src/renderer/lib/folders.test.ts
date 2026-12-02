import { describe, expect, it } from 'vitest';
import { emptyFilter, filterFolders, sortFolders, visibleFolders } from './folders';
import { folder } from './fixtures';

const data = [
  folder({ name: 'tt-ui-lmp' }),
  folder({ name: 'tt-api-lmp', primary: { runtime: 'dotnet', frameworks: [] } }),
  folder({ name: 'Orders', primary: { runtime: 'python', frameworks: ['fastapi'] }, pinned: true }),
  folder({ name: 'notes', recognized: false, primary: null }),
  folder({ name: 'old-lmp', hidden: true }),
  folder({ name: 'zeta', liveSessionIds: ['s1'] }),
];

describe('folder filtering', () => {
  it('AC-2: "lmp" matches only names containing lmp, case-insensitively', () => {
    const names = filterFolders(data, { ...emptyFilter, query: 'LMP' }).map((f) => f.name);
    expect(names).toEqual(['tt-ui-lmp', 'tt-api-lmp']);
  });

  it('hides unrecognized folders unless showUnrecognized is on', () => {
    expect(filterFolders(data, emptyFilter).some((f) => f.name === 'notes')).toBe(false);
    expect(filterFolders(data, { ...emptyFilter, showUnrecognized: true }).some((f) => f.name === 'notes')).toBe(true);
  });

  it('hides hidden folders unless showHidden is on', () => {
    expect(filterFolders(data, emptyFilter).some((f) => f.name === 'old-lmp')).toBe(false);
    expect(filterFolders(data, { ...emptyFilter, showHidden: true }).some((f) => f.name === 'old-lmp')).toBe(true);
  });

  it('applies favorites and running filters', () => {
    expect(filterFolders(data, { ...emptyFilter, favoritesOnly: true }).map((f) => f.name)).toEqual(['Orders']);
    expect(filterFolders(data, { ...emptyFilter, runningOnly: true }).map((f) => f.name)).toEqual(['zeta']);
  });

  it('sorts pinned first, then alphabetically ignoring case', () => {
    expect(sortFolders(data).map((f) => f.name)).toEqual(['Orders', 'notes', 'old-lmp', 'tt-api-lmp', 'tt-ui-lmp', 'zeta']);
    expect(visibleFolders(data, emptyFilter).map((f) => f.name)[0]).toBe('Orders');
  });

  it('orders by the stored order within each group; unlisted folders follow alphabetically; pinned stay first', () => {
    const items = [
      folder({ name: 'a' }),
      folder({ name: 'b' }),
      folder({ name: 'c' }),
      folder({ name: 'd' }),
      folder({ name: 'p1', pinned: true }),
      folder({ name: 'p2', pinned: true }),
    ];
    const names = (order: string[]) => sortFolders(items, order).map((f) => f.name);
    expect(names([])).toEqual(['p1', 'p2', 'a', 'b', 'c', 'd']);
    expect(names(['c', 'a'])).toEqual(['p1', 'p2', 'c', 'a', 'b', 'd']);
    // A pinned folder listed after an unpinned one still sorts in the pinned group.
    expect(names(['c', 'p2', 'p1', 'zzz-unknown'])).toEqual(['p2', 'p1', 'c', 'a', 'b', 'd']);
    expect(visibleFolders(items, emptyFilter, ['d']).map((f) => f.name)).toEqual(['p1', 'p2', 'd', 'a', 'b', 'c']);
  });
});
