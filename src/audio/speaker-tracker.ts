/** Below this similarity, the first second of a line belongs to somebody new. */
const NEW_VOICE_SIMILARITY = 0.25;
/** A print below this similarity is different enough to keep immediately. */
const NEW_SPEAKER_SIMILARITY = 0.35;
/** When the user expects another speaker, confirm an uncertain match with a second line. */
const CONFIDENT_MATCH = 0.55;
/** Somebody heard once and not again for this many lines was laughter, music or a mistake. */
const FORGET_AFTER_LINES = 10;

interface VoicePrint {
  sum: Float32Array;
  lines: number;
}

export interface TrackedSpeaker {
  id: number;
  /** One person can have several voice prints after two entries were merged. */
  prints: VoicePrint[];
  lines: number;
  lastLine: number;
}

function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function similarity(a: Float32Array, b: Float32Array): number {
  const scale = Math.sqrt(dot(a, a) * dot(b, b));
  return scale > 0 ? dot(a, b) / scale : 0;
}

/**
 * Tells the people in a video apart by the voice prints of their lines, while it plays.
 * `find` only answers who is speaking. `learn` also remembers what it heard.
 */
export class SpeakerTracker {
  private list: TrackedSpeaker[] = [];
  private nextId = 1;
  private heardLines = 0;
  private limit: number;
  private fixedCount = false;
  private possible: { unit: Float32Array; line: number } | null = null;

  constructor(limit: number) {
    this.limit = limit;
  }

  get speakers(): readonly TrackedSpeaker[] {
    return this.list;
  }

  reset(): void {
    this.list = [];
    this.nextId = 1;
    this.heardLines = 0;
    this.possible = null;
  }

  /** The most similar speaker, or null when it sounds like somebody new. */
  find(print: Float32Array): TrackedSpeaker | null {
    return this.match(print, NEW_VOICE_SIMILARITY);
  }

  learn(print: Float32Array): TrackedSpeaker {
    const length = Math.sqrt(dot(print, print)) || 1;
    const unit = print.map((value) => value / length);
    this.heardLines += 1;
    this.list = this.list.filter(
      ({ lines, lastLine }) => lines > 1 || this.heardLines - lastLine <= FORGET_AFTER_LINES
    );
    if (this.possible && this.heardLines - this.possible.line > FORGET_AFTER_LINES) {
      this.possible = null;
    }
    let speaker = this.match(unit, NEW_SPEAKER_SIMILARITY);
    if (this.fixedCount && this.list.length < this.limit && !this.match(unit, CONFIDENT_MATCH)) {
      // Do not blend an ambiguous voice into the known one. Two similar lines
      // can establish a separate speaker, but a single noisy line cannot.
      if (this.possible && similarity(this.possible.unit, unit) >= CONFIDENT_MATCH) {
        speaker = this.addSpeaker(this.possible.unit);
        this.possible = null;
      } else if (speaker) {
        this.possible = { unit, line: this.heardLines };
        return speaker;
      }
    }
    if (speaker) {
      const closest = speaker.prints.reduce((best, entry) =>
        similarity(entry.sum, unit) > similarity(best.sum, unit) ? entry : best
      );
      for (let i = 0; i < unit.length; i++) closest.sum[i] += unit[i];
      closest.lines += 1;
      speaker.lines += 1;
      speaker.lastLine = this.heardLines;
      return speaker;
    }
    return this.addSpeaker(unit);
  }

  private addSpeaker(unit: Float32Array): TrackedSpeaker {
    const speaker = {
      id: this.nextId++, prints: [{ sum: unit, lines: 1 }], lines: 1, lastLine: this.heardLines,
    };
    this.list.push(speaker);
    if (this.list.length === this.limit) this.possible = null;
    return speaker;
  }

  /** Two entries are the same person. The one with the lower number stays. */
  merge(a: number, b: number): boolean {
    const keep = this.list.find(({ id }) => id === Math.min(a, b));
    const drop = this.list.find(({ id }) => id === Math.max(a, b));
    if (!keep || !drop || keep === drop) return false;
    this.possible = null;
    keep.prints.push(...drop.prints);
    keep.lines += drop.lines;
    keep.lastLine = Math.max(keep.lastLine, drop.lastLine);
    this.list = this.list.filter((speaker) => speaker !== drop);
    return true;
  }

  /** Joins the most similar speakers until no more than `limit` are left. */
  setLimit(limit: number, fixedCount = false): void {
    if (this.limit !== limit || this.fixedCount !== fixedCount) this.possible = null;
    this.fixedCount = fixedCount;
    this.limit = limit;
    while (this.list.length > limit) {
      let closest: [number, number] = [this.list[0].id, this.list[1].id];
      let best = -Infinity;
      this.list.forEach((a, i) => {
        for (const b of this.list.slice(i + 1)) {
          const score = Math.max(
            ...a.prints.flatMap((x) => b.prints.map((y) => similarity(x.sum, y.sum)))
          );
          if (score > best) {
            best = score;
            closest = [a.id, b.id];
          }
        }
      });
      this.merge(...closest);
    }
  }

  private match(print: Float32Array, minimum: number): TrackedSpeaker | null {
    let found: TrackedSpeaker | null = null;
    let best = -Infinity;
    for (const speaker of this.list) {
      for (const entry of speaker.prints) {
        const score = similarity(entry.sum, print);
        if (score > best) {
          best = score;
          found = speaker;
        }
      }
    }
    return best < minimum && this.list.length < this.limit ? null : found;
  }
}
