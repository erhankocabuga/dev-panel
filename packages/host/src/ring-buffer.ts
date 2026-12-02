/** Byte ring that keeps the most recent `capacity` bytes. */
export class RingBuffer {
  private chunks: Buffer[] = [];
  private size = 0;

  constructor(private readonly capacity: number) {}

  get length(): number {
    return this.size;
  }

  append(data: Buffer): void {
    if (data.length === 0) return;
    if (data.length >= this.capacity) {
      this.chunks = [Buffer.from(data.subarray(data.length - this.capacity))];
      this.size = this.chunks[0]!.length;
      return;
    }
    this.chunks.push(Buffer.from(data));
    this.size += data.length;
    while (this.size > this.capacity) {
      const first = this.chunks[0]!;
      const excess = this.size - this.capacity;
      if (first.length <= excess) {
        this.chunks.shift();
        this.size -= first.length;
      } else {
        this.chunks[0] = first.subarray(excess);
        this.size -= excess;
      }
    }
    // Avoid unbounded chunk-count growth for many tiny writes.
    if (this.chunks.length > 4096) {
      this.chunks = [Buffer.concat(this.chunks)];
    }
  }

  snapshot(): Buffer {
    if (this.chunks.length > 1) this.chunks = [Buffer.concat(this.chunks)];
    return this.chunks[0] ?? Buffer.alloc(0);
  }
}
