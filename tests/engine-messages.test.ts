import { describe, expect, it, vi } from 'vitest';
import { NO_COMPARISON } from '../src/shared/logs/translation-log';
import type { TranslationLog } from '../src/shared/logs/translation-log';
import type { RuntimeMessage } from '../src/shared/messages';
import { DEFAULT_SETTINGS, pickSetup } from '../src/shared/settings';
import { ask, makeLines, MAN, replay, send, start, useReplay } from './helpers/replay';

type FromEngine =
  | 'OFFSCREEN_SESSION_RECORD'
  | 'OFFSCREEN_TRANSLATION_LOG'
  | 'OFFSCREEN_AUTO_DONE'
  | 'OFFSCREEN_STATE_EVENT'
  | 'OFFSCREEN_SUBTITLE_EVENT'
  | 'OFFSCREEN_VIDEO_CONTROL';
/** The type check fails here when a new message for the engine has no test. */
type ToEngine = Exclude<Extract<RuntimeMessage['type'], `OFFSCREEN_${string}`>, FromEngine>;
type Message<T> = Omit<Extract<RuntimeMessage, { type: T }>, 'type'>;

const settings = DEFAULT_SETTINGS;
const log: TranslationLog = {
  kind: 'avadub-translation-log',
  appVersion: '0',
  createdAt: '',
  video: { id: 'v', title: '', glossary: [] },
  sourceLang: 'en',
  targetLang: 'fa',
  models: { asr: '', mt: '', tts: '' },
  device: { cores: 1, memoryGB: 8, webgpu: false },
  lines: [{ atSec: 1, source: '5 lines', translations: {} }],
};
const ok = { ok: true };
const storage = { storage: { totalCachedBytes: 0 } };

/** Every message with the answer that the background worker needs. */
const answered: { [T in Exclude<ToEngine, NoAnswer>]: [Message<T>, object] } = {
  OFFSCREEN_GET_STATE: [{}, { ...ok, state: { isRunning: false, comparison: NO_COMPARISON } }],
  OFFSCREEN_DETECT_HARDWARE: [{}, { ...ok, hardware: { hasWebGPU: false } }],
  OFFSCREEN_INSPECT_STORAGE: [{}, { ...ok, ...storage }],
  OFFSCREEN_DELETE_MODEL: [{ modelId: settings.asrModelId }, { ...ok, ...storage }],
  OFFSCREEN_CLEAR_CACHE: [{}, { ...ok, ...storage }],
  OFFSCREEN_PRELOAD_MODELS: [{ settings }, { ...ok, started: true }],
  OFFSCREEN_COMPARE_MODELS: [
    { settings, log, modelIds: [settings.mtModelId] },
    { ...ok, started: true },
  ],
  OFFSCREEN_RUN_AUTO: [
    { settings, before: pickSetup(settings), memory: null, allowLargeDownload: false },
    { ...ok, started: true },
  ],
  OFFSCREEN_CHECK_MODEL_LINK: [{ link: 'huggingface.co/a/b' }, { ...ok, link: 'huggingface.co/a/b' }],
  OFFSCREEN_START_CAPTURE: [
    { streamId: 's', tabId: 1, settings, captionsPossible: false, memory: null },
    ok,
  ],
  OFFSCREEN_STOP_CAPTURE: [{}, ok],
  OFFSCREEN_UPDATE_SETTINGS: [{ settings }, ok],
  OFFSCREEN_CANCEL_DOWNLOAD: [{}, ok],
  OFFSCREEN_CLEAR_LOGS: [{}, ok],
  OFFSCREEN_RUN_DEMO: [{ settings }, { ...ok, translatedText: expect.stringContaining('AvaDub') }],
  OFFSCREEN_PREVIEW_VOICE: [
    { voiceId: settings.ttsModelId, targetLang: 'fa', rate: 1, volume: 1 },
    ok,
  ],
  OFFSCREEN_MERGE_SPEAKERS: [{ speakers: [1, 2] }, ok],
};
/** They only change the running dub. The tests of the dub check what they do. */
type NoAnswer = 'OFFSCREEN_VIDEO_TRANSCRIPT' | 'OFFSCREEN_VIDEO_SYNC' | 'OFFSCREEN_YT_CAPTION';

const getSent = <T extends RuntimeMessage['type']>(type: T) =>
  replay.sent.filter((m): m is Extract<RuntimeMessage, { type: T }> => m.type === type);

describe('Every message to the engine', () => {
  useReplay();

  it.each(Object.entries(answered))('%s gets its answer', async (type, [rest, expected]) => {
    const answer = ask({ type, ...rest } as RuntimeMessage);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await answer).toMatchObject(expected);
  });

  it.each(Object.entries(answered))('%s is refused from a website', async (type, [rest]) => {
    const message = { type, ...rest } as RuntimeMessage;
    expect(await ask(message, 'https://www.youtube.com/watch?v=fixture')).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(replay.sent).toEqual([]);
    expect(replay.played).toEqual([]);
  });

  it('ignores the messages that are not for the engine', async () => {
    expect(await ask({ type: 'AVADUB_GET_STATE' })).toBeNull();
    expect(await ask({ type: 'CONTENT_CLEAR_SUBTITLE' })).toBeNull();
  });
});

describe('The tools in the settings', () => {
  useReplay();

  it('Auto finds a setup, saves it and says what it measured', async () => {
    const [message] = answered.OFFSCREEN_RUN_AUTO;
    send({ type: 'OFFSCREEN_RUN_AUTO', ...message });
    await vi.advanceTimersByTimeAsync(20000);
    const [done] = getSent('OFFSCREEN_AUTO_DONE');
    expect(done.settings.mtModelId).toBe(settings.mtModelId);
    expect(done.result.workPerSpeechSecond).toBeGreaterThan(0);
    const phases = getSent('OFFSCREEN_STATE_EVENT').flatMap(({ state }) => state.auto?.phase ?? []);
    expect(phases[0]).toBe('checking');
    expect(phases.at(-1)).toBe('done');
  });

  it('Auto stops when the person starts a dub', async () => {
    const [message] = answered.OFFSCREEN_RUN_AUTO;
    send({ type: 'OFFSCREEN_RUN_AUTO', ...message });
    await vi.advanceTimersByTimeAsync(1000);
    await start(makeLines([MAN]));
    await vi.advanceTimersByTimeAsync(20000);
    expect(getSent('OFFSCREEN_AUTO_DONE')).toEqual([]);
  });

  it('the comparison adds one translation for each model to the log', async () => {
    const [message] = answered.OFFSCREEN_COMPARE_MODELS;
    const modelIds = [settings.mtModelId, 'Xenova/nllb-200-distilled-600M'];
    send({ type: 'OFFSCREEN_COMPARE_MODELS', ...message, log: structuredClone(log), modelIds });
    await vi.advanceTimersByTimeAsync(20000);
    const [{ log: result }] = getSent('OFFSCREEN_TRANSLATION_LOG');
    expect(Object.keys(result.lines[0].translations)).toEqual(modelIds);
    // The models that were only compared leave the memory
    expect(replay.workers.filter(({ isRunning }) => isRunning)).toEqual([]);
  });

  it('the sample speaks in the wanted voice and speed', async () => {
    const [message] = answered.OFFSCREEN_PREVIEW_VOICE;
    send({ type: 'OFFSCREEN_PREVIEW_VOICE', ...message, rate: 1.5 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(replay.played.map(({ voice }) => voice)).toEqual([settings.ttsModelId]);
    expect(replay.played[0].durationMs).toBeCloseTo(2000, -2);
  });

  it('the example translates and speaks', async () => {
    const [message] = answered.OFFSCREEN_RUN_DEMO;
    send({ type: 'OFFSCREEN_RUN_DEMO', ...message });
    await vi.advanceTimersByTimeAsync(5000);
    expect(replay.played.map(({ voice }) => voice)).toEqual([settings.ttsModelId]);
  });
});
