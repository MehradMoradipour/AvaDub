import { getWavDurationMs } from './wav';

export interface QueuedAudioItem {
  id: string;
  wavBuffer?: ArrayBuffer;
  blob?: Blob;
  audioBuffer?: AudioBuffer;
  /** Fixed for previews and live speech. Captions follow changes in video speed. */
  rate: number | { renderedAt: number };
  volume: number;
}

export interface PlaybackQueueOptions {
  maxQueueSize?: number;
  onSpeakingChange?: (isSpeaking: boolean) => void;
}

/**
 * Serializes dubbed speech playback so translated clips never overlap,
 * applies audio ducking callbacks, and drops stale items if lagging behind.
 */
export class DubPlaybackQueue {
  private queue: QueuedAudioItem[] = [];
  private isPlaying = false;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeRate: QueuedAudioItem['rate'] = 1;
  private captionRate = 1;
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private maxQueueSize: number;
  private onSpeakingChange?: (isSpeaking: boolean) => void;
  /** Time of the audio context at which the current clip ends. */
  private endsAt = 0;
  /** Increases on every clear(), so a clip that is still ending can't touch the next run. */
  private runId = 0;

  constructor(options: PlaybackQueueOptions = {}) {
    this.maxQueueSize = options.maxQueueSize ?? 3;
    this.onSpeakingChange = options.onSpeakingChange;
  }

  attachAudioContext(ctx: AudioContext): void {
    this.audioCtx = ctx;
    this.gainNode = ctx.createGain();
    this.gainNode.connect(ctx.destination);
  }

  setVolume(volume: number): void {
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setTargetAtTime(
        Math.max(0, Math.min(1.5, volume)),
        this.audioCtx.currentTime,
        0.04
      );
    }
  }

  private playbackRate(rate: QueuedAudioItem['rate']): number {
    const speed = typeof rate === 'number' ? rate : this.captionRate / rate.renderedAt;
    return Math.max(0.75, Math.min(1.6, speed));
  }

  setCaptionRate(rate: number): void {
    if (this.captionRate === rate) return;
    this.captionRate = rate;
    const source = this.activeSource;
    if (!source || !this.audioCtx || typeof this.activeRate === 'number') return;
    const now = this.audioCtx.currentTime;
    const remaining = Math.max(0, this.endsAt - now) * source.playbackRate.value;
    source.playbackRate.value = this.playbackRate(this.activeRate);
    this.endsAt = now + remaining / source.playbackRate.value;
  }

  enqueue(item: QueuedAudioItem): void {
    while (this.queue.length >= this.maxQueueSize) {
      this.queue.shift();
    }
    this.queue.push(item);
    if (!this.isPlaying) {
      void this.drain();
    }
  }

  clear(): void {
    this.runId += 1;
    this.queue = [];
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // Ignore already-stopped AudioBufferSourceNode
      }
      this.activeSource = null;
    }
    if (this.isPlaying) {
      this.isPlaying = false;
      this.onSpeakingChange?.(false);
    }
  }

  /** How long the current clip and the waiting ones will still take. */
  get remainingMs(): number {
    const current = this.activeSource && this.audioCtx ? this.endsAt - this.audioCtx.currentTime : 0;
    return this.queue.reduce(
      (sum, { audioBuffer, wavBuffer, rate }) => {
        const ms = audioBuffer ? audioBuffer.duration * 1000 : wavBuffer ? getWavDurationMs(wavBuffer) : 0;
        return sum + ms / this.playbackRate(rate);
      },
      Math.max(0, current) * 1000
    );
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  private async drain(): Promise<void> {
    if (this.isPlaying) return;
    const run = this.runId;
    this.isPlaying = true;
    this.onSpeakingChange?.(true);

    try {
      while (run === this.runId && this.queue.length > 0) {
        const next = this.queue.shift();
        if (!next) continue;
        await this.playOne(next, run);
      }
    } finally {
      // After clear() the state belongs to the next run (or is already reset)
      if (run === this.runId) {
        this.isPlaying = false;
        this.onSpeakingChange?.(false);
      }
    }
  }

  private async playOne(item: QueuedAudioItem, run: number): Promise<void> {
    // The capture session closes its context on stop, so a later voice test needs a new one
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.attachAudioContext(new AudioContext());
    }
    const ctx = this.audioCtx!;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    let buffer = item.audioBuffer;
    if (!buffer && item.wavBuffer) {
      // Decode directly from ArrayBuffer without Blob -> arrayBuffer round-trip
      buffer = await ctx.decodeAudioData(item.wavBuffer.slice(0));
    } else if (!buffer && item.blob) {
      const arrayBuf = await item.blob.arrayBuffer();
      buffer = await ctx.decodeAudioData(arrayBuf.slice(0));
    }
    if (!buffer || run !== this.runId) return;

    this.setVolume(item.volume);

    await new Promise<void>((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer!;
      this.activeRate = item.rate;
      src.playbackRate.value = this.playbackRate(item.rate);
      src.connect(this.gainNode ?? ctx.destination);
      this.activeSource = src;
      src.onended = () => {
        if (this.activeSource === src) {
          this.activeSource = null;
        }
        resolve();
      };
      src.start();
      this.endsAt = ctx.currentTime + buffer!.duration / src.playbackRate.value;
    });
  }
}
