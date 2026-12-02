import { describe, expect, it } from 'vitest';
import { decideTerminalKey, isHttpUrl, type KeyInfo } from './keys';

const k = (key: string, m: Partial<KeyInfo> = {}): KeyInfo => ({ type: 'keydown', key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...m });

describe('terminal shortcuts', () => {
  it('macOS: Cmd+C copies with a selection, Cmd+V pastes, Ctrl+C goes to the process', () => {
    expect(decideTerminalKey(k('c', { metaKey: true }), 'darwin', true)).toBe('copy');
    expect(decideTerminalKey(k('v', { metaKey: true }), 'darwin', false)).toBe('paste');
    expect(decideTerminalKey(k('c', { ctrlKey: true }), 'darwin', true)).toBe('pass');
  });

  it('Windows: Ctrl+C copies only with a selection', () => {
    expect(decideTerminalKey(k('c', { ctrlKey: true }), 'win32', true)).toBe('copy');
    expect(decideTerminalKey(k('c', { ctrlKey: true }), 'win32', false)).toBe('pass');
  });

  it('Windows: Ctrl+Shift+C/V always copy/paste', () => {
    expect(decideTerminalKey(k('C', { ctrlKey: true, shiftKey: true }), 'win32', false)).toBe('consume');
    expect(decideTerminalKey(k('C', { ctrlKey: true, shiftKey: true }), 'win32', true)).toBe('copy');
    expect(decideTerminalKey(k('V', { ctrlKey: true, shiftKey: true }), 'win32', false)).toBe('paste');
  });

  it('leaves tab switching to the app', () => {
    expect(decideTerminalKey(k('Tab', { ctrlKey: true }), 'win32', false)).toBe('app');
    expect(decideTerminalKey(k('3', { metaKey: true }), 'darwin', false)).toBe('app');
    expect(decideTerminalKey(k('3', { ctrlKey: true }), 'win32', false)).toBe('app');
  });

  it('only http/https links are opened', () => {
    expect(isHttpUrl('https://example.com/x')).toBe(true);
    expect(isHttpUrl('http://localhost:3000')).toBe(true);
    expect(isHttpUrl('file:///etc/passwd')).toBe(false);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('not a url')).toBe(false);
  });
});
