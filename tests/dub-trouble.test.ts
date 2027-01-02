import { describe, expect, it, vi } from 'vitest';
import { AVA_MODEL_ID, GEMMA_MODEL_ID } from '../src/shared/models/model-ids';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import {
  getState,
  makeLines,
  MAN,
  PARISA,
  playTo,
  replay,
  send,
  start,
  step,
  sync,
  transcript,
  useReplay,
  voiceOf,
} from './helpers/replay';

const MINUTE = 60000;
const LARGE_MODEL = GEMMA_MODEL_ID;
const oneVoice = { autoGenderVoice: false };
const lines = makeLines(Array(10).fill(MAN));

const getRequests = (type: string) => replay.requests.filter((request) => request.type === type);
const getSubtitles = () =>
  replay.sent.flatMap((m) => (m.type === 'OFFSCREEN_SUBTITLE_EVENT' ? [m.subtitle.sourceText] : []));
/** The worker for the translation and the voice. */
const getMainWorker = () => replay.workers.at(-1)!;

/** Gemini translates every line to its own number. */
function answerAsGemini(body: string) {
  const [{ parts }] = JSON.parse(body).contents as [{ parts: [{ text: string }] }];
  const texts = parts[0].text.split('\n').map((line) => line.replace(/^\[\d+\] /, ''));
  const text = texts.length > 1 ? JSON.stringify(texts) : texts[0];
  return { status: 200, json: { candidates: [{ content: { parts: [{ text }] } }] } };
}

describe('The limits of Gemini', () => {
  useReplay();

  it('stops asking for the time that Gemini names, then goes on without losing a line', async () => {
    const askedAt: number[] = [];
    replay.gemini = (body) => {
      askedAt.push(Date.now());
      return askedAt.length === 2
        ? { status: 429, json: { error: { message: '429 Quota exceeded. Please retry in 20s' } } }
        : answerAsGemini(body);
    };
    await start(lines, { ...oneVoice, mtProvider: 'gemini', geminiApiKey: 'key' });
    while (askedAt.length < 2) await step(lines);
    await step(lines);
    expect((await getState()).apiUsage?.cooldownUntilMs).toBe(askedAt[1] + 20000);
    await playTo(lines, 40000);
    expect(askedAt[2] - askedAt[1]).toBeGreaterThanOrEqual(20000);
    expect(askedAt[2] - askedAt[1]).toBeLessThan(24000);
    expect(getSubtitles()).toEqual(lines.map((_, i) => `${i}`));
  });

  it('keeps captions without downloading a voice when the daily limit is reached', async () => {
    const gemini = vi.fn(() => ({
      status: 429, json: { error: { message: 'Quota exceeded: requests per day' } },
    }));
    replay.gemini = gemini;
    await start(lines, { ...oneVoice, ttsProvider: 'gemini', geminiApiKey: 'key' });
    await playTo(lines, 20000);
    expect(gemini).toHaveBeenCalledOnce();
    expect(getRequests('INIT_TTS_ONLY')).toHaveLength(0);
    expect(getSubtitles().length).toBeGreaterThan(1);
    expect((await getState()).apiUsage).toMatchObject({
      dailyLimitHit: true,
      autoFallbackActive: false,
    });
  });

  it('speaks with the installed voice after the daily limit, until there is a new key', async () => {
    const cache = await import('../src/engines/files/model-cache');
    const storage = await cache.inspectModelCache();
    storage.models[AVA_MODEL_ID].cached = true;
    vi.spyOn(cache, 'inspectModelCache').mockResolvedValue(storage);
    let calls = 0;
    replay.gemini = () => {
      calls += 1;
      return { status: 429, json: { error: { message: 'Quota exceeded: requests per day' } } };
    };
    const settings = { ...oneVoice, ttsProvider: 'gemini', geminiApiKey: 'key' } as const;
    await start(lines, settings);
    await playTo(lines, 20000);
    expect(calls).toBe(1);
    expect([0, 1, 2, 3, 4].flatMap(voiceOf)).toEqual(Array(5).fill(PARISA));
    expect((await getState()).apiUsage).toMatchObject({
      dailyLimitHit: true,
      autoFallbackActive: true,
    });

    send({
      type: 'OFFSCREEN_UPDATE_SETTINGS',
      settings: { ...DEFAULT_SETTINGS, ...settings, geminiApiKey: 'other key' },
    });
    expect((await getState()).apiUsage?.dailyLimitHit).toBe(false);
    await playTo(lines, 40000);
    expect(calls).toBe(2);
  });
});

describe('The memory of the computer', () => {
  useReplay();

  it('gives the models back five minutes after the last use, not earlier', async () => {
    await start(lines, oneVoice);
    await playTo(lines, 5000);
    await vi.advanceTimersByTimeAsync(6 * MINUTE);
    const worker = getMainWorker();
    expect(worker.isRunning).toBe(true);

    send({ type: 'OFFSCREEN_STOP_CAPTURE' });
    await vi.advanceTimersByTimeAsync(4.9 * MINUTE);
    expect(worker.isRunning).toBe(true);
    await vi.advanceTimersByTimeAsync(0.2 * MINUTE);
    expect(worker.isRunning).toBe(false);
    expect((await getState()).telemetry.modelsMemoryState).toBe('unloaded');

    // The next video loads them again
    replay.played = [];
    replay.video.timeMs = 0;
    await start(lines, oneVoice);
    await playTo(lines, 5000);
    expect(voiceOf(0)).toEqual([PARISA]);
  });

  it('says so when a model runs out of memory, and works again at the next start', async () => {
    replay.failWith = ({ type, text }) =>
      type === 'TRANSLATE' && text === '6' ? 'Aborted(). failed to allocate' : undefined;
    await start(lines, oneVoice);
    const worker = getMainWorker();
    await playTo(lines, 10000);
    expect(worker.isRunning).toBe(false);
    expect((await getState()).lastError).toContain('Memory limit hit');

    replay.failWith = () => undefined;
    replay.played = [];
    replay.video.timeMs = 0;
    await start(lines, oneVoice);
    await playTo(lines, 40000);
    expect(replay.played.map(({ line }) => line)).toEqual(lines.map((_, i) => i));
    expect((await getState()).lastError).toBeNull();
  });

  it.each([
    { freeMB: 300, loads: DEFAULT_SETTINGS.mtModelId },
    { freeMB: 12000, loads: LARGE_MODEL },
  ])('loads $loads with $freeMB MB free', async ({ freeMB, loads }) => {
    const settings = { ...oneVoice, autoMode: true, mtModelId: LARGE_MODEL };
    await start(lines, settings, true, { totalMB: 16000, freeMB });
    await playTo(lines, 3000);
    expect(getRequests('PRELOAD_MT_TTS').map(({ mtModelId }) => mtModelId)).toEqual([loads]);
    expect((await getState()).isMemoryLow).toBe(loads !== LARGE_MODEL);
  });
});

describe('The voice of the browser', () => {
  useReplay();
  const system = { ttsModelId: 'browser-speech-synthesis', dubRate: 1.25 };

  it.each([true, false])('speaks every line (captions: %s)', async (hasCaptions) => {
    const wide = makeLines(Array(4).fill(MAN), 3500, 1500);
    await start(wide, { ...oneVoice, ...system }, hasCaptions);
    await playTo(wide, 26000);
    const spoken = replay.systemVoice.map(({ text }) => parseInt(text, 10));
    expect(spoken).toEqual([0, 1, 2, 3]);
    expect(replay.systemVoice[0]).toMatchObject({ lang: 'fa-IR', rate: 1.25 });
    expect(getRequests('SYNTHESIZE_PHONEMES')).toEqual([]);
  });

  it('also speaks the sample in the settings', async () => {
    send({
      type: 'OFFSCREEN_UPDATE_SETTINGS',
      settings: { ...DEFAULT_SETTINGS, ...system },
    });
    send({
      type: 'OFFSCREEN_PREVIEW_VOICE',
      voiceId: system.ttsModelId,
      targetLang: 'prs',
      rate: 1.5,
      volume: 1,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(replay.systemVoice).toMatchObject([{ lang: 'fa-AF', rate: 1.5 }]);
  });
});

describe('A video in an unknown language without captions', () => {
  useReplay();

  it('recognizes the language of each line by its letters', async () => {
    const heard = {
      'Good morning': 'en',
      'おはようございます': 'ja',
      '안녕하세요 여러분': 'ko',
      '早上好大家': 'zh',
      'Доброе утро': 'ru',
      'नमस्ते दोस्तों': 'hi',
      'صباح الخير': 'ar',
      'صبح بخیر، چطوری': 'fa',
    };
    replay.hear = (i) => Object.keys(heard)[i];
    const many = makeLines(Array(8).fill(MAN), 3500, 2500);
    const settings = { ...oneVoice, sourceLang: 'auto', outputMode: 'subtitles' } as const;
    await start(many, settings, false);
    await playTo(many, 52000);
    const asked = getRequests('TRANSLATE').map(({ text, sourceLang }) => [text, sourceLang]);
    expect(Object.fromEntries(asked)).toEqual(heard);
  });
});

describe('The video sends its captions again', () => {
  useReplay();
  const short = makeLines([MAN, MAN, MAN]);

  it('uses corrected text even while the old translation is still in flight', async () => {
    await start(short, oneVoice);
    await vi.advanceTimersByTimeAsync(100);
    expect(getRequests('TRANSLATE').map(({ text }) => text)).toEqual(['0']);
    const pack = transcript(short);
    pack.cues[0].text = '77';
    send({ type: 'OFFSCREEN_VIDEO_TRANSCRIPT', pack });
    await playTo(short, 10000);
    expect(getSubtitles()).toEqual(['77', '1', '2']);
    expect(replay.played.map(({ line }) => line)).toEqual([77, 1, 2]);
  });

  it('waits for the corrected start time even when all words are unchanged', async () => {
    await start(short, oneVoice);
    await playTo(short, 500);
    const pack = transcript(short);
    pack.cues[0].startMs = 2500;
    send({ type: 'OFFSCREEN_VIDEO_TRANSCRIPT', pack });
    await playTo(short, 2000);
    expect(getSubtitles()).toEqual([]);
    expect(replay.played).toEqual([]);
    await playTo(short, 3000);
    expect(getSubtitles()).toEqual(['0']);
    expect(replay.played[0].atMs).toBeGreaterThanOrEqual(2300);
  });

  it('does not retranslate or replay an identical copy', async () => {
    await start(short, oneVoice);
    await playTo(short, 2000);
    send({ type: 'OFFSCREEN_VIDEO_TRANSCRIPT', pack: transcript(short) });
    await playTo(short, 10000);
    expect(getRequests('TRANSLATE')).toHaveLength(3);
    expect(replay.played.map(({ line }) => line)).toEqual([0, 1, 2]);
  });

  it('keeps the current line when only a later line changes', async () => {
    await start(short, oneVoice);
    await playTo(short, 2000);
    const pack = transcript(short);
    pack.cues[1].text = '88';
    send({ type: 'OFFSCREEN_VIDEO_TRANSCRIPT', pack });
    await playTo(short, 10000);
    expect(getSubtitles()).toEqual(['0', '88', '2']);
    expect(replay.played.map(({ line }) => line)).toEqual([0, 88, 2]);
    expect(getRequests('TRANSLATE').filter(({ text }) => text === '0')).toHaveLength(1);
  });

  it('starts a video that was already paused when the person clicked Start', async () => {
    send({
      type: 'OFFSCREEN_START_CAPTURE',
      streamId: 's',
      tabId: 1,
      settings: { ...DEFAULT_SETTINGS, ...oneVoice, autoPauseVideo: true },
      captionsPossible: true,
      memory: null,
    });
    await vi.advanceTimersByTimeAsync(300);
    send({
      type: 'OFFSCREEN_VIDEO_SYNC',
      sync: { videoId: 'v', event: 'timeupdate', currentTimeMs: 0, paused: true, playbackRate: 1 },
    });
    send({ type: 'OFFSCREEN_VIDEO_TRANSCRIPT', pack: transcript(short) });
    await vi.advanceTimersByTimeAsync(5000);
    expect(replay.video.paused).toBe(false);
    await playTo(short, 2000);
    expect(getSubtitles()).toEqual(['0']);
  });

  it('does not resume a manual pause during initial buffering', async () => {
    await start(short, oneVoice);
    sync('pause');
    const before = replay.sent.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(replay.sent.slice(before).filter(m => m.type === 'OFFSCREEN_VIDEO_CONTROL')).toEqual([]);
    expect(replay.played).toEqual([]);
  });

  it('does not resume a manually paused video when captions are corrected', async () => {
    await start(short, oneVoice);
    await playTo(short, 2000);
    sync('pause');
    const before = replay.sent.length;
    const pack = transcript(short);
    pack.cues[0].text = '77';
    send({ type: 'OFFSCREEN_VIDEO_TRANSCRIPT', pack });
    await vi.advanceTimersByTimeAsync(5000);
    expect(replay.sent.slice(before).filter(m => m.type === 'OFFSCREEN_VIDEO_CONTROL')).toEqual([]);
    sync('play');
    await playTo(short, 10000);
    expect(getSubtitles()).toEqual(['0', '77', '1', '2']);
  });
});

describe('The person uses the video player', () => {
  useReplay();
  const many = makeLines(Array(20).fill(MAN));

  it('jumps: the old line ends at once and the dub goes on at the new place', async () => {
    await start(many, oneVoice);
    await playTo(many, 5500);
    expect(replay.played.map(({ line }) => line)).toEqual([0, 1]);
    replay.video.timeMs = many[12].startMs + 200;
    sync('seeked');
    await playTo(many, many[14].startMs + 1000);
    expect(replay.played.map(({ line }) => line)).toEqual([0, 1, 12, 13, 14]);

    // Back to the start: the lines are spoken again
    replay.video.timeMs = 0;
    sync('seeked');
    await playTo(many, many[1].startMs + 1000);
    expect(replay.played.map(({ line }) => line)).toEqual([0, 1, 12, 13, 14, 0, 1]);
  });

  it('pauses: the voice is silent until the video goes on', async () => {
    await start(many, oneVoice);
    await playTo(many, 5500);
    sync('pause');
    const { statusDetail } = await getState();
    expect(statusDetail).not.toBe('');
    sync('timeupdate');
    const before = replay.played.length;
    replay.video.timeMs = many[2].startMs;
    sync('pause');
    await vi.advanceTimersByTimeAsync(20000);
    expect(replay.played).toHaveLength(before);
    sync('play');
    await playTo(many, many[3].startMs + 500);
    expect(replay.played.slice(before).map(({ line }) => line)).toEqual([2, 3]);
  });

  it('watches faster: the voice speaks as much faster', async () => {
    await start(many, oneVoice);
    await playTo(many, 5500);
    replay.video.rate = 1.5;
    sync('ratechange');
    await playTo(many, 30000);
    expect(getRequests('SYNTHESIZE_PHONEMES')[0].rate).toBe(1);
    const later = replay.played.filter(({ line }) => line >= 4);
    expect(later.length).toBeGreaterThan(2);
    for (const { durationMs } of later) expect(durationMs).toBeCloseTo(2000, -2);
  });
});

describe('A line that the translator cannot do', () => {
  useReplay();

  it('is tried twice, then skipped, and the other lines go on', async () => {
    replay.failWith = ({ type, text }) =>
      type === 'TRANSLATE' && text === '3' ? 'bad answer' : undefined;
    await start(lines, oneVoice);
    await playTo(lines, 40000);
    expect(getRequests('TRANSLATE').filter(({ text }) => text === '3')).toHaveLength(2);
    expect(replay.played.map(({ line }) => line)).toEqual([0, 1, 2, 4, 5, 6, 7, 8, 9]);

    send({ type: 'OFFSCREEN_STOP_CAPTURE' });
    const records = replay.sent.flatMap((m) =>
      m.type === 'OFFSCREEN_SESSION_RECORD' ? [m.record] : []
    );
    expect(records.at(-1)?.lines).toMatchObject({ spoken: 9, skipped: 1 });
  });
});
