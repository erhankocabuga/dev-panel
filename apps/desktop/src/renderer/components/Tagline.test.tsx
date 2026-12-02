// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { SLOGAN_HOLD_MS, TAGLINE_HOLD_MS, Tagline } from './Tagline';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const shown = () => screen.getByTestId('tagline').textContent;
// Small steps: each timer is set by an effect after the previous one fired and React re-rendered.
const advance = (ms: number) => {
  for (let t = 0; t < ms; t += 5) act(() => void vi.advanceTimersByTime(Math.min(5, ms - t)));
};

describe('Tagline', () => {
  it('types the slogan word by word, holds it 10 s, then shows the tagline, and starts over', () => {
    render(<Tagline />);
    expect(shown()).toBe('');
    advance(400 + 55 * 3); // "O" at 400 ms, then one letter every 55 ms
    expect(shown()).toBe('Open');
    advance(55); // "Open."
    expect(shown()).toBe('Open.');
    // A short pause after "Open." before "Run" starts.
    advance(300);
    expect(shown()).toBe('Open.'); // still pausing
    let typing = 0;
    while (shown() !== 'Open. Run. Develop.' && typing < 3000) {
      advance(5);
      typing += 5;
    }
    expect(shown()).toBe('Open. Run. Develop.');
    advance(SLOGAN_HOLD_MS - 100);
    expect(shown()).toBe('Open. Run. Develop.');
    advance(100 + 300); // hold over + fade
    expect(shown()).toBe('Local Project Launcher');
    advance(TAGLINE_HOLD_MS + 300);
    expect(shown()).toBe('');
  });

  it('screen readers always get the tagline', () => {
    render(<Tagline />);
    expect(screen.getByText('Local Project Launcher', { selector: '.sr-only' })).toBeTruthy();
  });
});
