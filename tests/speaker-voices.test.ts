import { describe, expect, it } from 'vitest';
import { AudioHistory } from '../src/audio/audio-history';
import { computeSpeakerFeatures, MEL_BINS } from '../src/audio/speaker-features';
import { SpeakerTracker } from '../src/audio/speaker-tracker';
import { getWavDurationMs, pcmToWavBuffer } from '../src/audio/wav';
import { VoiceDirector } from '../src/offscreen/voices/voice-director';
import { getVoicePool, pickSubstitute, pickVoice } from '../src/shared/models/speaker-voices';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

/** Voice prints of three clearly different people. */
const [ANNA, BEN, CARL] = [0, 1, 2].map((axis) =>
  Float32Array.from({ length: 8 }, (_, i) => (i === axis ? 1 : 0.05))
);
/** As far from Ben as another recording of the same person can be. */
const BEN_ON_THE_PHONE = Float32Array.from([0, 0.1, 0, 0, 1, 0, 0, 0]);

function speak(pitchHz: number, seconds = 2): Float32Array {
  return Float32Array.from({ length: seconds * 16000 }, (_, i) => {
    const phase = (2 * Math.PI * pitchHz * i) / 16000;
    return 0.3 * Math.sin(phase) + 0.15 * Math.sin(2 * phase);
  });
}

describe('Voice features', () => {
  it('gives the values the speaker model was trained with', () => {
    let seed = 1;
    const signal = Float32Array.from({ length: 32000 }, (_, i) => {
      seed = (seed * 16807) % 2147483647;
      return (
        0.1 * Math.sin((2 * Math.PI * 140 * i) / 16000) +
        0.05 * Math.sin((2 * Math.PI * 1200 * i) / 16000) * Math.sin(i / 900) +
        0.01 * (seed / 2147483647 - 0.5)
      );
    });
    const { data, frames } = computeSpeakerFeatures(signal);
    expect(frames).toBe(198);
    expect(data).toHaveLength(198 * MEL_BINS);
    // From the feature extractor of transformers.js for the same signal
    const expected = [
      1.0214, -3.2376, -1.6781, 1.0461, -0.6946, 0.2115, -0.4476, 0.021, 0.3764, 0.3658, 0.896,
      -0.6323, 0.506,
    ];
    expected.forEach((value, i) => expect(data[i * 1311]).toBeCloseTo(value, 3));
  });

  it('cuts a line out of the last seconds of sound by its time', () => {
    const history = new AudioHistory(2, 1000);
    for (let second = 1; second <= 3; second++) {
      const samples = Float32Array.from({ length: 1000 }, (_, i) => (second - 1) * 1000 + i);
      history.push(samples, second * 1000);
    }
    expect([...history.slice(1500, 1503)]).toEqual([1500, 1501, 1502]);
    expect(history.slice(0, 1200)[0]).toBe(1000);
    expect(history.slice(2900, 9000)).toHaveLength(100);
    history.clear();
    expect(history.slice(0, 9000)).toHaveLength(0);
  });

  it('knows how long a clip is', () => {
    expect(getWavDurationMs(pcmToWavBuffer(new Float32Array(11025), 22050))).toBe(500);
    expect(getWavDurationMs(new ArrayBuffer(400))).toBe(0);
  });
});

describe('Telling speakers apart', () => {
  it('recognizes people it heard before and notices new ones', () => {
    const tracker = new SpeakerTracker(3);
    const anna = tracker.learn(ANNA);
    expect(tracker.find(BEN)).toBeNull();
    const ben = tracker.learn(BEN);
    expect(ben.id).not.toBe(anna.id);
    expect(tracker.find(ANNA)?.id).toBe(anna.id);
    expect(tracker.find(BEN)?.id).toBe(ben.id);
  });

  it('never finds more people than the user said', () => {
    const tracker = new SpeakerTracker(3);
    [ANNA, BEN, CARL].forEach((print) => tracker.learn(print));
    expect(tracker.speakers).toHaveLength(3);
    tracker.setLimit(2);
    expect(tracker.speakers).toHaveLength(2);
    tracker.learn(CARL);
    expect(tracker.speakers).toHaveLength(2);
  });

  it('keeps both sounds of a person after the user joined two entries', () => {
    const tracker = new SpeakerTracker(3);
    const ben = tracker.learn(BEN);
    const phone = tracker.learn(BEN_ON_THE_PHONE);
    expect(phone.id).not.toBe(ben.id);
    expect(tracker.merge(phone.id, ben.id)).toBe(true);
    expect(tracker.find(BEN)?.id).toBe(ben.id);
    expect(tracker.find(BEN_ON_THE_PHONE)?.id).toBe(ben.id);
    expect(tracker.merge(ben.id, ben.id)).toBe(false);
  });

  it('forgets a sound that came only once', () => {
    const tracker = new SpeakerTracker(3);
    tracker.learn(CARL);
    for (let i = 0; i < 11; i++) tracker.learn(ANNA);
    expect(tracker.speakers).toHaveLength(1);
  });
});

describe('Voices for the people in a video', () => {
  const pool = getVoicePool(DEFAULT_SETTINGS, 'local');

  function createDirector(isModelReady = true) {
    let print: Float32Array | null = null;
    const director = new VoiceDirector({
      makeVoicePrint: async () => print,
      // Voice prints answer at once here, so the time limit never counts
      sleep: () => new Promise(() => undefined),
    });
    director.configure(pool, 'auto');
    const say = (who: Float32Array, pitchHz: number) => {
      print = isModelReady ? who : null;
      return director.identify(speak(pitchHz));
    };
    return { director, say };
  }

  // Two voices with similar pitch and a moderate CAM++ similarity to each other.
  const dana = Float32Array.from([0.4, 0, 0, 0.9, 0, 0, 0, 0]);
  const danaAgain = Float32Array.from([0.43, 0, 0, 0.8, 0.25, 0, 0, 0]);

  it('uses the requested third voice only after a similar speaker returns', async () => {
    const { director, say } = createDirector();
    director.configure(pool, '3');
    const anna = await say(ANNA, 210);
    const ben = await say(BEN, 110);
    expect(await say(dana, 205)).toBe(anna);
    expect(await say(ANNA, 210)).toBe(anna);
    expect(await say(BEN, 110)).toBe(ben);
    expect(director.getSpeakers()).toHaveLength(2);
    const third = await say(danaAgain, 205);
    expect(new Set([anna, ben, third]).size).toBe(3);
    expect(director.getSpeakers()).toHaveLength(3);
    expect(await say(ANNA, 210)).toBe(anna);
    expect(await say(dana, 205)).toBe(third);
    const [first, , last] = director.getSpeakers();
    expect(director.merge(first.id, last.id)).toBe(true);
    expect(await say(dana, 205)).toBe(anna);
    expect(await say(danaAgain, 205)).toBe(anna);
  });

  it.each(['auto', '1', '2'] as const)('does not split similar voices when count is %s and no slot was requested', async count => {
    const { director, say } = createDirector();
    director.configure(pool, count);
    const anna = await say(ANNA, 210);
    if (count !== '1') await say(BEN, 110);
    expect(await say(dana, 205)).toBe(anna);
    expect(await say(danaAgain, 205)).toBe(anna);
  });

  it.each(['new video', 'old sample', 'count change'] as const)('forgets a possible new speaker after a %s', async reason => {
    const { director, say } = createDirector();
    director.configure(pool, '2');
    const anna = await say(ANNA, 210);
    await say(dana, 205);
    if (reason === 'new video') director.reset();
    if (reason === 'old sample') for (let i = 0; i < 10; i++) await say(ANNA, 210);
    if (reason === 'count change') {
      director.configure(pool, 'auto');
      director.configure(pool, '2');
    }
    await say(ANNA, 210);
    expect(await say(danaAgain, 205)).toBe(anna);
    expect(await say(dana, 205)).not.toBe(anna);
  });

  it('gives every person a voice of their own that fits their pitch', async () => {
    const { say } = createDirector();
    const anna = await say(ANNA, 210);
    const ben = await say(BEN, 110);
    const carl = await say(CARL, 120);
    expect(pool.female).toContain(anna);
    expect(pool.male).toContain(ben);
    expect(pool.male).toContain(carl);
    expect(carl).not.toBe(ben);
    expect(await say(ANNA, 210)).toBe(anna);
    expect(await say(BEN, 110)).toBe(ben);
  });

  it('uses one voice after the user joined two people', async () => {
    const { director, say } = createDirector();
    const ben = await say(BEN, 110);
    await say(BEN, 110);
    await say(BEN_ON_THE_PHONE, 120);
    await say(BEN_ON_THE_PHONE, 120);
    const [first, second] = director.getSpeakers();
    expect(second.isSpeaking).toBe(true);
    director.merge(first.id, second.id);
    expect(director.getSpeakers()).toEqual([{ id: first.id, isSpeaking: true }]);
    expect(director.currentVoiceId).toBe(ben);
    expect(await say(BEN_ON_THE_PHONE, 120)).toBe(ben);
  });

  it('starts again with the next video', async () => {
    const { director, say } = createDirector();
    await say(ANNA, 210);
    await say(ANNA, 210);
    director.reset();
    expect(director.getSpeakers()).toEqual([]);
    expect(director.currentVoiceId).toBeNull();
  });

  it('tells a man from a woman without the speaker model', async () => {
    const { say } = createDirector(false);
    expect(await say(ANNA, 210)).toBe(pool.female[0]);
    expect(await say(BEN, 110)).toBe(pool.male[0]);
  });

  it('puts the voices the user picked first', () => {
    const settings = { ...DEFAULT_SETTINGS, maleVoiceId: 'fa_IR-reza_ibrahim-medium' };
    expect(getVoicePool(settings, 'local').male[0]).toBe('fa_IR-reza_ibrahim-medium');
  });

  it('shares or replaces a voice only when it has to', () => {
    const [first, second, third] = pool.male;
    expect(pickVoice(pool, 'male', [first])).toBe(second);
    expect(pickVoice(pool, 'male', [first, second, third])).toBe(first);
    expect(pickSubstitute(pool, first, [pool.female[0], second])).toBe(second);
    expect(pickSubstitute(pool, first, [pool.female[0]])).toBe(pool.female[0]);
    expect(pickSubstitute(pool, first, [])).toBeUndefined();
  });
});
