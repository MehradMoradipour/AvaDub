import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkerRequest, WorkerResponse } from '../src/offscreen/ai-worker';
import type { VideoContextPack } from '../src/shared/transcript';
import { DEFAULT_SETTINGS } from '../src/shared/types';
import type {
  AvaDubSettings,
  ExtensionStateSnapshot,
  RuntimeMessage,
  VideoSyncPayload,
} from '../src/shared/types';

const ai = vi.hoisted(() => ({
  inspectModelCache: vi.fn(async () => ({ models: {}, totalCachedBytes: 42 })),
  openaiTranscribeAudio: vi.fn(),
  openaiTranslateText: vi.fn(),
  openaiSynthesizeSpeech: vi.fn(),
  geminiTranslateBatch: vi.fn(),
}));
vi.mock('../src/engines/cloud-providers', () => ai);
vi.mock('../src/engines/gemini-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/engines/gemini-engine')>()),
  geminiTranslateBatch: ai.geminiTranslateBatch,
}));
vi.mock('../src/engines/model-cache', () => ({
  inspectModelCache: ai.inspectModelCache,
}));
vi.mock('../src/audio/silero-vad', () => ({
  SileroVadEngine: class {
    async init() { return false; }
    resetState() {}
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// Exercise the real offscreen controller and its queues. Inject already-segmented PCM.
let controller: {
  startCapture(stream: string, tab: number, settings: AvaDubSettings): Promise<void>;
  stopCapture(): Promise<number>;
  cancelDownload(): Promise<void>;
  preloadTier(tier: AvaDubSettings['tier'], settings: AvaDubSettings): Promise<void>;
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
  await controller.startCapture(String(tab), tab, { ...live, ...settings });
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
    audioWorklet = { addModule: async () => {} };
    createGain() { return { connect() {}, disconnect() {}, gain: { setTargetAtTime() {} } }; }
    createMediaStreamSource() { return { connect() {} }; }
    decodeAudioData = decode;
    createBufferSource() { return { connect() {}, playbackRate: {}, start: play }; }
    close = closeContext;
  });
  await import('../src/offscreen/offscreen');
  controller = (globalThis as unknown as { __avadubController: typeof controller }).__avadubController;
});

afterEach(async () => {
  await controller.stopCapture();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('publishes the new owner before acknowledging capture, even with no popup', async () => {
  await start(11);
  messages.length = 0;
  await controller.startCapture('stream', 22, live);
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

it('does not publish an older hardware scan after B finished loading', async () => {
  const scan = deferred<{ models: {}; totalCachedBytes: number }>();
  ai.inspectModelCache.mockReturnValueOnce(scan.promise);
  await start(11);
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

it('leaves a standalone download and its warm worker intact across start and stop', async () => {
  const workers = holdAsrPreload();
  const settings = { ...live, asrProvider: 'local' } as const;
  const download = controller.preloadTier(settings.tier, settings);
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
  expect(controller.getStateSnapshot().telemetry?.modelsMemoryState).toBe('unloaded');
  await start(22, { asrProvider: 'local' });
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
