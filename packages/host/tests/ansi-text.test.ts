import { describe, expect, it } from 'vitest';
import { TextScreen, ansiToText } from '../src/ansi-text.js';

const E = '\x1b';

describe('ansiToText', () => {
  it('drops colors, modes and OSC titles', () => {
    expect(ansiToText(`${E}]7;file://host/dir\x07${E}[?2004h${E}[40m${E}[32minfo${E}[39m${E}[49m: ready\r\n`)).toBe('info: ready\n');
  });

  it('keeps one copy of a progress line redrawn in place (dotnet build)', () => {
    let raw = 'Building...\r\n';
    for (const t of ['0,0', '0,1', '0,2']) raw += `${E}[?25l  SampleApp.Api ${E}[120G${E}[6D(${t}s)\r\n${E}[?25h${E}[1F`;
    raw += `${E}[J${E}[32minfo${E}[39m: Now listening\r\n`;
    expect(ansiToText(raw)).toBe('Building...\ninfo: Now listening\n');
  });

  it("applies zsh's partial-line marker, carriage returns and erase-to-end", () => {
    const raw = `${E}[1m${E}[7m%${E}[27m${E}[1m${E}[0m${' '.repeat(20)}\r \r${E}[0m${E}[J$ ${E}[K${E}[?2004h\r\r${E}[0m$ ddotnet\b\b\b\b\b\b\bdotnet run\r\n`;
    expect(ansiToText(raw)).toBe('$ dotnet run\n');
  });

  it('starts a new page on clear screen without losing earlier output', () => {
    expect(ansiToText(`old\r\n${E}[H${E}[2Jnew\r\n`)).toBe('old\nnew\n');
  });

  it('handles backspace, tabs and erase line', () => {
    expect(ansiToText('ab\bc\tx\r\nkeep me\r' + `${E}[2Kreplaced\n`)).toBe('ac      x\nreplaced\n');
  });

  it('streams: escape sequences split across chunks, lines final once far enough above the cursor', () => {
    const t = new TextScreen(2);
    expect(t.write(`a${E}[3`)).toEqual([]);
    expect(t.write(`2mred${E}[0m\r\nb\r\nc\r\n`)).toEqual(['ared']);
    expect(t.peek()).toEqual(['b', 'c']);
    expect(t.write('d\r\n')).toEqual(['b']);
    expect(t.end()).toEqual(['c', 'd']);
  });
});
