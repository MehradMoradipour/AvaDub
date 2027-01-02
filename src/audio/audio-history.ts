/** Keeps the last seconds of the video sound, so a line can be cut out by its time. */
export class AudioHistory {
  private readonly buffer: Float32Array;
  private written = 0;
  /** Clock time of the last sample. */
  private endMs = 0;

  constructor(
    seconds = 10,
    private readonly sampleRate = 16000
  ) {
    this.buffer = new Float32Array(seconds * sampleRate);
  }

  clear(): void {
    this.written = 0;
  }

  push(samples: Float32Array, nowMs: number): void {
    const { length } = this.buffer;
    const part = samples.length > length ? samples.subarray(samples.length - length) : samples;
    const start = this.written % length;
    const head = part.subarray(0, length - start);
    this.buffer.set(head, start);
    this.buffer.set(part.subarray(head.length), 0);
    this.written += part.length;
    this.endMs = nowMs;
  }

  /** The sound between two clock times, as far as it was heard and is still kept. */
  slice(fromMs: number, toMs: number): Float32Array {
    const { length } = this.buffer;
    const toIndex = (ms: number) =>
      this.written - Math.round(((this.endMs - ms) * this.sampleRate) / 1000);
    const oldest = Math.max(0, this.written - length);
    const from = Math.min(this.written, Math.max(oldest, toIndex(fromMs)));
    const to = Math.min(this.written, Math.max(from, toIndex(toMs)));
    const out = new Float32Array(to - from);
    for (let i = 0; i < out.length; i++) out[i] = this.buffer[(from + i) % length];
    return out;
  }
}
