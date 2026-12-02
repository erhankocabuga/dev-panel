import { describe, expect, it } from 'vitest';
import { moveInOrder, moveStep } from './reorder';

describe('moveInOrder', () => {
  const shown = ['a', 'b', 'c', 'd'];
  it('moves before / after the target using the displayed order', () => {
    expect(moveInOrder(shown, [], ['d'], 'b', 'before')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveInOrder(shown, [], ['a'], 'c', 'after')).toEqual(['b', 'c', 'a', 'd']);
  });
  it('multi-select keeps relative (displayed) order', () => {
    expect(moveInOrder(shown, [], ['d', 'a'], 'c', 'before')).toEqual(['b', 'a', 'd', 'c']);
  });
  it('is a no-op on itself, unknown targets, or unchanged results', () => {
    expect(moveInOrder(shown, [], ['b'], 'b', 'before')).toBeNull();
    expect(moveInOrder(shown, [], ['b'], 'zz', 'before')).toBeNull();
    expect(moveInOrder(shown, shown, ['a'], 'b', 'before')).toBeNull();
  });
  it('appends stored ids that are not displayed, keeping their order', () => {
    expect(moveInOrder(['a', 'b'], ['x', 'a', 'y'], ['b'], 'a', 'before')).toEqual(['b', 'a', 'x', 'y']);
  });
});

describe('moveStep', () => {
  const shown = ['p', 'a', 'b'];
  const same = (n: string) => n !== 'p';
  it('moves one position within the group', () => {
    expect(moveStep(shown, [], 'a', 1, same)).toEqual(['p', 'b', 'a']);
    expect(moveStep(shown, [], 'b', -1, same)).toEqual(['p', 'b', 'a']);
  });
  it('does not cross the group boundary or list ends', () => {
    expect(moveStep(shown, [], 'a', -1, same)).toBeNull();
    expect(moveStep(shown, [], 'b', 1, same)).toBeNull();
  });
});
