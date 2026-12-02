import { appendFileSync, existsSync, truncateSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { TextScreen, ansiToText } from './ansi-text.js';

const UNSAFE = /[\\/:*?"<>|\x00-\x1f]+/g;
const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-11-24 13:18:41" in the computer's local time. */
export function localStamp(d: Date, sep = ':'): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${sep}${pad(d.getMinutes())}${sep}${pad(d.getSeconds())}`;
}

/** "GMT+03:00" for the local offset at `d`. */
export function localOffset(d: Date): string {
  const m = -d.getTimezoneOffset();
  const a = Math.abs(m);
  return `GMT${m >= 0 ? '+' : '-'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/** Project part of a session title ("SampleApp.Api · run SampleApp.Api"), else the folder name. */
export function projectName(title: string, cwd: string): string {
  const head = title.split(' · ')[0]?.trim();
  return (head || basename(cwd) || 'session').replace(UNSAFE, '-').slice(0, 80);
}

/** `logs/2026-11-24 13-18-41 SampleApp.Api.log`, with " (2)" etc. if that name is taken. */
export function textLogName(dataDir: string, project: string, started: Date): string {
  const stem = `${localStamp(started, '-')} ${project}`;
  for (let k = 1; ; k++) {
    const rel = `logs/${stem}${k === 1 ? '' : ` (${k})`}.log`;
    if (!existsSync(join(dataDir, rel))) return rel;
  }
}

export interface TextLogHeader {
  project: string;
  title: string;
  cwd: string;
  command: string | null;
  started: Date;
}

export interface TextLogEnd {
  at: Date;
  exitCode: number | null;
  interrupted?: boolean;
}

const RULE = '-'.repeat(60);
const when = (d: Date) => `${localStamp(d)} (${localOffset(d)})`;

function headerLines(h: TextLogHeader): string[] {
  return [`Project: ${h.project}`, `Session: ${h.title}`, ...(h.command ? [`Command: ${h.command}`] : []), `Folder:  ${h.cwd}`, `Started: ${when(h.started)}`, RULE];
}

function endLines(e: TextLogEnd): string[] {
  return [RULE, e.interrupted ? `Interrupted: ${when(e.at)}` : `Ended: ${when(e.at)}${e.exitCode !== null ? ` · exit code ${e.exitCode}` : ''}`];
}

/** One-shot readable log from a whole raw output buffer (migrating older data). */
export function writeTextLogFrom(path: string, h: TextLogHeader, raw: Buffer, end: TextLogEnd | null): void {
  const body = ansiToText(raw.toString('utf8'));
  writeFileSync(path, [...headerLines(h), body.replace(/\n$/, ''), ...(end ? endLines(end) : [])].join('\n') + '\n', { mode: 0o600, flag: 'wx' });
}

/**
 * Readable session log: terminal output with escape codes applied (see TextScreen),
 * appended as lines become final; the rest is written on close with an end line.
 */
export class TextLog {
  private readonly screen = new TextScreen();
  private readonly decoder = new StringDecoder('utf8');
  private committed: number; // bytes of final content (header + final lines)
  private pending: string[] = [];
  private dirty = false;
  private timer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(
    private readonly path: string,
    h: TextLogHeader,
  ) {
    const head = `${headerLines(h).join('\n')}\n`;
    writeFileSync(this.path, head, { mode: 0o600, flag: 'wx' });
    this.committed = Buffer.byteLength(head);
  }

  write(buf: Buffer): void {
    if (this.closed) return;
    this.pending.push(...this.screen.write(this.decoder.write(buf)));
    this.dirty = true;
    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), 500);
      this.timer.unref?.();
    }
  }

  /**
   * Appends the final lines, then the screen as it is now after them; the screen part is
   * cut off and rewritten on the next flush, so the file is always readable while running.
   */
  private flush(tail: string[] = this.screen.peek()): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirty) return;
    this.dirty = false;
    try {
      truncateSync(this.path, this.committed);
      if (this.pending.length > 0) {
        const data = `${this.pending.join('\n')}\n`;
        appendFileSync(this.path, data);
        this.committed += Buffer.byteLength(data);
        this.pending = [];
      }
      if (tail.length > 0) appendFileSync(this.path, `${tail.join('\n')}\n`);
    } catch {
      /* logging must never break the session */
    }
  }

  /** Writes what is left on screen and an end line ("Ended: … · exit code 1" or "Interrupted: …"). */
  close(end: TextLogEnd | null): void {
    if (this.closed) return;
    this.closed = true;
    this.pending.push(...this.screen.write(this.decoder.end()), ...this.screen.end());
    if (end) this.pending.push(...endLines(end));
    this.dirty = true;
    this.flush([]);
  }
}
