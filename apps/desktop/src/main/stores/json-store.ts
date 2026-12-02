import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { z } from 'zod';

/**
 * Small JSON file store: Zod-validated, atomic writes (tmp + rename),
 * corrupt files are moved aside as `.corrupt-<ts>` and defaults are used.
 */
export class JsonStore<S extends z.ZodType> {
  private value: z.infer<S> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly schema: S,
    private readonly defaults: () => z.infer<S>,
    private readonly log: (msg: string) => void = () => {},
  ) {}

  async load(): Promise<z.infer<S>> {
    if (this.value) return this.value;
    let text: string | null = null;
    try {
      text = await readFile(this.file, 'utf8');
    } catch {
      text = null;
    }
    if (text === null) {
      this.value = this.defaults();
      return this.value;
    }
    try {
      this.value = this.schema.parse(JSON.parse(text));
    } catch (err) {
      const aside = `${this.file}.corrupt-${Date.now()}`;
      this.log(`store ${this.file} is corrupt (${(err as Error).message}); moved to ${aside}`);
      await rename(this.file, aside).catch(() => {});
      this.value = this.defaults();
    }
    return this.value;
  }

  get(): z.infer<S> {
    if (!this.value) throw new Error(`store ${this.file} not loaded`);
    return this.value;
  }

  async set(next: z.infer<S>): Promise<void> {
    this.value = this.schema.parse(next);
    const data = JSON.stringify(this.value, null, 2);
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, data, { encoding: 'utf8', mode: 0o600 });
      await rename(tmp, this.file);
    });
    await this.writing;
  }

  async update(fn: (v: z.infer<S>) => z.infer<S>): Promise<z.infer<S>> {
    const next = fn(await this.load());
    await this.set(next);
    return next;
  }
}
