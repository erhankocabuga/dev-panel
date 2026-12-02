/**
 * Turns raw terminal output into the plain text a terminal would show.
 *
 * A small line emulator, not a full terminal: it applies carriage returns, backspaces,
 * cursor moves and erases, so progress lines that redraw in place end up once, and it
 * drops colors, modes, OSC titles and other control sequences. Lines do not wrap (the
 * width is unknown); a screen clear starts a new page below the old output.
 *
 * Streaming: `write` returns lines that are final (more than `keep` rows above the
 * cursor, or before a screen clear) so a log can be appended to while the session runs.
 */
export class TextScreen {
  private lines: string[][] = [[]]; // lines[0] is absolute row `base`
  private base = 0;
  private row = 0;
  private col = 0;
  private top = 0; // first row of the current page, for absolute positioning
  private saved = { row: 0, col: 0 };
  private carry = ''; // an escape sequence cut by the chunk boundary
  private started = false; // leading blank lines are dropped

  constructor(private readonly keep = 200) {}

  write(text: string): string[] {
    const chars = Array.from(this.carry + text);
    this.carry = '';
    const out: string[] = [];
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]!;
      if (ch === '\x1b') {
        const used = this.escape(chars, i, out);
        if (used < 0) {
          const rest = chars.slice(i).join('');
          if (rest.length < 4096) this.carry = rest; // else: runaway sequence, drop it
          break;
        }
        i = used;
        continue;
      }
      const code = ch.codePointAt(0)!;
      if (ch === '\r') this.col = 0;
      else if (ch === '\n') this.row++;
      else if (ch === '\b') this.col = Math.max(0, this.col - 1);
      else if (ch === '\t') this.col = (Math.floor(this.col / 8) + 1) * 8;
      else if (code < 0x20 || code === 0x7f || (code >= 0x80 && code < 0xa0)) continue;
      else this.put(ch);
    }
    this.commitUpTo(this.row - this.keep, out);
    return out;
  }

  /** Everything still on screen; trailing blank lines are dropped. */
  end(): string[] {
    const out: string[] = [];
    this.commitUpTo(this.base + this.lines.length, out);
    while (out.length > 0 && out[out.length - 1] === '') out.pop();
    return out;
  }

  /** The lines not yet final, as they look now (for a live view of the log). */
  peek(): string[] {
    const out = this.lines.map((l) => l.join('').trimEnd());
    while (out.length > 0 && out[out.length - 1] === '') out.pop();
    if (!this.started) while (out.length > 0 && out[0] === '') out.shift();
    return out;
  }

  // ---- internals ----

  private line(r: number): string[] {
    while (this.lines.length <= r - this.base) this.lines.push([]);
    return this.lines[r - this.base]!;
  }

  private put(ch: string): void {
    const l = this.line(this.row);
    while (l.length < this.col) l.push(' ');
    l[this.col] = ch;
    this.col++;
  }

  private commitUpTo(absRow: number, out: string[]): void {
    while (this.base < absRow && this.lines.length > 0) {
      const text = this.lines.shift()!.join('').trimEnd();
      this.base++;
      if (!this.started && text === '') continue;
      this.started = true;
      out.push(text);
    }
    if (this.lines.length === 0) this.lines.push([]);
    if (this.top < this.base) this.top = this.base;
  }

  private clamp(): void {
    if (this.row < this.base) this.row = this.base;
    if (this.col < 0) this.col = 0;
  }

  /** Handles the escape at `i`; returns the index of its last char, or -1 if it is incomplete. */
  private escape(chars: string[], i: number, out: string[]): number {
    const next = chars[i + 1];
    if (next === undefined) return -1;
    if (next === '[') {
      let j = i + 2;
      let params = '';
      while (j < chars.length && !/[@-~]/.test(chars[j]!)) params += chars[j++];
      const final = chars[j];
      if (final === undefined) return -1;
      if (!/^[?>=<]/.test(params)) this.csi(params, final, out); // private modes are ignored
      this.clamp();
      return j;
    }
    if (next === ']' || next === 'P' || next === '_' || next === '^' || next === 'X') {
      // OSC / DCS / APC / PM / SOS: skip to BEL or ESC \
      for (let j = i + 2; j < chars.length; j++) {
        if (chars[j] === '\x07') return j;
        if (chars[j] === '\x1b') {
          if (chars[j + 1] === undefined) return -1;
          if (chars[j + 1] === '\\') return j + 1;
        }
      }
      return -1;
    }
    if ('()*+#%'.includes(next)) return chars[i + 2] === undefined ? -1 : i + 2; // charset + one byte
    if (next === '7') this.saved = { row: this.row, col: this.col };
    else if (next === '8') ({ row: this.row, col: this.col } = this.saved);
    else if (next === 'M') this.row--;
    else if (next === 'E') {
      this.row++;
      this.col = 0;
    } else if (next === 'D') this.row++;
    this.clamp();
    return i + 1; // other two-byte escapes (=, >, c, …) are dropped
  }

  private csi(params: string, final: string, out: string[]): void {
    const nums = params.split(';').map((p) => parseInt(p, 10));
    const at = (k: number, def: number) => (Number.isFinite(nums[k]) && nums[k]! > 0 ? nums[k]! : def);
    const n = at(0, 1);
    const mode = Number.isFinite(nums[0]) ? nums[0]! : 0;
    switch (final) {
      case 'A':
        this.row -= n;
        break;
      case 'B':
        this.row += n;
        break;
      case 'C':
        this.col += n;
        break;
      case 'D':
        this.col -= n;
        break;
      case 'E':
        this.row += n;
        this.col = 0;
        break;
      case 'F':
        this.row -= n;
        this.col = 0;
        break;
      case 'G':
      case '`':
        this.col = n - 1;
        break;
      case 'd':
        this.row = this.top + n - 1;
        break;
      case 'H':
      case 'f':
        this.row = this.top + at(0, 1) - 1;
        this.col = at(1, 1) - 1;
        break;
      case 'J':
        if (mode === 0) {
          const l = this.line(this.row);
          l.length = Math.min(l.length, this.col);
          this.lines.length = this.row - this.base + 1;
        } else if (mode === 2 || mode === 3) {
          // New page: what was there stays as history.
          while (this.lines.length > 0 && this.lines[this.lines.length - 1]!.join('').trim() === '') this.lines.pop();
          this.commitUpTo(this.base + this.lines.length, out);
          this.row = this.base;
          this.col = 0;
        }
        break;
      case 'K': {
        const l = this.line(this.row);
        if (mode === 0) l.length = Math.min(l.length, this.col);
        else if (mode === 1) for (let k = 0; k <= this.col && k < l.length; k++) l[k] = ' ';
        else if (mode === 2) l.length = 0;
        break;
      }
      case 's':
        this.saved = { row: this.row, col: this.col };
        break;
      case 'u':
        ({ row: this.row, col: this.col } = this.saved);
        break;
      default:
        break; // colors (m), scroll regions (r), queries (n), …
    }
    if (this.row < this.top) this.top = Math.max(this.base, this.row);
  }
}

/** Whole-buffer conversion. */
export function ansiToText(raw: string): string {
  const s = new TextScreen(Number.POSITIVE_INFINITY);
  const lines = [...s.write(raw), ...s.end()];
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}
