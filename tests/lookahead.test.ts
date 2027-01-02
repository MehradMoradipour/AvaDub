import { afterEach, describe, expect, it, vi } from 'vitest';
import { type DubClip, LookAheadScheduler } from '../src/offscreen/dub/lookahead-scheduler';
import {
  extractVideoGlossary,
  mergeIntoFullSentences,
  parseYoutubeJson3,
} from '../src/shared/captions/transcript';

const clip = (baseRate = 1): DubClip => ({
  wavBuffer: new ArrayBuffer(100),
  effectiveRate: 1,
  baseRate,
});

function captions(starts: number[], maxCachedClips = 60) {
  const scheduler = new LookAheadScheduler({ maxCachedClips });
  const cues = starts.map((startMs, index) => ({
    index, startMs, endMs: startMs + 1500, text: `Line ${index}`,
  }));
  scheduler.setPack({ videoId: 'v', title: 'Test', lang: 'en', glossary: [], cues });
  const store = (index: number) => scheduler.storeRendered({
    cue: cues[index], spokenText: 'x', translatedText: 'x',
    clips: new Map([['voice', clip()]]), latencyMs: 1,
  });
  return { scheduler, cues, store };
}

describe('Look-ahead timing and cache limits', () => {
  it('starts on the first prepared line when the next one is much later', () => {
    const { scheduler, store } = captions([0, 28000, 40500]);
    expect(scheduler.hasInitialBufferReady(0, 3)).toBe(false);
    store(0);
    expect(scheduler.hasInitialBufferReady(0, 3)).toBe(true);
    expect(scheduler.pickNextCueToRender(0)?.index).toBe(1);
    expect(scheduler.hasInitialBufferReady(27000, 3)).toBe(false);
  });

  it('still buffers nearby lines and waits for the first line after a long intro', () => {
    const { scheduler, store } = captions([15000, 17000, 20000]);
    expect(scheduler.hasInitialBufferReady(0, 3)).toBe(false);
    store(0);
    store(1);
    expect(scheduler.hasInitialBufferReady(15000, 3)).toBe(false);
    store(2);
    expect(scheduler.hasInitialBufferReady(15000, 3)).toBe(true);
  });

  it('uses playback time when deciding whether another line can wait', () => {
    const { scheduler, store } = captions([0, 17000]);
    store(0);
    expect(scheduler.hasInitialBufferReady(0, 2, 1)).toBe(true);
    expect(scheduler.hasInitialBufferReady(0, 2, 2)).toBe(false);
    store(1);
    expect(scheduler.hasInitialBufferReady(0, 2, 2)).toBe(true);
  });

  it('does not hold a ready line behind a cue that can no longer be prepared', () => {
    const { scheduler, store } = captions([0, 2000]);
    store(1);
    expect(scheduler.pickNextCueToRender(2000)).toBeNull();
    expect(scheduler.popDueCue(2000)?.cue.index).toBe(1);
    expect(scheduler.takeMissedCount()).toBe(1);
    expect(scheduler.popDueCue(2010)).toBeNull();
    expect(scheduler.takeMissedCount()).toBe(0);
  });

  it('preserves the grace period for a slow render and a playable clip', () => {
    const { scheduler, store } = captions([0, 2000]);
    scheduler.markInFlight(0);
    store(1);
    expect(scheduler.popDueCue(2000)).toBeNull();
    store(0);
    expect(scheduler.popDueCue(2100)?.cue.index).toBe(0);
    expect(scheduler.takeMissedCount()).toBe(0);
  });

  it('evicts the most distant future work on rewind without a render loop', () => {
    const { scheduler, cues, store } = captions([0, 2000, 4000, 6000, 8000], 2);
    scheduler.handleSeek(6000);
    store(3);
    store(4);
    scheduler.handleSeek(0);
    store(0);
    store(1);
    expect(cues.filter(cue => scheduler.isReady(cue))).toEqual(cues.slice(0, 2));
    expect(scheduler.pickNextCueToRender(0)).toBeNull();
    expect(scheduler.hasInitialBufferReady(0, 3)).toBe(true);
    expect(scheduler.popDueCue(0)?.cue.index).toBe(0);
    expect(scheduler.pickNextCueToRender(100)).toEqual(cues[2]);
    store(2);
    expect(cues.filter(cue => scheduler.isReady(cue))).toEqual(cues.slice(1, 3));
    scheduler.markOutdated();
    expect(scheduler.pickNextCueToRender(100)).toEqual(cues[1]);
  });
});

describe('YouTube transcript parser, sentence merger, glossary & look-ahead scheduler', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ignores malformed JSON3 events and segments', () => {
    expect(parseYoutubeJson3('null')).toEqual([]);
    expect(parseYoutubeJson3(JSON.stringify({ events: [
      null, { tStartMs: 12, segs: [null, { utf8: {} }] },
      { tStartMs: 20, dDurationMs: 'oops', segs: [{ utf8: 'bad time' }] },
    ] }))).toEqual([]);
  });

  it('parses YouTube json3 and strips music/noise events', () => {
    const sampleJson = JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 1200, segs: [{ utf8: '[Music]' }] },
        { tStartMs: 1500, dDurationMs: 1800, segs: [{ utf8: 'Welcome to ' }, { utf8: 'AvaDub.' }] },
        { tStartMs: 3500, dDurationMs: 1900, segs: [{ utf8: 'Today we build a Shopify store.' }] },
      ],
    });
    const raw = parseYoutubeJson3(sampleJson);
    expect(raw.length).toBe(2);
    expect(raw[0].text).toBe('Welcome to AvaDub.');
    expect(raw[1].startMs).toBe(3500);
  });

  it('merges punctuation-less auto-captions using timing pauses and clause limits', () => {
    const raw = [
      { startMs: 0, endMs: 1100, text: 'today we are going' },
      { startMs: 1150, endMs: 2400, text: 'to build a shopify store' },
      // 900ms silence gap -> should split cleanly into sentence #2!
      { startMs: 3300, endMs: 4500, text: 'first click the button below' },
      { startMs: 4550, endMs: 5600, text: 'and sign in with claude' },
    ];
    const merged = mergeIntoFullSentences(raw);
    expect(merged.length).toBe(2);
    expect(merged[0].text).toBe('today we are going to build a shopify store');
    expect(merged[1].text).toBe('first click the button below and sign in with claude');
    expect(merged[0].endMs).toBeLessThan(merged[1].startMs);
  });

  it('extracts proper brand & tech glossary terms from title and cues', () => {
    const cues = [
      { index: 0, startMs: 0, endMs: 2500, text: 'Welcome back, today we use Shopify and Claude AI.' },
      { index: 1, startMs: 2600, endMs: 5000, text: 'Open Shopify dashboard and connect Stripe.' },
    ];
    const glossary = extractVideoGlossary(
      'How to Build a Shopify Store in 2027 (using Claude AI)',
      cues
    );
    expect(glossary).toContain('Shopify');
    expect(glossary.some((t) => t.includes('Claude'))).toBe(true);
    expect(glossary).not.toContain('How');
    expect(glossary).not.toContain('Build');
  });

  it('pre-buffers 45s ahead, pops exact-timestamp cues, and preserves RAM cache on rewind', () => {
    const scheduler = new LookAheadScheduler({ lookAheadMs: 45000, maxCachedClips: 10 });
    const cues = [
      { index: 0, startMs: 0, endMs: 3000, text: 'Sentence one.' },
      { index: 1, startMs: 3200, endMs: 6000, text: 'Sentence two.' },
      { index: 2, startMs: 6200, endMs: 9000, text: 'Sentence three.' },
      { index: 3, startMs: 90000, endMs: 93000, text: 'Far future sentence.' },
    ];
    scheduler.setPack({ videoId: 'abc', title: 'Test', lang: 'en', glossary: [], cues });

    expect(scheduler.hasInitialBufferReady(0, 2)).toBe(false);
    expect(scheduler.pickNextCueToRender(0)?.index).toBe(0);

    scheduler.storeRendered({
      cue: cues[0],
      spokenText: 'جمله اول.',
      translatedText: 'جمله اول.',
      clips: new Map([['a', clip()]]),
      latencyMs: 500,
    });
    scheduler.storeRendered({
      cue: cues[1],
      spokenText: 'جمله دوم.',
      translatedText: 'جمله دوم.',
      clips: new Map([['a', clip()]]),
      latencyMs: 500,
    });

    expect(scheduler.hasInitialBufferReady(0, 2)).toBe(true);
    expect(scheduler.getBufferedAheadMs(0)).toBe(6000);
    // Cue #3 (at 90s) is outside the 45s window from t=0
    expect(scheduler.pickNextCueToRender(0)?.index).toBe(2);

    // Due at t=0 -> pops cue 0
    const due0 = scheduler.popDueCue(100);
    expect(due0?.cue.index).toBe(0);

    // Rewind back to t=0 -> cue 0 is still cached in RAM and replays instantly!
    scheduler.handleSeek(0);
    expect(scheduler.popDueCue(0)?.cue.index).toBe(0);
  });

  it('refreshes changed speaker, timing and translation context without bypassing backoff', () => {
    const scheduler = new LookAheadScheduler();
    const cue = { index: 0, text: 'Hello', startMs: 0, endMs: 3000 };
    const pack = { videoId: 'v', title: 'Video', lang: 'en', glossary: ['Alice'], cues: [cue] };
    scheduler.setPack(pack);
    scheduler.markInFlight(0);
    expect(scheduler.updatePack(structuredClone(pack), 0)).toBe('same');
    expect(scheduler.getPack()).toBe(pack);
    expect(scheduler.pickNextCueToRender(0)).toBeNull();
    const timing = { ...pack, cues: [{ ...cue, endMs: 2900 }] };
    expect(scheduler.updatePack(timing, 0)).toBe('refresh');
    expect(scheduler.pickNextCueToRender(0)).toEqual(timing.cues[0]);
    scheduler.markSkipped(0);
    const speaker = { ...pack, cues: [{ ...timing.cues[0], newSpeaker: true }] };
    expect(scheduler.updatePack(speaker, 0)).toBe('refresh');
    expect(scheduler.pickNextCueToRender(0)?.newSpeaker).toBe(true);
    scheduler.markFailed(0, 10000);
    const glossary = { ...speaker, glossary: ['Bob'] };
    expect(scheduler.updatePack(glossary, 0)).toBe('refresh');
    expect(scheduler.updatePack({ ...glossary, title: 'Updated' }, 0)).toBe('refresh');
    expect(scheduler.waitingToRetry).toBe(true);
    expect(scheduler.updatePack({ ...pack, videoId: 'other' }, 0)).toBe('replace');
    expect(scheduler.waitingToRetry).toBe(false);
  });

  it('prepares all lines again after a change, but keeps the old ones until then', () => {
    const scheduler = new LookAheadScheduler();
    const cues = [0, 1].map((index) => ({
      index,
      startMs: index * 3000,
      endMs: index * 3000 + 2800,
      text: `Line ${index}`,
    }));
    const store = (index: number, translatedText: string) =>
      scheduler.storeRendered({
        cue: cues[index],
        spokenText: translatedText,
        translatedText,
        clips: new Map(),
        latencyMs: 1,
      });
    scheduler.setPack({ videoId: 'abc', title: 'Test', lang: 'en', glossary: [], cues });
    store(0, 'old 0');
    store(1, 'old 1');
    expect(scheduler.pickNextCueToRender(0)).toBeNull();

    scheduler.markOutdated();
    expect(scheduler.pickNextCueToRender(0)?.index).toBe(0);
    store(0, 'new 0');
    expect(scheduler.pickNextCueToRender(0)?.index).toBe(1);
    expect(scheduler.popDueCue(100)?.translatedText).toBe('new 0');
    // Line 1 was not ready again in time
    expect(scheduler.popDueCue(3100)?.translatedText).toBe('old 1');
  });

  it('retries a failed line once, then skips it so the dub continues', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const scheduler = new LookAheadScheduler();
    const cues = [0, 1, 2].map((index) => ({
      index,
      startMs: index * 3000,
      endMs: index * 3000 + 2800,
      text: `Line ${index}`,
    }));
    const rendered = (index: number) => ({
      cue: cues[index],
      spokenText: 'x',
      translatedText: 'x',
      clips: new Map(),
      latencyMs: 1,
    });
    scheduler.setPack({ videoId: 'abc', title: 'Test', lang: 'en', glossary: [], cues });

    expect(scheduler.markFailed(0)).toBe(false);
    vi.advanceTimersByTime(499);
    expect(scheduler.pickNextCueToRender(0)).toBeNull();
    vi.advanceTimersByTime(1);
    expect(scheduler.pickNextCueToRender(0)?.index).toBe(0);
    expect(scheduler.markFailed(0)).toBe(true);
    vi.advanceTimersByTime(999);
    expect(scheduler.pickNextCueToRender(0)).toBeNull();
    vi.advanceTimersByTime(1);
    expect(scheduler.pickNextCueToRender(0)?.index).toBe(1);

    scheduler.storeRendered(rendered(1));
    expect(scheduler.hasInitialBufferReady(0, 2)).toBe(true);
    expect(scheduler.getBufferedAheadMs(0)).toBe(5800);
    expect(scheduler.popDueCue(3000)?.cue.index).toBe(1);
    // The skipped line is not counted as late, line 2 is
    expect(scheduler.popDueCue(20000)).toBeNull();
    expect(scheduler.takeMissedCount()).toBe(1);
    expect(scheduler.takeMissedCount()).toBe(0);
  });

  it('finds the next line that still needs a clip in another voice or at a new speed', () => {
    const scheduler = new LookAheadScheduler();
    const cues = [0, 1, 2].map((index) => ({
      index,
      startMs: index * 10000,
      endMs: index * 10000 + 3000,
      text: `Line ${index}`,
    }));
    scheduler.setPack({ videoId: 'abc', title: 'Test', lang: 'en', glossary: [], cues });
    for (const cue of cues) {
      scheduler.storeRendered({
        cue,
        spokenText: 'x',
        translatedText: 'x',
        clips: new Map([['woman', clip()]]),
        latencyMs: 1,
      });
    }
    const next = (now: number, voices: string[], rate = 1) => {
      const found = scheduler.pickNextClip(now, 15000, voices, rate);
      return found && [found.item.cue.index, found.voiceId];
    };

    expect(next(0, ['woman'])).toBeNull();
    expect(next(0, ['woman', 'man'])).toEqual([0, 'man']);
    expect(next(0, ['woman'], 1.25)).toEqual([0, 'woman']);

    // The first line plays already, and the third one is too far away
    scheduler.popDueCue(0)?.clips.set('man', clip());
    expect(next(0, ['woman', 'man'])).toEqual([1, 'man']);
    scheduler.popDueCue(10000);
    expect(next(4000, ['woman', 'man'])).toBeNull();
    expect(next(6000, ['woman', 'man'])).toEqual([2, 'man']);
  });

  it('starts a new line where the captions mark another speaker', () => {
    const cues = mergeIntoFullSentences([
      { startMs: 0, endMs: 2000, text: '>> So how did you start?' },
      { startMs: 2000, endMs: 6000, text: 'I was a baker >> Really?' },
      { startMs: 6000, endMs: 8000, text: 'for how long' },
    ]);
    expect(cues.map(({ text, newSpeaker }) => [text, Boolean(newSpeaker)])).toEqual([
      ['So how did you start?', true],
      ['I was a baker', false],
      ['Really? for how long', true],
    ]);
  });
});
