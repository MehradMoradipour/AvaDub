import type { TimedSentenceCue, VideoContextPack } from '../../shared/captions/transcript';

export interface DubClip {
  /** Empty when the voice of the system speaks the line. */
  wavBuffer: ArrayBuffer | null;
  effectiveRate: number;
  /** The speed that was asked for. The clip is made again when this changes. */
  baseRate: number;
  /** A failed replacement must not keep the render loop busy or change the old clip's speed. */
  failedRate?: number;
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
const RENDER_GRACE_MS = 300;
const PLAYBACK_GRACE_MS = 1800;
/** Keep distant lines in the background when starting or catching up. */
export const SAFE_BUFFER_MS = 12000;

function sameCue(a: TimedSentenceCue, b: TimedSentenceCue | undefined): boolean {
  return !!b && a.index === b.index && a.startMs === b.startMs && a.endMs === b.endMs &&
    a.text === b.text && !!a.newSpeaker === !!b.newSpeaker;
}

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
  private consecutiveErrors = 0;
  private retryAt = 0;
  private skippedIndices = new Set<number>();
  /** Prepared lines that the current settings would translate in another way. */
  private outdatedIndices = new Set<number>();
  private missed = 0;
  private readonly lookAheadMs: number;
  private readonly maxCachedClips: number;

  constructor(options?: { lookAheadMs?: number; maxCachedClips?: number }) {
    this.lookAheadMs = options?.lookAheadMs ?? 45000;
    this.maxCachedClips = Math.max(1, options?.maxCachedClips ?? 60);
  }

  setPack(pack: VideoContextPack): void {
    this.clear();
    this.pack = pack;
  }

  /** Keep completed work on an updated track. A new pack identity cancels pending renders. */
  updatePack(pack: VideoContextPack, nowMs: number): 'same' | 'refresh' | 'replace' {
    const old = this.pack;
    if (!old || old.videoId !== pack.videoId || old.lang !== pack.lang) {
      this.setPack(pack);
      this.handleSeek(nowMs);
      return 'replace';
    }

    const sameContext = old.title === pack.title && old.glossary.length === pack.glossary.length &&
      old.glossary.every((term, i) => term === pack.glossary[i]);
    let changed = old.cues.length !== pack.cues.length;
    let interrupt = false;
    for (const cue of old.cues) {
      const { index } = cue;
      if (sameContext && sameCue(cue, pack.cues[index])) continue;
      changed = true;
      if (this.playedIndices.delete(index) && cue.endMs >= nowMs - 400) interrupt = true;
      this.rendered.delete(index);
      this.outdatedIndices.delete(index);
      this.skippedIndices.delete(index);
      this.failedAttempts.delete(index);
    }
    if (!changed) return 'same';
    this.pack = pack;
    this.inFlightIndices.clear();
    this.markPastCues(nowMs);
    return interrupt ? 'replace' : 'refresh';
  }

  clear(): void {
    this.pack = null;
    this.rendered.clear();
    this.playedIndices.clear();
    this.inFlightIndices.clear();
    this.resumeRendering();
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
    this.playedIndices.clear();
    this.markPastCues(currentTimeMs);
  }

  private markPastCues(currentTimeMs: number): void {
    if (!this.pack) return;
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
    if (!this.pack || this.waitingToRetry) return null;
    const windowStart = Math.max(0, currentTimeMs - RENDER_GRACE_MS);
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
        // A dense window may already be full of nearer, unplayed cues.
        // Do not repeatedly render a line that would immediately evict itself.
        if (this.rendered.size >= this.maxCachedClips && !this.rendered.has(cue.index) &&
            this.evictionCandidate(cue.index) === cue.index) return null;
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

  get waitingToRetry(): boolean {
    return Date.now() < this.retryAt;
  }

  resumeRendering(): void {
    this.consecutiveErrors = 0;
    this.retryAt = 0;
  }

  /** A rejected key or model will fail for every cue until the settings change. */
  suspendRendering(index: number): void {
    this.inFlightIndices.delete(index);
    this.retryAt = Infinity;
  }

  markSkipped(index: number): void {
    this.inFlightIndices.delete(index);
    this.skippedIndices.add(index);
  }

  /** Retry a cue once. Pace consecutive errors across cues too, so advancing
   * the playhead cannot bypass backoff while a service is unavailable. */
  markFailed(index: number, retryAfterMs = 0): boolean {
    this.inFlightIndices.delete(index);
    const delay = Math.min(30000, 1000 * 2 ** this.consecutiveErrors++);
    this.retryAt = Date.now() + Math.max(retryAfterMs, delay * (0.5 + 0.5 * Math.random()));
    const attempts = (this.failedAttempts.get(index) ?? 0) + 1;
    this.failedAttempts.set(index, attempts);
    if (attempts < MAX_RENDER_ATTEMPTS) return false;
    this.markSkipped(index);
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
      const voiceId = voiceIds.find((id) => {
        const clip = item?.clips.get(id);
        return clip?.baseRate !== baseRate && clip?.failedRate !== baseRate;
      });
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

  /** Prefer played clips. After rewinding, every cached cue may be in the future. */
  private evictionCandidate(incoming: number): number {
    let furthest = incoming;
    for (const index of this.rendered.keys()) {
      if (this.playedIndices.has(index)) return index;
      furthest = Math.max(furthest, index);
    }
    return furthest;
  }

  storeRendered(item: RenderedLookAheadCue): void {
    this.resumeRendering();
    this.inFlightIndices.delete(item.cue.index);
    this.failedAttempts.delete(item.cue.index);
    this.outdatedIndices.delete(item.cue.index);
    this.rendered.set(item.cue.index, item);

    if (this.rendered.size > this.maxCachedClips) {
      const evicted = this.evictionCandidate(item.cue.index);
      this.rendered.delete(evicted);
      this.outdatedIndices.delete(evicted);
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

  /** Wait for the first line and nearby cues. Longer pauses give the renderer time to catch up. */
  hasInitialBufferReady(currentTimeMs: number, minReadyCues = 2, playbackRate = 1): boolean {
    if (!this.pack) return false;
    const horizon = currentTimeMs + Math.min(this.lookAheadMs, SAFE_BUFFER_MS * playbackRate);
    const limit = Math.min(minReadyCues, this.maxCachedClips);
    let upcoming = 0;
    for (const cue of this.pack.cues) {
      if (cue.endMs < currentTimeMs - RENDER_GRACE_MS) continue;
      if (upcoming > 0 && cue.startMs > horizon) break;
      if (!this.rendered.has(cue.index) && !this.skippedIndices.has(cue.index)) return false;
      if (++upcoming >= limit) break;
    }
    return upcoming > 0;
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
      // Only a cached or in-flight line can still play after the render window closes.
      const canFinish = this.rendered.has(cue.index) || this.inFlightIndices.has(cue.index);
      const grace = canFinish ? PLAYBACK_GRACE_MS : RENDER_GRACE_MS;
      if (cue.endMs < currentTimeMs - grace) {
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
