import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdDialect, dialectFor, posixDialect, pwshDialect } from '../src/index.js';

const cases: Array<[string, string, string, string]> = [
  // [label, arg, posix, pwsh]
  ['plain', 'abc', 'abc', 'abc'],
  ['path-like', './a/b-c_d.txt', './a/b-c_d.txt', './a/b-c_d.txt'],
  ['empty', '', "''", "''"],
  ['space', 'a b', "'a b'", "'a b'"],
  ['single quote', "it's", `'it'\\''s'`, "'it''s'"],
  ['dollar', '$HOME', "'$HOME'", "'$HOME'"],
  ['ampersand', 'a&b', "'a&b'", "'a&b'"],
  ['semicolon', 'a;b', "'a;b'", "'a;b'"],
  ['backtick', '`id`', "'`id`'", "'`id`'"],
  ['unicode', 'ünï ☃', "'ünï ☃'", "'ünï ☃'"],
  ['double quote', 'say "hi"', `'say "hi"'`, `'say "hi"'`],
  ['at sign', '@x', '@x', "'@x'"],
  ['percent', '50%', '50%', "'50%'"],
  ['comma', 'a,b', 'a,b', "'a,b'"],
  ['smart quote', 'a\u2019b', "'a\u2019b'", "'a\u2019\u2019b'"],
  ['backslash', 'C:\\x\\y', "'C:\\x\\y'", 'C:\\x\\y'],
];

describe('posix / pwsh quoteArg', () => {
  it.each(cases)('%s', (_l, arg, posix, pwsh) => {
    expect(posixDialect.quoteArg(arg)).toBe(posix);
    expect(pwshDialect.quoteArg(arg)).toBe(pwsh);
  });
});

describe('cmd quoteArg', () => {
  it.each([
    ['plain', 'abc', 'abc'],
    ['empty', '', '""'],
    ['space', 'a b', '"a b"'],
    ['ampersand', 'a&b', '"a&b"'],
    ['pipe/redirect', 'a|b<c>d', '"a|b<c>d"'],
    ['caret/paren', '^(x)', '"^(x)"'],
    ['bang', 'hi!', '"hi!"'],
    ['double quote', 'say "hi"', '"say ""hi"""'],
    ['percent', '%PATH%', '""^%"PATH"^%""'],
    ['semicolon', 'a;b', '"a;b"'],
    ['unicode', 'ünï', 'ünï'],
    ['path with spaces', 'C:\\Program Files\\x', '"C:\\Program Files\\x"'],
  ])('%s', (_l, arg, expected) => {
    expect(cmdDialect.quoteArg(arg)).toBe(expected);
  });
});

describe('render', () => {
  it('quotes argv and passes shell lines verbatim', () => {
    const argv = { type: 'argv' as const, file: 'npm', args: ['run', 'dev server'] };
    expect(posixDialect.render(argv)).toBe("npm run 'dev server'");
    expect(pwshDialect.render(argv)).toBe("npm run 'dev server'");
    expect(cmdDialect.render(argv)).toBe('npm run "dev server"');
    for (const d of [posixDialect, pwshDialect, cmdDialect]) {
      expect(d.render({ type: 'shell', line: 'a | b && c' })).toBe('a | b && c');
    }
  });
  it('prefixes & for quoted PowerShell executables only', () => {
    expect(pwshDialect.render({ type: 'argv', file: 'C:\\Program Files\\x.exe', args: ['a b'] })).toBe(
      "& 'C:\\Program Files\\x.exe' 'a b'",
    );
    expect(pwshDialect.render({ type: 'argv', file: 'node', args: [] })).toBe('node');
    expect(cmdDialect.render({ type: 'argv', file: 'C:\\Program Files\\x.exe', args: [] })).toBe(
      '"C:\\Program Files\\x.exe"',
    );
  });
  it('enter and dialectFor', () => {
    for (const d of [posixDialect, pwshDialect, cmdDialect]) expect(d.enter).toBe('\r');
    expect(dialectFor('posix')).toBe(posixDialect);
    expect(dialectFor('pwsh')).toBe(pwshDialect);
    expect(dialectFor('powershell')).toBe(pwshDialect);
    expect(dialectFor('cmd')).toBe(cmdDialect);
  });
});

const isPosix = process.platform !== 'win32';
describe.skipIf(!isPosix)('posix real-shell round trip', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dl dialect-'));
  const script = join(dir, 'argv.mjs');
  writeFileSync(script, 'process.stdout.write(JSON.stringify(process.argv.slice(2)));');
  const args = [
    'a b', "it's", '$HOME', 'a&b', 'x;y', '`id`', 'ünï ☃', '', '*', '"dq"', 'back\\slash',
    '-n', 'new\nline', '$(echo pwn)', '~', "'", '!!', 'a|b>c',
  ];
  const line = posixDialect.render({ type: 'argv', file: process.execPath, args: [script, ...args] });

  for (const sh of ['/bin/sh', '/bin/bash', '/bin/zsh', '/usr/bin/zsh']) {
    it.skipIf(!existsSync(sh))(`round-trips through ${sh}`, () => {
      const out = execFileSync(sh, ['-c', line], { encoding: 'utf8' });
      expect(JSON.parse(out)).toEqual(args);
    });
  }
});
