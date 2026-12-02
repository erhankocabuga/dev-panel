import { closeSync, fstatSync, openSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { appendFile, open } from 'node:fs/promises';

/** Per-session output log: appends, and rewrites to keep only the last `cap` bytes once it exceeds 2x cap. */
export class LogWriter {
  private pending: Buffer[] = [];
  private pendingBytes = 0;
  private size: number;
  private timer: NodeJS.Timeout | null = null;
  private chain: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly path: string,
    private readonly cap: number,
  ) {
    // Create with 0600 right away, keep existing content (if any).
    const fd = openSync(this.path, 'a', 0o600);
    this.size = fstatSync(fd).size;
    closeSync(fd);
  }

  write(data: Buffer): void {
    if (this.closed || data.length === 0) return;
    this.pending.push(data);
    this.pendingBytes += data.length;
    if (this.pendingBytes >= 256 * 1024) this.flushNow();
    else if (!this.timer) {
      this.timer = setTimeout(() => this.flushNow(), 100);
      this.timer.unref?.();
    }
  }

  private flushNow(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.pending.length === 0) return;
    const data = Buffer.concat(this.pending);
    this.pending = [];
    this.pendingBytes = 0;
    this.chain = this.chain
      .then(async () => {
        await appendFile(this.path, data, { mode: 0o600 });
        this.size += data.length;
        if (this.size > this.cap * 2) await this.truncateToTail();
      })
      .catch(() => undefined);
  }

  private async truncateToTail(): Promise<void> {
    const fh = await open(this.path, 'r');
    try {
      const { size } = await fh.stat();
      const keep = Math.min(this.cap, size);
      const buf = Buffer.alloc(keep);
      await fh.read(buf, 0, keep, size - keep);
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, buf, { mode: 0o600 });
      renameSync(tmp, this.path);
      this.size = keep;
    } finally {
      await fh.close();
    }
  }

  /** Resolves when everything written so far is on disk. */
  async flush(): Promise<void> {
    this.flushNow();
    await this.chain;
  }

  async close(): Promise<void> {
    await this.flush();
    this.closed = true;
  }
}

/** Reads the last `maxBytes` of a file (sync; used for replaying exited sessions). */
export function readTail(path: string, maxBytes: number): Buffer {
  try {
    const fd = openSync(path, 'r');
    try {
      const size = fstatSync(fd).size;
      const keep = Math.min(size, maxBytes);
      const buf = Buffer.alloc(keep);
      let off = 0;
      while (off < keep) {
        const n = readSync(fd, buf, off, keep - off, size - keep + off);
        if (n <= 0) break;
        off += n;
      }
      return buf.subarray(0, off);
    } finally {
      closeSync(fd);
    }
  } catch {
    return Buffer.alloc(0);
  }
}
