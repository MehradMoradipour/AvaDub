import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import {
  GANJI,
  makeLines,
  MAN,
  PARISA,
  PERSIAN_MAN,
  playTo,
  replay,
  SECOND_MAN,
  send,
  start,
  step,
  sync,
  useReplay,
  voiceOf,
  WOMAN,
} from './helpers/replay';

describe('Dub of a video with captions', () => {
  useReplay();

  it('speaks every line in the voice of the person who says it', async () => {
    const lines = makeLines([
      MAN, WOMAN, WOMAN, MAN, WOMAN, MAN, MAN, MAN, WOMAN, MAN, WOMAN, WOMAN, WOMAN, MAN,
    ]);
    await start(lines);
    await playTo(lines, 55000);

    const expected = lines.map(({ pitch }) => (pitch === MAN ? PERSIAN_MAN : PARISA));
    expect(lines.map((_, i) => voiceOf(i)[0])).toEqual(expected);
    expect(replay.speakers).toHaveLength(2);
  });

  it('gives three people three voices when the person says there are three', async () => {
    const lines = makeLines([
      MAN, SECOND_MAN, WOMAN, MAN, WOMAN, SECOND_MAN, SECOND_MAN, MAN, WOMAN, SECOND_MAN, MAN,
    ]);
    await start(lines, { speakerCount: '3' });
    await playTo(lines, 43000);

    const expected: Record<number, string> = { [MAN]: PERSIAN_MAN, [SECOND_MAN]: GANJI, [WOMAN]: PARISA };
    const isRight = lines.map(({ pitch }, i) => voiceOf(i)[0] === expected[pitch]);
    // The voice of the second man is still loading when he speaks for the first time
    expect(isRight.slice(2)).not.toContain(false);
    expect(replay.speakers).toHaveLength(3);
  });

  it('tells men and women apart by the pitch without the speaker model', async () => {
    replay.hasSpeakerModel = false;
    const lines = makeLines([MAN, WOMAN, MAN, MAN, WOMAN, WOMAN, MAN, WOMAN]);
    await start(lines);
    await playTo(lines, 32000);
    expect(lines.map((_, i) => voiceOf(i)[0])).toEqual(
      lines.map(({ pitch }) => (pitch === MAN ? PERSIAN_MAN : PARISA))
    );
  });

  it('starts lines without a delay while only one person speaks', async () => {
    const lines = makeLines(Array(12).fill(MAN));
    await start(lines);
    await playTo(lines, 47000);
    for (const [i, line] of lines.entries()) {
      const clip = replay.played.find((item) => item.line === i)!;
      expect(clip.voice).toBe(PERSIAN_MAN);
      if (i >= 4) expect(clip.atMs - line.startMs).toBeLessThan(400);
    }
  });

  it('joins two entries of the same person', async () => {
    const lines = makeLines([MAN, SECOND_MAN, MAN, SECOND_MAN, MAN, SECOND_MAN, MAN, SECOND_MAN]);
    await start(lines);
    await playTo(lines, 16100);
    expect(replay.speakers).toHaveLength(2);
    expect(voiceOf(3)).toEqual([GANJI]);

    const [first, second] = replay.speakers;
    send({ type: 'OFFSCREEN_MERGE_SPEAKERS', speakers: [first.id, second.id] });
    await playTo(lines, 32000);
    expect([5, 6, 7].flatMap(voiceOf)).toEqual([PERSIAN_MAN, PERSIAN_MAN, PERSIAN_MAN]);
    expect(replay.speakers).toHaveLength(1);
  });

  it('forgets the people when the next video starts', async () => {
    const lines = makeLines([MAN, WOMAN, MAN, WOMAN]);
    await start(lines);
    await playTo(lines, 16100);
    expect(replay.speakers).toHaveLength(2);
    sync('navigate');
    await vi.advanceTimersByTimeAsync(100);
    expect(replay.speakers).toHaveLength(0);
  });

  it('holds the video when the dub falls behind, and skips no line', async () => {
    replay.clipMsPerLine = 7500;
    const lines = makeLines(Array(8).fill(MAN));
    await start(lines, { autoGenderVoice: false });
    await playTo(lines, 40000);
    expect(replay.played.map(({ line }) => line)).toEqual(lines.map((_, i) => i));
    expect(replay.video.pausedMs).toBeGreaterThan(5000);
    for (const { line, atMs } of replay.played) expect(atMs - lines[line].startMs).toBeLessThan(1700);
  });

  it('never holds the video when the switch is off', async () => {
    replay.clipMsPerLine = 7500;
    const lines = makeLines(Array(8).fill(MAN));
    await start(lines, { smartSyncPause: false, autoPauseVideo: false });
    await playTo(lines, 32000);
    expect(replay.video.pausedMs).toBe(0);
  });

  it('lets the person go on with a video that waits', async () => {
    replay.clipMsPerLine = 9000;
    const lines = makeLines(Array(8).fill(MAN));
    await start(lines, { autoGenderVoice: false, autoPauseVideo: false });
    while (!replay.video.paused || replay.video.timeMs < 4000) await step(lines);
    replay.video.paused = false;
    sync('play');
    const { pausedMs } = replay.video;
    await playTo(lines, replay.video.timeMs + 10000);
    expect(replay.video.pausedMs).toBe(pausedMs);
  });

  it('uses a new speech speed for the lines that are already prepared', async () => {
    const lines = makeLines(Array(12).fill(MAN));
    await start(lines, { autoGenderVoice: false });
    await playTo(lines, 9000);
    send({
      type: 'OFFSCREEN_UPDATE_SETTINGS',
      settings: { ...DEFAULT_SETTINGS, dubRate: 1.5 },
    });
    const changedAt = replay.video.timeMs;
    await playTo(lines, 45000);
    const next = replay.played.filter(({ line }) => lines[line].startMs > changedAt + 2000);
    expect(next.length).toBeGreaterThan(5);
    for (const { durationMs } of next) expect(durationMs).toBeLessThan(2100);
  });

  it('keeps the original sound low through short breaks and raises it in long ones', async () => {
    const lines = [
      { startMs: 1000, endMs: 4500, pitch: MAN },
      { startMs: 6500, endMs: 9500, pitch: MAN },
      { startMs: 30000, endMs: 33000, pitch: MAN },
    ];
    await start(lines, { originalVolume: 0.2 });
    await playTo(lines, 2000);
    expect(replay.gain).toBe(0.2);
    await playTo(lines, 5500);
    expect(replay.gain).toBe(0.2);
    await playTo(lines, 16000);
    expect(replay.gain).toBe(1);
    await playTo(lines, 31000);
    expect(replay.gain).toBe(0.2);
  });

  it('also gives every person a voice without captions', async () => {
    const lines = makeLines([WOMAN, MAN, SECOND_MAN, WOMAN, MAN, SECOND_MAN], 3500, 1500);
    await start(lines, {}, false);
    // The voices load while the first people speak
    await playTo(lines, 40000);
    expect(replay.transcribed).toBe(6);
    expect([3, 4, 5].map((line) => voiceOf(line)[0])).toEqual([PARISA, PERSIAN_MAN, GANJI]);
  });

  it('downloads all voices and the speaker model when the person asks for it', async () => {
    const settings = { ...DEFAULT_SETTINGS, autoGenderVoice: true };
    send({ type: 'OFFSCREEN_PRELOAD_MODELS', settings });
    await vi.advanceTimersByTimeAsync(5000);
    // The chosen voice comes with the main models
    expect(replay.loaded).toEqual([PERSIAN_MAN, 'speaker model']);

    send({ type: 'OFFSCREEN_PRELOAD_MODELS', settings: DEFAULT_SETTINGS });
    await vi.advanceTimersByTimeAsync(5000);
    expect(replay.loaded).toHaveLength(2);
  });
});
