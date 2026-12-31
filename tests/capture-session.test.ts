import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Engine } from '../src/offscreen/engine';
import type { VideoContextPack } from '../src/shared/captions/transcript';
import type { RuntimeMessage, VideoSyncPayload } from '../src/shared/messages';
import { type AvaDubSettings, DEFAULT_SETTINGS } from '../src/shared/settings';
import type { ExtensionStateSnapshot } from '../src/shared/types';
import type { WorkerRequest, WorkerResponse } from '../src/workers/ai-worker';

const ai = vi.hoisted(() => ({
  inspectModelCache: vi.fn(async () => ({ models: {}, totalCachedBytes: 42 })),
  openaiTranscribeAudio: vi.fn(),
  openaiTranslateText: vi.fn(),
  openaiSynthesizeSpeech: vi.fn(),
  geminiTranslateBatch: vi.fn(),
  geminiTranslateText: vi.fn(),
  geminiSynthesizeSpeech: vi.fn(),
  detectFrame: vi.fn(),
}));
vi.mock('../src/engines/online/cloud-providers', () => ai);
vi.mock('../src/engines/online/gemini-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/engines/online/gemini-engine')>()),
  geminiTranslateBatch: ai.geminiTranslateBatch,
  geminiTranslateText: ai.geminiTranslateText,
  geminiSynthesizeSpeech: ai.geminiSynthesizeSpeech,
}));
vi.mock('../src/engines/files/model-cache', () => ({
  inspectModelCache: ai.inspectModelCache,
}));
vi.mock('../src/audio/silero-vad', () => ({
  SILERO_FRAME_SAMPLES: 512,
  SileroVadEngine: class {
    async init() { return false; }
    get isReady() { return ai.detectFrame.getMockImplementation() !== undefined; }
    detectFrame = ai.detectFrame;
    resetState() {}
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// Exercise the real dub engine and its queues. Inject already-segmented PCM.
let controller: {
  startCapture(
    stream: string,
    tab: number,
    settings: AvaDubSettings,
    captionsPossible: boolean,
    memory: { totalMB: number; freeMB: number } | null
  ): Promise<void>;
  stopCapture(): Promise<number>;
  cancelDownload(): Promise<void>;
  preloadModels(settings: AvaDubSettings): Promise<void>;
  updateSettings(settings: AvaDubSettings): void;
  enqueueSegment(pcm: Float32Array): void;
  getStateSnapshot(): Partial<ExtensionStateSnapshot>;
  handleVideoTranscript(pack: VideoContextPack): void;
  handleVideoSync(sync: VideoSyncPayload): void;
};
const stream = () => {
  const stop = vi.fn();
  return { stop, getTracks: () => [{ stop }] };
};
const getUserMedia = vi.fn(async () => stream());
const messages: RuntimeMessage[] = [];
const subtitles = () => messages.filter(m => m.type === 'OFFSCREEN_SUBTITLE_EVENT')
  .map(m => [m.tabId, m.subtitle.sourceText, m.subtitle.translatedText]);
const decode = vi.fn();
const closeContext = vi.fn(async () => {});
const play = vi.fn();
const flush = () => vi.advanceTimersByTimeAsync(0);
const speak = () => controller.enqueueSegment(new Float32Array(16000));

const live: AvaDubSettings = {
  ...DEFAULT_SETTINGS,
  translationSourceMode: 'live-audio',
  autoPauseVideo: false,
  asrProvider: 'openai',
  mtProvider: 'openai',
  ttsProvider: 'openai',
};

async function start(tab: number, settings: Partial<AvaDubSettings> = {}) {
  await controller.startCapture(String(tab), tab, { ...live, ...settings }, true, null);
  await flush();
}

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers();
  messages.length = 0;
  ai.openaiTranscribeAudio.mockResolvedValue('speech');
  ai.openaiTranslateText.mockResolvedValue('current');
  ai.openaiSynthesizeSpeech.mockResolvedValue(new ArrayBuffer(100));
  vi.stubGlobal('navigator', { userAgent: 'Chrome/159', mediaDevices: { getUserMedia } });
  vi.stubGlobal('chrome', { runtime: {
    getURL: (path: string) => path,
    onMessage: { addListener: vi.fn() },
    sendMessage: async (m: RuntimeMessage) => { messages.push(m); },
  } });
  vi.stubGlobal('AudioWorkletNode', class { port = {}; disconnect() {} });
  vi.stubGlobal('AudioContext', class {
    sampleRate = 16000;
    audioWorklet = { addModule: async () => {} };
    createGain() { return { connect() {}, disconnect() {}, gain: { setTargetAtTime() {} } }; }
    createMediaStreamSource() { return { connect() {} }; }
    decodeAudioData = decode;
    createBufferSource() { return { connect() {}, playbackRate: {}, start: play }; }
    close = closeContext;
  });
  await import('../src/offscreen/offscreen');
  const { session, loader, liveDub, player, report } = (
    globalThis as unknown as { __avadubEngine: Engine }
  ).__avadubEngine;
  controller = {
    startCapture: (...args) => session.startCapture(...args),
    stopCapture: () => session.stopCapture(),
    updateSettings: (settings) => session.updateSettings(settings),
    cancelDownload: () => loader.cancelDownload(),
    preloadModels: (settings) => loader.preloadModels(settings),
    enqueueSegment: (pcm) => liveDub.enqueueSegment(pcm),
    handleVideoTranscript: (pack) => player.handleVideoTranscript(pack),
    handleVideoSync: (sync) => player.handleVideoSync(sync),
    getStateSnapshot: () => report.getStateSnapshot(),
  };
});

afterEach(async () => {
  await controller.stopCapture();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('retains the snapshot across a sleeping receiver without retrying silent meters', async () => {
  const { report } = (globalThis as unknown as { __avadubEngine: Engine }).__avadubEngine;
  const sent: RuntimeMessage[] = [];
  chrome.runtime.sendMessage = (async (message: RuntimeMessage) => {
    sent.push(message);
    if (sent.length === 1) throw new Error('No receiver');
  }) as typeof chrome.runtime.sendMessage;
  report.setStatus('listening');
  await flush();
  expect(controller.getStateSnapshot().status).toBe('listening');
  report.emitAudioLevel(0);
  for (let i = 0; i < 50; i++) {
    await vi.advanceTimersByTimeAsync(200);
    report.emitAudioLevel(0);
  }
  expect(sent).toHaveLength(2);
  expect(sent.at(-1)).toEqual({ type: 'OFFSCREEN_STATE_EVENT', state: { audioLevel: 0 } });
});

it('publishes the new owner before acknowledging capture, even with no popup', async () => {
  await start(11);
  messages.length = 0;
  await controller.startCapture('stream', 22, live, true, null);
  const updates = messages.filter(m => m.type === 'OFFSCREEN_STATE_EVENT');
  const state = Object.assign({}, ...updates.map(m => m.state));
  expect(state).toMatchObject({ isRunning: true, activeTabId: 22 });
});

it.each(['ASR', 'MT', 'TTS', 'ASR error', 'MT error', 'TTS error'])('discards late %s without blocking B', async stage => {
  const old = deferred<string | ArrayBuffer>();
  const pending = stage.startsWith('ASR') ? ai.openaiTranscribeAudio
    : stage.startsWith('TTS') ? ai.openaiSynthesizeSpeech : ai.openaiTranslateText;
  pending.mockReturnValueOnce(old.promise);
  await start(11);
  speak();
  await flush();
  expect(pending).toHaveBeenCalledOnce();
  await controller.stopCapture();
  await start(22, { customGlossaryText: 'current = جدید' });
  messages.length = 0;

  speak();
  await flush();
  const before = controller.getStateSnapshot();
  const count = messages.length;
  if (stage.endsWith('error')) old.reject(new Error('old failure'));
  else old.resolve(stage === 'TTS' ? new ArrayBuffer(100) : 'stale');
  await flush();

  expect(subtitles()).toEqual([[22, 'speech', 'current']]);
  expect(ai.openaiSynthesizeSpeech).toHaveBeenLastCalledWith('', 'جدید', 'nova', 1);
  expect(decode).toHaveBeenCalledOnce();
  expect(messages).toHaveLength(count);
  expect(controller.getStateSnapshot()).toEqual(before);
  await controller.stopCapture();
  const report = messages.find(m => m.type === 'OFFSCREEN_SESSION_RECORD');
  expect(report?.record.lines.spoken).toBe(1);
});

it.each(['ASR', 'MT', 'TTS', 'ASR error', 'MT error', 'TTS error'])(
  'discards late %s after navigating to a new video on the same tab',
  async stage => {
    const old = deferred<string | ArrayBuffer>();
    const pending = stage.startsWith('ASR') ? ai.openaiTranscribeAudio
      : stage.startsWith('MT') ? ai.openaiTranslateText : ai.openaiSynthesizeSpeech;
    pending.mockReturnValueOnce(old.promise);
    await start(11);
    speak();
    await flush();
    expect(pending).toHaveBeenCalledOnce();
    controller.handleVideoSync({
      videoId: 'B', currentTimeMs: 0, paused: false, playbackRate: 1, event: 'navigate',
    });
    messages.length = 0;
    // Both videos can start with the same phrase. Never suppress the new one as a duplicate.
    speak();
    await flush();
    expect(subtitles()).toEqual([[11, 'speech', 'current']]);
    const before = controller.getStateSnapshot();
    if (stage.endsWith('error')) old.reject(new Error('old video failure'));
    else old.resolve(stage === 'TTS' ? new ArrayBuffer(100) : 'stale');
    await flush();
    expect(subtitles()).toEqual([[11, 'speech', 'current']]);
    expect(decode).toHaveBeenCalledOnce();
    expect(controller.getStateSnapshot()).toEqual(before);
  }
);

it.each(['seeked', 'pause'] as const)('drops an unfinished translation on %s', async event => {
  const pending = deferred<string>();
  ai.openaiTranslateText.mockReturnValueOnce(pending.promise);
  await start(11);
  speak();
  await flush();
  controller.handleVideoSync({
    videoId: 'A', currentTimeMs: 800, paused: event === 'pause', playbackRate: 1, event,
  });
  pending.resolve('too late');
  await flush();
  expect(subtitles()).toEqual([]);
  expect(ai.openaiSynthesizeSpeech).not.toHaveBeenCalled();
});

it('drops a VAD result across a seek and processes the next frame in order', async () => {
  const first = deferred<number>();
  ai.detectFrame.mockReturnValueOnce(first.promise).mockResolvedValue(0.9);
  const port = { onmessage: null as ((event: { data: Float32Array }) => void) | null };
  vi.stubGlobal('AudioWorkletNode', class { port = port; disconnect() {} });
  await start(11);
  const { tabSound } = (globalThis as unknown as { __avadubEngine: Engine }).__avadubEngine;
  const push = vi.spyOn(tabSound.chunker, 'push');
  port.onmessage!({ data: new Float32Array(512).fill(0.1) });
  controller.handleVideoSync({
    videoId: 'A', currentTimeMs: 20000, paused: false, playbackRate: 1, event: 'seeked',
  });
  port.onmessage!({ data: new Float32Array(512).fill(0.5) });
  expect(ai.detectFrame).toHaveBeenCalledOnce();
  first.resolve(0.8);
  await flush();
  expect(ai.detectFrame).toHaveBeenCalledTimes(2);
  expect(push).toHaveBeenCalledOnce();
  expect(push.mock.calls[0][0][0]).toBe(0.5);
});

it('does not send an old transcript to translation after switching to captions', async () => {
  const pending = deferred<string>();
  ai.openaiTranscribeAudio.mockReturnValueOnce(pending.promise);
  await start(11);
  speak();
  await flush();
  controller.updateSettings({ ...live, translationSourceMode: 'srt-lookahead' });
  await flush();
  pending.resolve('obsolete');
  await flush();
  expect(ai.openaiTranslateText).not.toHaveBeenCalled();
  expect(subtitles()).toEqual([]);
});

it.each(['resolve', 'reject'])('releases only A after late getUserMedia %s', async outcome => {
  const old = deferred<ReturnType<typeof stream>>();
  const a = stream();
  const b = stream();
  getUserMedia.mockReturnValueOnce(old.promise).mockResolvedValueOnce(b);
  const starting = start(11);
  await flush();
  expect(getUserMedia).toHaveBeenCalledOnce();
  await controller.stopCapture();
  await start(22);
  if (outcome === 'reject') old.reject(new Error('old capture denied'));
  else old.resolve(a);
  await starting;

  expect(controller.getStateSnapshot()).toMatchObject({ isRunning: true, activeTabId: 22 });
  expect(b.stop).not.toHaveBeenCalled();
  if (outcome === 'resolve') expect(a.stop).toHaveBeenCalledOnce();
  await controller.stopCapture();
  expect(b.stop).toHaveBeenCalledOnce();
});

const pack = (videoId: string): VideoContextPack => ({
  videoId, title: '', lang: 'en', glossary: [],
  cues: [0, 1].map(index => ({
    index, text: videoId + index, startMs: 2000 * index, endMs: 2000 * index + 1600,
  })),
});

it.each(['success', '429'])('isolates overlapping Gemini batches on %s', async outcome => {
  const options = {
    mtProvider: 'gemini', translationSourceMode: 'srt-lookahead', outputMode: 'subtitles',
    autoPauseVideo: true,
  } as const;
  const old = deferred<string[]>();
  ai.geminiTranslateBatch.mockReturnValueOnce(old.promise).mockResolvedValue(['new0', 'new1']);
  await start(11, options);
  controller.handleVideoTranscript(pack('A'));
  expect(ai.geminiTranslateBatch).toHaveBeenCalledOnce();
  await controller.stopCapture();
  await start(22, options);
  messages.length = 0;
  controller.handleVideoTranscript(pack('B'));
  await flush();
  expect(subtitles()).toEqual([[22, 'B0', 'new0']]);
  if (outcome === '429') old.reject(new Error('429 quota exceeded. Please retry in 7s'));
  else old.resolve(['old0', 'old1']);
  await vi.advanceTimersByTimeAsync(150);
  controller.handleVideoSync({
    videoId: 'B', currentTimeMs: 2000, paused: false, playbackRate: 1, event: 'timeupdate',
  });
  expect(subtitles()).toEqual([[22, 'B0', 'new0'], [22, 'B1', 'new1']]);
  expect(controller.getStateSnapshot().apiUsage?.cooldownUntilMs).toBe(0);
});

const captions = { ...live, translationSourceMode: 'srt-lookahead' } as const;

it('resumes before a distant translation completes and keeps rendering in the background', async () => {
  const later = deferred<string>();
  ai.openaiTranslateText.mockResolvedValueOnce('first').mockReturnValueOnce(later.promise);
  await start(11, { ...captions, outputMode: 'subtitles', autoPauseVideo: true });
  const video = pack('A');
  video.cues[1] = { ...video.cues[1], startMs: 28000, endMs: 29600 };
  controller.handleVideoTranscript(video);
  await flush();
  expect(ai.openaiTranslateText).toHaveBeenCalledTimes(2);
  expect(subtitles()).toEqual([[11, 'A0', 'first']]);
  expect(messages.filter(m => m.type === 'OFFSCREEN_VIDEO_CONTROL').map(m => m.action))
    .toEqual(['pause', 'play']);
  later.resolve('second');
  await tick(28000);
  expect(subtitles()).toEqual([[11, 'A0', 'first'], [11, 'A1', 'second']]);
});

function tick(currentTimeMs = 0, playbackRate = 1) {
  controller.handleVideoSync({
    videoId: 'A', currentTimeMs, playbackRate, paused: false, event: 'timeupdate',
  });
  return flush();
}

it('skips an empty local translation once even when the Gemini voice is on cooldown', async () => {
  const lines: string[] = [];
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: WorkerResponse }) => void;
    terminate = vi.fn();
    postMessage(req: WorkerRequest) {
      let data: unknown = { espeakVoice: 'fa' };
      if (req.type === 'TRANSLATE') {
        lines.push(req.text);
        // Bound the regression even if the same cue is selected in a tight loop.
        data = req.text === 'A1' && lines.length < 6 ? '' : 'spoken';
      }
      this.onmessage({ data: { type: 'RESULT', id: req.id, ok: true, data } });
    }
  });
  ai.geminiSynthesizeSpeech.mockRejectedValue(new Error('429 quota exceeded. Please retry in 7s'));
  await start(11, { ...captions, mtProvider: 'local', ttsProvider: 'gemini' });
  controller.handleVideoTranscript(pack('A'));
  await flush();
  await tick(2000);
  expect(controller.getStateSnapshot().apiUsage?.cooldownUntilMs).toBeGreaterThan(Date.now());
  expect(lines).toEqual(['A0', 'A1']);
  expect(ai.geminiSynthesizeSpeech).toHaveBeenCalledOnce();
});

it('paces network failures across time updates and lets a recovered provider try again', async () => {
  ai.openaiTranslateText.mockRejectedValueOnce(new Error('offline'));
  await start(11, { ...captions, autoPauseVideo: true });
  controller.handleVideoTranscript(pack('A'));
  await flush();
  for (let i = 0; i < 10; i++) await tick();
  expect(ai.openaiTranslateText).toHaveBeenCalledOnce();
  expect(messages.filter(m => m.type === 'OFFSCREEN_VIDEO_CONTROL').at(-1)?.action).toBe('play');
  await vi.advanceTimersByTimeAsync(1100);
  await tick();
  expect(ai.openaiTranslateText).toHaveBeenCalledTimes(3);
  expect(subtitles()).toEqual([[11, 'A0', 'current']]);
});

it('honours a provider retry deadline even when video updates keep arriving', async () => {
  const { CloudRequestError } = await import('../src/engines/online/cloud-request');
  ai.openaiTranslateText.mockRejectedValueOnce(new CloudRequestError('busy', 429, 12));
  await start(11, captions);
  controller.handleVideoTranscript(pack('A'));
  await flush();
  await vi.advanceTimersByTimeAsync(11999);
  await tick();
  expect(ai.openaiTranslateText).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  await tick();
  expect(subtitles()).toEqual([[11, 'A0', 'current']]);
});

it('does not fall back to paid single calls after a batch is denied', async () => {
  const { CloudRequestError } = await import('../src/engines/online/cloud-request');
  const denied = new CloudRequestError('Gemini API error (403)', 403);
  ai.geminiTranslateBatch.mockRejectedValueOnce(denied).mockResolvedValue(['ok', 'ok']);
  const settings = { ...captions, mtProvider: 'gemini', outputMode: 'subtitles' } as const;
  await start(11, settings);
  controller.handleVideoTranscript(pack('A'));
  await vi.advanceTimersByTimeAsync(60000);
  await tick();
  expect(ai.geminiTranslateBatch).toHaveBeenCalledOnce();
  expect(ai.geminiTranslateText).not.toHaveBeenCalled();
  expect(controller.getStateSnapshot().lastError).toBeTruthy();
  controller.updateSettings({ ...settings, geminiApiKey: 'replacement' });
  await flush();
  expect(ai.geminiTranslateBatch).toHaveBeenCalledTimes(2);
  expect(subtitles()).toEqual([[11, 'A0', 'ok']]);
});

it('ignores a late Gemini error after replacing the transcript without stopping', async () => {
  const old = deferred<string>();
  ai.geminiTranslateText.mockReturnValueOnce(old.promise);
  ai.geminiTranslateBatch.mockResolvedValue(['new0', 'new1']);
  await start(11, { ...captions, mtProvider: 'gemini', outputMode: 'subtitles' });
  const first = pack('A');
  first.cues.pop();
  controller.handleVideoTranscript(first);
  await flush();
  expect(ai.geminiTranslateText).toHaveBeenCalledOnce();
  controller.handleVideoTranscript(pack('B'));
  await flush();
  old.reject(new Error('429 quota exceeded. Please retry in 7s'));
  await flush();
  expect(subtitles()).toEqual([[11, 'B0', 'new0']]);
  expect(controller.getStateSnapshot().apiUsage?.cooldownUntilMs).toBe(0);
});

it('adjusts cached online clips to the video speed without another voice request', async () => {
  decode.mockResolvedValue({ duration: 1 });
  await start(11, { ...captions, smartSyncPause: false });
  controller.handleVideoTranscript(pack('A'));
  await flush();
  expect(ai.openaiSynthesizeSpeech).toHaveBeenCalledTimes(2);
  const first = play.mock.contexts[0] as AudioBufferSourceNode;
  first.onended?.call(first, new Event('ended'));
  await tick(2000, 1.25);
  expect(play.mock.contexts[1]).toMatchObject({ playbackRate: { value: 1.25 } });
  expect(ai.openaiSynthesizeSpeech).toHaveBeenCalledTimes(2);
});

it('does not publish an older hardware scan after B finished loading', async () => {
  const scan = deferred<{ models: {}; totalCachedBytes: number }>();
  ai.inspectModelCache.mockReturnValueOnce(scan.promise);
  await start(11, { asrProvider: 'local' });
  expect(ai.inspectModelCache).toHaveBeenCalledOnce();
  await controller.stopCapture();
  await start(22);
  expect(controller.getStateSnapshot().storage?.totalCachedBytes).toBe(42);
  scan.resolve({ models: {}, totalCachedBytes: 11 });
  await flush();
  expect(controller.getStateSnapshot().storage?.totalCachedBytes).toBe(42);
});

it('a delayed close cannot overwrite a newer start', async () => {
  await start(11);
  const closing = deferred<void>();
  closeContext.mockReturnValueOnce(closing.promise);
  const stopping = controller.stopCapture();
  await start(22);
  closing.resolve();
  await stopping;
  expect(controller.getStateSnapshot()).toMatchObject({ activeTabId: 22, isRunning: true });
});

it('stops cleanly during worker initialization for a settings change', async () => {
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class { postMessage() {} terminate = terminate; });
  await start(11);
  controller.updateSettings({ ...live, asrProvider: 'local', asrModelId: 'other' });
  await flush();
  await controller.stopCapture();
  await start(22);
  expect(terminate).toHaveBeenCalledOnce();
  expect(controller.getStateSnapshot()).toMatchObject({ status: 'listening', lastError: null });
});

async function startLocalAudio(freeMB: number | null, cached = true, gpu = true) {
  const pending = new Map<string, (error?: string) => void>();
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: WorkerResponse }) => void;
    terminate = terminate;
    postMessage(req: WorkerRequest) {
      const finish = (error?: string) => this.onmessage({ data: error
        ? { type: 'RESULT', id: req.id, ok: false, error }
        : { type: 'RESULT', id: req.id, ok: true, data: { espeakVoice: 'fa' } }
      });
      if (req.type === 'PRELOAD_ASR' || req.type === 'PRELOAD_MT_TTS') pending.set(req.type, finish);
      else finish();
    }
  });
  vi.stubGlobal('navigator', {
    userAgent: 'Chrome/159', mediaDevices: { getUserMedia },
    gpu: { requestAdapter: async () => gpu ? { info: {}, features: new Set() } : null },
  });
  ai.inspectModelCache.mockResolvedValue({
    models: { [DEFAULT_SETTINGS.asrModelId]: { cached }, 'tiny-ava-v2': { cached: true } },
    totalCachedBytes: 123,
  });
  const settings = { ...DEFAULT_SETTINGS, translationSourceMode: 'live-audio' } as const;
  await controller.startCapture('stream', 11, settings, false,
    freeMB === null ? null : { totalMB: 16000, freeMB });
  await flush();
  return { pending, terminate };
}

it.each(['PRELOAD_ASR', 'PRELOAD_MT_TTS'])('waits for both cached workers when %s finishes first', async first => {
  const { pending } = await startLocalAudio(8192);
  expect([...pending.keys()]).toEqual(['PRELOAD_ASR', 'PRELOAD_MT_TTS']);
  pending.get(first)!();
  await flush();
  expect(controller.getStateSnapshot().isDownloading).toBe(true);
  expect(controller.getStateSnapshot().status).not.toBe('listening');
  pending.get(first === 'PRELOAD_ASR' ? 'PRELOAD_MT_TTS' : 'PRELOAD_ASR')!();
  await flush();
  expect(controller.getStateSnapshot()).toMatchObject({
    status: 'listening', isDownloading: false, lastError: null,
  });
});

it.each([
  [512, true, true], [null, true, true], [8192, false, true], [8192, true, false],
] as const)('loads in sequence with freeMB=%s, cached=%s and WebGPU=%s', async (freeMB, cached, gpu) => {
  const { pending } = await startLocalAudio(freeMB, cached, gpu);
  expect([...pending.keys()]).toEqual(['PRELOAD_ASR']);
  pending.get('PRELOAD_ASR')!();
  await flush();
  pending.get('PRELOAD_MT_TTS')!();
  await flush();
  expect(controller.getStateSnapshot().status).toBe('listening');
});

it.each(['cancel', 'PRELOAD_ASR', 'PRELOAD_MT_TTS'])('retires both startup workers on %s', async action => {
  const { pending, terminate } = await startLocalAudio(8192);
  expect(pending.size).toBe(2);
  if (action === 'cancel') await controller.cancelDownload();
  else pending.get(action)!('load failed');
  await flush();
  expect(terminate).toHaveBeenCalledTimes(2);
  expect(controller.getStateSnapshot()).toMatchObject({
    isRunning: false, isDownloading: false, lastError: action === 'cancel' ? null : 'load failed',
  });
  const snapshot = controller.getStateSnapshot();
  for (const complete of pending.values()) complete();
  await flush();
  expect(controller.getStateSnapshot()).toEqual(snapshot);
});

function holdAsrPreload() {
  const workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage!: (event: { data: WorkerResponse }) => void;
    onerror!: (event: { message: string }) => void;
    preloadId = 0;
    constructor() { workers.push(this); }
    terminate = vi.fn();
    postMessage(req: WorkerRequest) {
      if (req.type === 'PRELOAD_ASR') this.preloadId = req.id;
      else this.onmessage({ data: { type: 'RESULT', id: req.id, ok: true, data: true } });
    }
  }
  vi.stubGlobal('Worker', FakeWorker);
  return workers;
}

it('releases the track and automatic pause when cancelling a capture preload', async () => {
  const track = stream();
  const workers = holdAsrPreload();
  getUserMedia.mockResolvedValueOnce(track);
  await start(11, { asrProvider: 'local', autoPauseVideo: true });
  expect(workers[0].preloadId).toBeGreaterThan(0);
  await controller.cancelDownload();
  await flush();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(controller.getStateSnapshot()).toMatchObject({ isRunning: false, isDownloading: false });
  expect(messages.filter(m => m.type === 'OFFSCREEN_VIDEO_CONTROL').map(m => m.action))
    .toEqual(['pause', 'resume']);
});

it('ends capture if the user cancels Whisper after the caption deadline', async () => {
  const track = stream();
  const workers = holdAsrPreload();
  getUserMedia.mockResolvedValueOnce(track);
  await start(11, { ...captions, asrProvider: 'local', autoPauseVideo: true });
  expect(workers).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(6100);
  expect(workers[0].preloadId).toBeGreaterThan(0);
  await controller.cancelDownload();
  await flush();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(controller.getStateSnapshot()).toMatchObject({
    isRunning: false, isDownloading: false, activeTabId: null,
  });
  expect(messages.filter(m => m.type === 'OFFSCREEN_VIDEO_CONTROL').map(m => m.action))
    .toEqual(['pause', 'resume']);
});

it('releases a loaded recognizer on late captions and loads it again for live audio', async () => {
  const workers = holdAsrPreload();
  const local = { ...captions, asrProvider: 'local', outputMode: 'subtitles' } as const;
  await start(11, local);
  await vi.advanceTimersByTimeAsync(6100);
  const [worker] = workers;
  worker.onmessage({ data: { type: 'PROGRESS', progress: {
    stage: 'asr', modelId: local.asrModelId, device: 'webgpu', status: 'ready', progress: 100,
  } } });
  worker.onmessage({ data: { type: 'RESULT', id: worker.preloadId, ok: true, data: true } });
  await flush();
  expect(controller.getStateSnapshot().status).toBe('listening');
  controller.handleVideoTranscript(pack('A'));
  await flush();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(controller.getStateSnapshot().models?.asr).toEqual({
    stage: 'asr', modelId: 'youtube-srt', status: 'ready', progress: 100,
  });
  controller.updateSettings({ ...local, translationSourceMode: 'live-audio' });
  await flush();
  expect(workers[1].preloadId).toBeGreaterThan(0);
  workers[1].onmessage({ data: { type: 'RESULT', id: workers[1].preloadId, ok: true, data: true } });
  await flush();
  expect(controller.getStateSnapshot()).toMatchObject({ status: 'listening', lastError: null });
});

it('leaves a standalone download and its warm worker intact across start and stop', async () => {
  const workers = holdAsrPreload();
  const settings = { ...live, asrProvider: 'local' } as const;
  const download = controller.preloadModels(settings);
  await flush();
  const worker = workers[0];
  await start(11, settings);
  await controller.stopCapture();
  worker.onmessage({ data: { type: 'RESULT', id: worker.preloadId, ok: true, data: true } });
  await download;
  await start(22, settings);
  expect(workers).toHaveLength(1);
  expect(worker.terminate).not.toHaveBeenCalled();
  expect(controller.getStateSnapshot()).toMatchObject({ activeTabId: 22, status: 'listening' });
});

it('ignores a retired worker’s progress, failure and result during B preload', async () => {
  const workers = holdAsrPreload();
  await start(11, { asrProvider: 'local' });
  const a = workers[0];
  expect(a.preloadId).toBeGreaterThan(0);
  a.onmessage({ data: { type: 'PROGRESS', progress: {
    stage: 'asr', modelId: 'old', status: 'downloading', progress: 10,
  } } });
  await controller.stopCapture();
  await start(22, { asrProvider: 'local', asrModelId: 'other' });
  expect(a.terminate).toHaveBeenCalledOnce();
  expect(controller.getStateSnapshot().telemetry?.modelsMemoryState).toBe('unloaded');
  const before = controller.getStateSnapshot();
  a.onmessage({ data: { type: 'PROGRESS', progress: {
    stage: 'asr', modelId: 'old', status: 'downloading', progress: 50,
  } } });
  a.onerror({ message: 'A crashed' });
  a.onmessage({ data: { type: 'RESULT', id: a.preloadId, ok: true, data: true } });
  await flush();
  expect(controller.getStateSnapshot()).toEqual(before);
  const b = workers[1];
  b.onmessage({ data: { type: 'RESULT', id: b.preloadId, ok: true, data: true } });
  await flush();
  expect(controller.getStateSnapshot()).toMatchObject({ activeTabId: 22, status: 'listening' });
});

it('goes on loading the same model for B after A stopped', async () => {
  const workers = holdAsrPreload();
  await start(11, { asrProvider: 'local' });
  await controller.stopCapture();
  await start(22, { asrProvider: 'local' });
  expect(controller.getStateSnapshot().status).not.toBe('listening');
  const [worker] = workers;
  worker.onmessage({ data: { type: 'RESULT', id: worker.preloadId, ok: true, data: true } });
  await flush();
  expect(workers).toHaveLength(1);
  expect(worker.terminate).not.toHaveBeenCalled();
  expect(controller.getStateSnapshot()).toMatchObject({ activeTabId: 22, status: 'listening' });
});

it('loads the models of B itself after the load of A failed', async () => {
  const workers = holdAsrPreload();
  await start(11, { asrProvider: 'local' });
  await controller.stopCapture();
  await start(22, { asrProvider: 'local' });
  const [worker] = workers;
  const { preloadId } = worker;
  worker.onmessage({ data: { type: 'RESULT', id: preloadId, ok: false, error: 'no network' } });
  await flush();
  expect(worker.preloadId).toBeGreaterThan(preloadId);
  worker.onmessage({ data: { type: 'RESULT', id: worker.preloadId, ok: true, data: true } });
  await flush();
  expect(controller.getStateSnapshot()).toMatchObject({
    isRunning: true, activeTabId: 22, status: 'listening', lastError: null,
  });
});

it('keeps Whisper while checking the next tab and releases it only when captions arrive', async () => {
  const requests: WorkerRequest[] = [];
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: WorkerResponse }) => void;
    terminate = terminate;
    postMessage(req: WorkerRequest) {
      requests.push(req);
      this.onmessage({ data: { type: 'RESULT', id: req.id, ok: true, data: true } });
    }
  });
  const local = { asrProvider: 'local', outputMode: 'subtitles' } as const;
  await start(11, local);
  await controller.stopCapture();
  await start(22, { ...local, translationSourceMode: 'srt-lookahead' });
  await vi.advanceTimersByTimeAsync(6500);
  expect(requests.filter(req => req.type === 'INIT_ENV')).toHaveLength(1);
  expect(terminate).not.toHaveBeenCalled();
  await controller.stopCapture();
  await start(33, { ...local, translationSourceMode: 'srt-lookahead' });
  controller.handleVideoTranscript(pack('B'));
  await vi.advanceTimersByTimeAsync(300);
  expect(terminate).toHaveBeenCalledOnce();
});

it('keeps the local translation model after a stop in the middle of a line', async () => {
  const requests: WorkerRequest[] = [];
  const terminate = vi.fn();
  let answer!: (id: number, data: unknown) => void;
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: WorkerResponse }) => void;
    terminate = terminate;
    postMessage(req: WorkerRequest) {
      requests.push(req);
      answer = (id, data) => this.onmessage({ data: { type: 'RESULT', id, ok: true, data } });
      if (req.type !== 'TRANSLATE') answer(req.id, { espeakVoice: 'fa' });
    }
  });
  const getLines = () => requests.filter(({ type }) => type === 'TRANSLATE');
  const local = { mtProvider: 'local', outputMode: 'subtitles' } as const;
  await start(11, local);
  speak();
  await flush();
  expect(getLines()).toHaveLength(1);
  await controller.stopCapture();
  await start(22, local);
  speak();
  await flush();
  // The model still works on the line of A. Two lines at once could make it fail
  expect(getLines()).toHaveLength(1);
  answer(getLines()[0].id, 'stale');
  await flush();
  expect(subtitles()).toEqual([]);
  expect(getLines()).toHaveLength(2);
  answer(getLines()[1].id, 'current');
  await flush();
  expect(subtitles()).toEqual([[22, 'speech', 'current']]);
  expect(terminate).not.toHaveBeenCalled();
  expect(requests.filter(({ type }) => type === 'PRELOAD_MT_TTS')).toHaveLength(1);
});

it('does not add the last caption of A to the session report of B', async () => {
  const voice = deferred<ArrayBuffer>();
  ai.openaiSynthesizeSpeech.mockReturnValueOnce(voice.promise);
  await start(11, { translationSourceMode: 'srt-lookahead' });
  controller.handleVideoTranscript(pack('A'));
  await flush();
  expect(ai.openaiSynthesizeSpeech).toHaveBeenCalledOnce();
  await controller.stopCapture();
  await start(22);
  messages.length = 0;
  voice.resolve(new ArrayBuffer(100));
  await flush();
  await controller.stopCapture();
  const report = messages.find(m => m.type === 'OFFSCREEN_SESSION_RECORD');
  expect(report?.record.translationMs.count).toBe(0);
  expect(subtitles()).toEqual([]);
});
