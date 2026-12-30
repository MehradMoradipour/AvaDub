import { afterEach, beforeEach, expect, vi } from 'vitest';
import { detectSpeakerGender } from '../../src/audio/voice-gender';
import { pcmToWavBuffer } from '../../src/audio/wav';
import type { VideoContextPack } from '../../src/shared/captions/transcript';
import type { RuntimeMessage, VideoSyncPayload } from '../../src/shared/messages';
import { type AvaDubSettings, DEFAULT_SETTINGS } from '../../src/shared/settings';
import type {
  DeviceMemory,
  ExtensionStateSnapshot,
  PipelineStage,
  SpeakerInfo,
} from '../../src/shared/types';

/** Plays a made-up video against the real dub engine. Only models and browser are replaced. */

const RATE = 16000;
const TICK_MS = 50;
export const WOMAN = 210;
export const MAN = 110;
export const SECOND_MAN = 135;
export const PARISA = DEFAULT_SETTINGS.femaleVoiceId;
export const PERSIAN_MAN = DEFAULT_SETTINGS.maleVoiceId;
export const GANJI = 'fa_IR-ganji-medium';
const voices = [PARISA, PERSIAN_MAN, GANJI, 'en_US-hfc_female-medium', 'fa_IR-magnoliasis-medium'];

export interface Line {
  startMs: number;
  endMs: number;
  pitch: number;
}

interface Request {
  id: number;
  type: string;
  [key: string]: unknown;
}

/** The address the engine sees on messages of the background script. */
const BACKGROUND = 'chrome-extension://avadub/background.js';

type Listener = (
  message: RuntimeMessage,
  sender: unknown,
  respond: (answer?: unknown) => void
) => boolean;

function createReplay() {
  return {
    played: [] as Array<{ line: number; voice: string; atMs: number; durationMs: number }>,
    video: { timeMs: 0, paused: false, pausedMs: 0, rate: 1 },
    speakers: [] as SpeakerInfo[],
    /** Volume of the original sound. */
    gain: 1,
    clipMsPerLine: 3000,
    hasSpeakerModel: true,
    transcribed: 0,
    loaded: [] as string[],
    /** What the engine told the background worker. */
    sent: [] as RuntimeMessage[],
    /** What the engine asked the models, and the workers that run them. */
    requests: [] as Request[],
    workers: [] as FakeWorker[],
    /** Lets a request to a model fail with the returned text. */
    failWith: (_request: Request): string | undefined => undefined,
    /** Changes what the listening model hears. */
    hear: (line: number) => `${line} is what this person said`,
    /** Answers a request to Gemini. All other addresses are offline. */
    gemini: (_body: string): { status: number; json: unknown } => ({ status: 503, json: {} }),
    /** Lines that the voice of the browser spoke. */
    systemVoice: [] as Array<{ text: string; lang: string; rate: number }>,
  };
}

export let replay = createReplay();
let listener: Listener;
let worklet: { port: { onmessage: ((event: { data: Float32Array }) => void) | null } };

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  isRunning = true;
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private url: string) {
    replay.workers.push(this);
  }

  terminate() {
    this.isRunning = false;
    this.onmessage = null;
  }

  private reportReady(stage: PipelineStage, modelId: unknown) {
    this.onmessage?.({
      data: { type: 'PROGRESS', progress: { stage, modelId, status: 'ready', progress: 100 } },
    });
  }

  postMessage(req: Request) {
    replay.requests.push(req);
    if (this.url.includes('speaker')) expect(['INIT_ENV', 'MAKE_VOICE_PRINT']).toContain(req.type);
    this.turn = this.turn.then(async () => {
      const error = replay.failWith(req);
      let ok = error === undefined;
      let data: unknown = true;
      if (req.type === 'INIT_TTS_ONLY') replay.loaded.push(req.ttsModelId as string);
      if (this.url.includes('speaker') && req.type === 'INIT_ENV') replay.loaded.push('speaker model');
      if (this.url.includes('speaker') && !replay.hasSpeakerModel) ok = false;
      else if (req.type === 'PRELOAD_ASR') this.reportReady('asr', req.asrModelId);
      else if (req.type === 'PRELOAD_MT_TTS') {
        if (req.needMt) this.reportReady('mt', req.mtModelId);
        if (req.needTts) this.reportReady('tts', req.ttsModelId);
        data = { espeakVoice: 'fa' };
      } else if (req.type === 'INIT_TTS_ONLY') {
        await delay(900);
        data = { espeakVoice: 'fa' };
      } else if (req.type === 'TRANSCRIBE') {
        await delay(600);
        data = { text: replay.hear(replay.transcribed++), language: 'en' };
      } else if (req.type === 'TRANSLATE') {
        await delay(400);
        data = req.text;
      } else if (req.type === 'ADD_NEURAL_EZAFE') data = req.text;
      else if (req.type === 'CHECK_MODEL_LINK') data = { ok: true, link: req.link };
      else if (req.type === 'READ_TEXT') {
        data = [parseInt(req.text as string, 10), ...Array(39).fill(1)];
      }
      else if (req.type === 'SYNTHESIZE_PHONEMES') {
        await delay(500);
        const samples = new Float32Array((replay.clipMsPerLine / (req.rate as number)) * 22.05);
        samples[0] = (req.phonemeIds as number[])[0] / 1000;
        samples[1] = voices.indexOf(req.ttsModelId as string) / 1000;
        data = pcmToWavBuffer(samples, 22050);
      } else if (req.type === 'MAKE_VOICE_PRINT') {
        await delay(250);
        const { f0Hz } = detectSpeakerGender(req.pcm16k as Float32Array);
        const distance = [WOMAN, MAN, SECOND_MAN].map((pitch) => Math.abs(pitch - f0Hz));
        const closest = distance.indexOf(Math.min(...distance));
        data = Float32Array.from({ length: 3 }, (_, i) => (i === closest ? 1 : 0.1));
      }
      this.onmessage?.({
        data: { id: req.id, type: 'RESULT', ok, ...(ok ? { data } : { error: error ?? 'no network' }) },
      });
    });
  }
}

class FakeAudioContext {
  sampleRate = RATE;
  state = 'running';
  destination = {};
  audioWorklet = { addModule: async () => {} };
  get currentTime() {
    return performance.now() / 1000;
  }
  createGain() {
    const node = { value: 1, setTargetAtTime: () => {} };
    return { gain: node, connect: () => {}, disconnect: () => {} };
  }
  createMediaStreamSource() {
    return {
      connect: (target: { gain?: { setTargetAtTime: (value: number) => void } }) => {
        if (target.gain) target.gain.setTargetAtTime = (value) => (replay.gain = value);
      },
    };
  }
  async decodeAudioData(wav: ArrayBuffer) {
    const view = new DataView(wav);
    return {
      duration: (wav.byteLength - 44) / 2 / 22050,
      line: Math.round((view.getInt16(44, true) / 32767) * 1000),
      voice: voices[Math.round((view.getInt16(46, true) / 32767) * 1000)],
    };
  }
  createBufferSource() {
    const source = {
      buffer: null as null | { duration: number; line: number; voice: string },
      playbackRate: { value: 1 },
      onended: null as null | (() => void),
      connect: () => {},
      stop: () => source.onended?.(),
      start: () => {
        const { duration, line, voice } = source.buffer!;
        replay.played.push({ line, voice, atMs: replay.video.timeMs, durationMs: duration * 1000 });
        setTimeout(() => source.onended?.(), duration * 1000);
      },
    };
    return source;
  }
  async close() {}
}

export function send(message: RuntimeMessage) {
  listener(message, { url: BACKGROUND }, () => {});
}

/** The answer, or `null` when the engine does not answer this message. */
export function ask(message: RuntimeMessage, url = BACKGROUND): Promise<unknown> {
  return new Promise((resolve) => {
    let isAnswered = false;
    const waits = listener(message, { url }, (answer) => {
      isAnswered = true;
      resolve(answer);
    });
    if (!waits && !isAnswered) resolve(null);
  });
}

export async function getState(): Promise<ExtensionStateSnapshot> {
  return ((await ask({ type: 'OFFSCREEN_GET_STATE' })) as { state: ExtensionStateSnapshot }).state;
}

export function sync(event: VideoSyncPayload['event']) {
  const { timeMs, rate } = replay.video;
  send({
    type: 'OFFSCREEN_VIDEO_SYNC',
    sync: {
      videoId: 'v',
      currentTimeMs: timeMs,
      paused: event === 'pause',
      playbackRate: rate,
      event,
    },
  });
}

/** The sound of the video at its current time. */
function getSound(lines: Line[]): Float32Array {
  const { video } = replay;
  const pcm = new Float32Array((TICK_MS * RATE) / 1000);
  const line = lines.find(({ startMs, endMs }) => startMs <= video.timeMs && video.timeMs < endMs);
  if (!line || video.paused) return pcm;
  for (let i = 0; i < pcm.length; i++) {
    const t = video.timeMs / 1000 + i / RATE;
    for (const n of [1, 2, 3]) pcm[i] += (0.03 / n) * Math.sin(2 * Math.PI * line.pitch * n * t);
  }
  return pcm;
}

export async function start(
  lines: Line[],
  settings: Partial<AvaDubSettings> = {},
  hasCaptions = true,
  memory: DeviceMemory | null = null
) {
  send({
    type: 'OFFSCREEN_START_CAPTURE',
    streamId: 's',
    tabId: 1,
    settings: { ...DEFAULT_SETTINGS, autoGenderVoice: true, ...settings },
    captionsPossible: hasCaptions,
    memory,
  });
  await vi.advanceTimersByTimeAsync(300);
  if (!hasCaptions) return;
  send({ type: 'OFFSCREEN_VIDEO_TRANSCRIPT', pack: transcript(lines) });
}

export function transcript(lines: Line[]): VideoContextPack {
  return {
    videoId: 'v',
    title: 'Test',
    lang: 'en',
    glossary: [],
    cues: lines.map(({ startMs, endMs }, index) => ({ index, startMs, endMs, text: `${index}` })),
  };
}

export async function step(lines: Line[]) {
  const { video } = replay;
  worklet.port.onmessage?.({ data: getSound(lines) });
  if (video.paused) {
    video.pausedMs += TICK_MS;
  } else {
    video.timeMs += TICK_MS;
    if (video.timeMs % 250 === 0) sync('timeupdate');
  }
  await vi.advanceTimersByTimeAsync(TICK_MS);
}

/** Plays the video up to the given time. */
export async function playTo(lines: Line[], videoMs: number) {
  const { video } = replay;
  for (let i = 0; video.timeMs < videoMs; i++) {
    if (i > 5000) throw new Error(`The video is stuck at ${video.timeMs} ms`);
    await step(lines);
  }
}

export function makeLines(pitches: number[], lineMs = 3500, gapMs = 300): Line[] {
  return pitches.map((pitch, i) => {
    const startMs = 1000 + i * (lineMs + gapMs);
    return { startMs, endMs: startMs + lineMs, pitch };
  });
}

export const voiceOf = (line: number) =>
  replay.played.filter((clip) => clip.line === line).map((c) => c.voice);

/** Starts a fresh engine before each test and stops it afterwards. */
export function useReplay(): void {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    replay = createReplay();
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'avadub',
        getURL: (path: string) => path,
        onMessage: { addListener: (fn: typeof listener) => (listener = fn) },
        sendMessage: async (message: RuntimeMessage) => {
          const { video } = replay;
          replay.sent.push(message);
          if (message.type === 'OFFSCREEN_VIDEO_CONTROL') {
            const wasPaused = video.paused;
            video.paused = message.action === 'pause';
            if (wasPaused && !video.paused) setTimeout(() => sync('play'), 10);
          } else if (message.type === 'OFFSCREEN_STATE_EVENT') {
            replay.speakers = message.state.telemetry?.speakers ?? replay.speakers;
          }
        },
      },
    });
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        port = { onmessage: null };
        constructor() {
          worklet = this;
        }
        disconnect() {}
      }
    );
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.startsWith('wasm/')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
      if (!url.includes('googleapis.com')) throw new Error('offline');
      const { status, json } = replay.gemini(String(init?.body));
      return Response.json(json, { status });
    });
    vi.spyOn(WebAssembly, 'compile').mockResolvedValue({} as WebAssembly.Module);
    vi.stubGlobal('createPiperPhonemize', async ({ print }: { print: (line: string) => void }) => ({
      callMain: (args: string[]) => {
        const [{ text }] = JSON.parse(args[3]) as [{ text: string }];
        print(JSON.stringify({ phoneme_ids: [parseInt(text, 10), ...Array(39).fill(1)] }));
      },
    }));
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [] }) },
    });
    vi.stubGlobal('speechSynthesis', {
      speak: (utterance: { text: string; lang: string; rate: number; onend?: () => void }) => {
        replay.systemVoice.push(utterance);
        setTimeout(() => utterance.onend?.(), replay.clipMsPerLine);
      },
      cancel: () => {},
    });
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        constructor(public text: string) {}
      }
    );
    vi.doMock('../../src/shared/persian/persian', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/shared/persian/persian')>()),
      preparePersianForTts: (text: string) => text,
      preparePersianForReading: (text: string) => text,
    }));
    await import('../../src/offscreen/offscreen');
  });

  afterEach(async () => {
    send({ type: 'OFFSCREEN_STOP_CAPTURE' });
    await vi.advanceTimersByTimeAsync(10);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
}
