import { describe, expect, it } from 'vitest';
import { bufferToText, type TextBuffer } from './text';

const buf = (rows: [string, boolean?][]): TextBuffer => ({
  length: rows.length,
  getLine: (y) => {
    const r = rows[y];
    return r && { isWrapped: r[1] ?? false, translateToString: (trim) => (trim ? r[0].trimEnd() : r[0]) };
  },
});

describe('bufferToText', () => {
  it('joins soft-wrapped rows, trims row ends and drops trailing blank rows', () => {
    expect(bufferToText(buf([['info: Now listening on: http://loc   '], ['alhost:5043', true], ['done'], ['   '], ['']]))).toBe(
      'info: Now listening on: http://localhost:5043\ndone\n',
    );
  });
  it('keeps blank rows in the middle and returns empty text for an empty buffer', () => {
    expect(bufferToText(buf([['a'], [''], ['b']]))).toBe('a\n\nb\n');
    expect(bufferToText(buf([['  ']]))).toBe('');
  });
});
