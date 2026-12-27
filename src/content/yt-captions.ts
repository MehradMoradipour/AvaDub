/**
 * Deduplicates YouTube's rolling live caption segments so we only emit
 * fresh, stable phrases to the translator & Persian TTS engine.
 */
export class YouTubeCaptionDeduplicator {
  private lastEmitted = '';
  private pendingText = '';
  private lastChangedAt = 0;

  /**
   * Feeds the current visible YouTube caption text.
   * Returns a phrase ready to translate/dub, or null if still accumulating.
   */
  feed(rawVisibleText: string, nowMs = Date.now(), settleMs = 900): string | null {
    const clean = rawVisibleText.replace(/\s+/g, ' ').trim();
    if (!clean || clean === this.lastEmitted) {
      return null;
    }

    // Extract only the novel tail if YouTube appended to what we already spoke
    let candidate = clean;
    if (this.lastEmitted && clean.startsWith(this.lastEmitted)) {
      candidate = clean.slice(this.lastEmitted.length).trim();
    }
    if (!candidate || candidate.length < 4) {
      return null;
    }

    // Immediate emit on sentence-ending punctuation with sufficient length
    if (/[.!?؟]$/.test(candidate) && candidate.split(/\s+/).length >= 3) {
      this.lastEmitted = clean;
      this.pendingText = '';
      this.lastChangedAt = nowMs;
      return candidate;
    }

    if (candidate !== this.pendingText) {
      // If text jumped completely to a new caption line, flush previous pending phrase
      const prev = this.pendingText;
      const jumped =
        prev.length >= 8 &&
        !candidate.startsWith(prev) &&
        !prev.startsWith(candidate);
      this.pendingText = candidate;
      this.lastChangedAt = nowMs;
      if (jumped) {
        this.lastEmitted = prev;
        return prev;
      }
      return null;
    }

    // Emit once the phrase has stayed stable for settleMs
    if (nowMs - this.lastChangedAt >= settleMs && candidate.split(/\s+/).length >= 3) {
      this.lastEmitted = clean;
      this.pendingText = '';
      return candidate;
    }

    return null;
  }

  reset(): void {
    this.lastEmitted = '';
    this.pendingText = '';
    this.lastChangedAt = 0;
  }
}
