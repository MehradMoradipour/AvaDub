import type { TimedSentenceCue, VideoContextPack } from '../../shared/captions/transcript';

export interface DubClip {
  /** Empty when the voice of the system speaks the line. */
  wavBuffer: ArrayBuffer | null;
  effectiveRate: number;
  /** The speed that was asked for. The clip is made again when this changes. */
  baseRate: number;
}

export interface RenderedLookAheadCue {
  cue: TimedSentenceCue;
  /** The translation with its reading marks, for more clips of the same line. */
  spokenText: string;
  translatedText: string;
  /** The spoken line, once for each voice that may be needed. */
  clips: Map<string, DubClip>;
  latencyMs: number;
}

const MAX_RENDER_ATTEMPTS = 2;

/**
 * Manages the 30–60s Look-Ahead pre-buffering window, RAM rewind cache,
 * and exact-timestamp cue scheduling for zero-lag video dubbing.
 */
export class LookAheadScheduler {
  private pack: VideoContextPack | null = null;
  private rendered = new Map<number, RenderedLookAheadCue>();
  private playedIndices = new Set<number>();
  private inFlightIndices = new Set<number>();
  private failedAttempts = new Map<number, number>();
  private skippedIndices = new Set<number>();
  /** Prepared lines that the current settings would translate in another way. */
  private outdatedIndices = new Set<number>();
  private missed = 0;
  private readonly lookAheadMs: number;
  private readonly maxCachedClips: number;

  constructor(options?: { lookAheadMs?: number; maxCachedClips?: number }) {
    this.lookAheadMs = options?.lookAheadMs ?? 45000;
    this.maxCachedClips = options?.maxCachedClips ?? 60;
  }

  setPack(pack: VideoContextPack): void {
    this.clear();
    this.pack = pack;
  }

  clear(): void {
    this.pack = null;
    this.rendered.clear();
    this.playedIndices.clear();
    this.inFlightIndices.clear();
    this.failedAttempts.clear();
    this.skippedIndices.clear();
    this.outdatedIndices.clear();
  }

  getPack(): VideoContextPack | null {
    return this.pack;
  }

  get isActive(): boolean {
    return Boolean(this.pack && this.pack.cues.length > 0);
  }

  /**
   * Resets played state cleanly when user seeks to a new timestamp,
   * preserving already-rendered clips in RAM so rewinding is instant.
   */
  handleSeek(currentTimeMs: number): void {
    if (!this.pack) return;
    this.playedIndices.clear();
    // Mark cues strictly before the seek target as already passed
    for (const cue of this.pack.cues) {
      if (cue.endMs < currentTimeMs - 400) {
        this.playedIndices.add(cue.index);
      }
    }
  }

  /**
   * Returns the next unrendered cue within [currentTimeMs - 300, currentTimeMs + lookAheadMs]
   * so background workers always pre-render ahead of the playhead.
   */
  pickNextCueToRender(currentTimeMs: number): TimedSentenceCue | null {
    if (!this.pack) return null;
    const windowStart = Math.max(0, currentTimeMs - 300);
    const windowEnd = currentTimeMs + this.lookAheadMs;

    for (const cue of this.pack.cues) {
      if (cue.endMs < windowStart) continue;
      if (cue.startMs > windowEnd) break;
      if (
        (!this.rendered.has(cue.index) || this.outdatedIndices.has(cue.index)) &&
        !this.inFlightIndices.has(cue.index) &&
        !this.playedIndices.has(cue.index) &&
        !this.skippedIndices.has(cue.index)
      ) {
        return cue;
      }
    }
    return null;
  }

  markInFlight(index: number): void {
    this.inFlightIndices.add(index);
  }

  unmarkInFlight(index: number): void {
    this.inFlightIndices.delete(index);
  }

  /**
   * Records that a cue could not be rendered. The first failure allows one retry;
   * the second skips the cue for good so it can never block the buffer or loop.
   * Returns true once the cue is skipped.
   */
  markFailed(index: number): boolean {
    this.inFlightIndices.delete(index);
    const attempts = (this.failedAttempts.get(index) ?? 0) + 1;
    this.failedAttempts.set(index, attempts);
    if (attempts < MAX_RENDER_ATTEMPTS) return false;
    this.skippedIndices.add(index);
    return true;
  }

  /**
   * Finds a translated line that starts soon and still has no clip in one of the voices
   * at the current speed. The nearest line comes first.
   */
  pickNextClip(
    currentTimeMs: number,
    windowMs: number,
    voiceIds: string[],
    baseRate: number
  ): { item: RenderedLookAheadCue; voiceId: string } | null {
    if (!this.pack) return null;
    for (const cue of this.pack.cues) {
      if (cue.endMs < currentTimeMs || this.playedIndices.has(cue.index)) continue;
      if (cue.startMs > currentTimeMs + windowMs) break;
      if (this.outdatedIndices.has(cue.index)) continue;
      const item = this.rendered.get(cue.index);
      const voiceId = voiceIds.find((id) => item && item.clips.get(id)?.baseRate !== baseRate);
      if (item && voiceId) return { item, voiceId };
    }
    return null;
  }

  /** Forgets the prepared lines, for example after a change of the language. */
  clearRendered(): void {
    this.rendered.clear();
    this.failedAttempts.clear();
    this.skippedIndices.clear();
    this.outdatedIndices.clear();
  }

  /** Prepares all lines again. Until then the old version of a line can still be spoken. */
  markOutdated(): void {
    this.failedAttempts.clear();
    this.skippedIndices.clear();
    this.outdatedIndices = new Set(this.rendered.keys());
  }

  /** Cues whose time passed before their audio was ready, since the counter was last read. */
  takeMissedCount(): number {
    const count = this.missed;
    this.missed = 0;
    return count;
  }

  storeRendered(item: RenderedLookAheadCue): void {
    this.inFlightIndices.delete(item.cue.index);
    this.failedAttempts.delete(item.cue.index);
    this.outdatedIndices.delete(item.cue.index);
    this.rendered.set(item.cue.index, item);

    // Evict oldest played entries beyond maxCachedClips to keep RAM bounded
    if (this.rendered.size > this.maxCachedClips) {
      for (const key of this.rendered.keys()) {
        if (this.playedIndices.has(key)) {
          this.rendered.delete(key);
          if (this.rendered.size <= this.maxCachedClips) break;
        }
      }
    }
  }

  /**
   * Returns how many seconds of rendered dub cues are buffered ahead of currentTimeMs.
   */
  getBufferedAheadMs(currentTimeMs: number): number {
    if (!this.pack) return 0;
    let furthestEnd = currentTimeMs;
    for (const cue of this.pack.cues) {
      if (cue.endMs < currentTimeMs || this.skippedIndices.has(cue.index)) continue;
      if (this.rendered.has(cue.index)) {
        furthestEnd = Math.max(furthestEnd, cue.endMs);
      } else {
        break;
      }
    }
    return Math.max(0, furthestEnd - currentTimeMs);
  }

  /**
   * Returns true once at least the next 2 cues (or all remaining cues) are pre-rendered,
   * so the video can begin playing smoothly with zero wait.
   */
  hasInitialBufferReady(currentTimeMs: number, minReadyCues = 2): boolean {
    if (!this.pack) return false;
    let upcoming = 0;
    let ready = 0;
    for (const cue of this.pack.cues) {
      if (cue.endMs < currentTimeMs - 300) continue;
      upcoming++;
      if (this.rendered.has(cue.index) || this.skippedIndices.has(cue.index)) ready++;
      if (upcoming >= minReadyCues) break;
    }
    return upcoming > 0 && ready >= Math.min(minReadyCues, upcoming);
  }

  /**
   * Picks a ready cue whose timestamp matches currentTimeMs for immediate zero-lag playback.
   */
  popDueCue(currentTimeMs: number): RenderedLookAheadCue | null {
    const cue = this.findDueCue(currentTimeMs);
    const item = cue && this.rendered.get(cue.index);
    if (!item) return null;
    this.playedIndices.add(cue.index);
    return item;
  }

  /** Whether a line is spoken now or starts within the given time. */
  hasLineWithin(currentTimeMs: number, windowMs: number, onlyPrepared = false): boolean {
    const next = this.pack?.cues.find(
      ({ index, endMs }) => endMs > currentTimeMs && !this.skippedIndices.has(index)
    );
    return (
      next !== undefined &&
      next.startMs <= currentTimeMs + windowMs &&
      (!onlyPrepared || this.rendered.has(next.index))
    );
  }

  isReady(cue: TimedSentenceCue): boolean {
    return this.rendered.has(cue.index);
  }

  /** The line that starts now, whether its dub is ready or not. */
  findDueCue(currentTimeMs: number): TimedSentenceCue | null {
    if (!this.pack) return null;
    for (const cue of this.pack.cues) {
      if (this.playedIndices.has(cue.index) || this.skippedIndices.has(cue.index)) continue;
      // Skip stale cues that ended more than 1.8s ago
      if (cue.endMs < currentTimeMs - 1800) {
        this.playedIndices.add(cue.index);
        this.missed += 1;
        continue;
      }
      // Cue is due within 180ms lead window
      return cue.startMs <= currentTimeMs + 180 ? cue : null;
    }
    return null;
  }
}
