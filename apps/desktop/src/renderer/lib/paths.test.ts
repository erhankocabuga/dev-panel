import { describe, expect, it } from 'vitest';
import { displayPath } from './paths';

describe('displayPath', () => {
  it('shortens the home directory on macOS, Linux and Windows', () => {
    expect(displayPath('/Users/demo/Projects/app')).toBe('~/Projects/app');
    expect(displayPath('/home/demo/app')).toBe('~/app');
    expect(displayPath('C:\\Users\\demo\\Projects\\app')).toBe('~\\Projects\\app');
  });
  it('leaves other paths alone', () => {
    expect(displayPath('/srv/app')).toBe('/srv/app');
  });
});
