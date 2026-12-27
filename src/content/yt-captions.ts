/**
 * Deduplicates YouTube's rolling live caption segments without looping
 * when YouTube drops an older top line.
 */
export class YouTubeCaptionDeduplicator {
  private recentEmitted: string[] = [];
  private pendingText = '';
  private lastChangedAt = 0;

  private isDuplicate(candidate: string): boolean {
    const norm = candidate.toLowerCase();
    return this.recentEmitted.some(
      (prev) => prev === norm || prev.includes(norm) || norm.includes(prev)
    );
  }

  private remember(phrase: string): void {
    this.recentEmitted.push(phrase.toLowerCase());
    if (this.recentEmitted.length > 8) {
      this.recentEmitted.shift();
    }
  }

  feed(rawVisibleText: string, nowMs = Date.now(), settleMs = 1100): string | null {
    const clean = rawVisibleText.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 4) return null;

    // Strip any prefix we already spoke recently
    let candidate = clean;
    for (const prev of this.recentEmitted) {
      if (candidate.toLowerCase().startsWith(prev)) {
        candidate = candidate.slice(prev.length).trim();
      }
    }

    if (!candidate || candidate.length < 4 || this.isDuplicate(candidate)) {
      return null;
    }

    if (/[.!?؟]$/.test(candidate) && candidate.split(/\s+/).length >= 3) {
      this.remember(candidate);
      this.pendingText = '';
      this.lastChangedAt = nowMs;
      return candidate;
    }

    if (candidate !== this.pendingText) {
      this.pendingText = candidate;
      this.lastChangedAt = nowMs;
      return null;
    }

    if (nowMs - this.lastChangedAt >= settleMs && candidate.split(/\s+/).length >= 3) {
      this.remember(candidate);
      this.pendingText = '';
      return candidate;
    }

    return null;
  }

  reset(): void {
    this.recentEmitted = [];
    this.pendingText = '';
    this.lastChangedAt = 0;
  }
}
