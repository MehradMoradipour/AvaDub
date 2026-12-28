import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectSpeakerGender } from '../src/audio/voice-gender';
import { pcmToWavBuffer } from '../src/audio/wav';
import {
  DEFAULT_SETTINGS,
  type AvaDubSettings,
  type RuntimeMessage,
  type SpeakerInfo,
} from '../src/shared/types';

/** Plays a made-up video against the real dub engine. Only models and browser are replaced. */

const RATE = 16000;
const TICK_MS = 50;
const WOMAN = 210;
const MAN = 110;
const SECOND_MAN = 135;
const PARISA = DEFAULT_SETTINGS.femaleVoiceId;
const PERSIAN_MAN = DEFAULT_SETTINGS.maleVoiceId;
const GANJI = 'fa_IR-ganji-medium';
const voices = [PARISA, PERSIAN_MAN, GANJI, 'en_US-hfc_female-medium', 'fa_IR-magnoliasis-medium'];

interface Line {
  startMs: number;
  endMs: number;
  pitch: number;
}

let listener: (message: RuntimeMessage, sender: unknown, respond: () => void) => boolean;
let worklet: { port: { onmessage: ((event: { data: Float32Array }) => void) | null } };
let played: Array<{ line: number; voice: string; atMs: number; durationMs: number }>;
let video: { timeMs: number; paused: boolean; pausedMs: number };
let speakers: SpeakerInfo[];
let gain: number;
let clipMsPerLine: number;
let hasSpeakerModel: boolean;
let transcribed: number;
let loaded: string[];

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private url: string) {}

  terminate() {
    this.onmessage = null;
  }

  postMessage(req: { id: number; type: string; [key: string]: unknown }) {
    if (this.url.includes('speaker')) expect(['INIT_ENV', 'MAKE_VOICE_PRINT']).toContain(req.type);
    this.turn = this.turn.then(async () => {
      let ok = true;
      let data: unknown = true;
      if (req.type === 'INIT_TTS_ONLY') loaded.push(req.ttsModelId as string);
      if (this.url.includes('speaker') && req.type === 'INIT_ENV') loaded.push('speaker model');
      if (this.url.includes('speaker') && !hasSpeakerModel) ok = false;
      else if (req.type === 'PRELOAD_MT_TTS') data = { espeakVoice: 'fa' };
      else if (req.type === 'INIT_TTS_ONLY') {
        await delay(900);
        data = { espeakVoice: 'fa' };
      } else if (req.type === 'TRANSCRIBE') {
        await delay(600);
        data = { text: `${transcribed++} is what this person said`, language: 'en' };
      } else if (req.type === 'TRANSLATE') {
        await delay(400);
        data = req.text;
      } else if (req.type === 'ADD_NEURAL_EZAFE') data = req.text;
      else if (req.type === 'READ_TEXT') {
        data = [parseInt(req.text as string, 10), ...Array(39).fill(1)];
      }
      else if (req.type === 'SYNTHESIZE_PHONEMES') {
        await delay(500);
        const samples = new Float32Array((clipMsPerLine / (req.rate as number)) * 22.05);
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
        data: { id: req.id, type: 'RESULT', ok, ...(ok ? { data } : { error: 'no network' }) },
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
        if (target.gain) target.gain.setTargetAtTime = (value) => (gain = value);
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
        played.push({ line, voice, atMs: video.timeMs, durationMs: duration * 1000 });
        setTimeout(() => source.onended?.(), duration * 1000);
      },
    };
    return source;
  }
  async close() {}
}

function send(message: RuntimeMessage) {
  listener(message, {}, () => {});
}

function sync(event: 'timeupdate' | 'play' | 'seeked' | 'navigate') {
  send({
    type: 'OFFSCREEN_VIDEO_SYNC',
    sync: { videoId: 'v', currentTimeMs: video.timeMs, paused: false, playbackRate: 1, event },
  });
}

/** The sound of the video at its current time. */
function getSound(lines: Line[]): Float32Array {
  const pcm = new Float32Array((TICK_MS * RATE) / 1000);
  const line = lines.find(({ startMs, endMs }) => startMs <= video.timeMs && video.timeMs < endMs);
  if (!line || video.paused) return pcm;
  for (let i = 0; i < pcm.length; i++) {
    const t = video.timeMs / 1000 + i / RATE;
    for (const n of [1, 2, 3]) pcm[i] += (0.03 / n) * Math.sin(2 * Math.PI * line.pitch * n * t);
  }
  return pcm;
}

async function start(
  lines: Line[],
  settings: Partial<AvaDubSettings> = {},
  hasCaptions = true
) {
  send({
    type: 'OFFSCREEN_START_CAPTURE',
    streamId: 's',
    tabId: 1,
    settings: { ...DEFAULT_SETTINGS, autoGenderVoice: true, ...settings },
    captionsPossible: hasCaptions,
    memory: null,
  });
  await vi.advanceTimersByTimeAsync(300);
  if (!hasCaptions) return;
  send({
    type: 'OFFSCREEN_VIDEO_TRANSCRIPT',
    pack: {
      videoId: 'v',
      title: 'Test',
      lang: 'en',
      glossary: [],
      cues: lines.map(({ startMs, endMs }, index) => ({ index, startMs, endMs, text: `${index}` })),
    },
  });
}

async function step(lines: Line[]) {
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
async function playTo(lines: Line[], videoMs: number) {
  for (let i = 0; video.timeMs < videoMs; i++) {
    if (i > 5000) throw new Error(`The video is stuck at ${video.timeMs} ms`);
    await step(lines);
  }
}

function makeLines(pitches: number[], lineMs = 3500, gapMs = 300): Line[] {
  return pitches.map((pitch, i) => {
    const startMs = 1000 + i * (lineMs + gapMs);
    return { startMs, endMs: startMs + lineMs, pitch };
  });
}

const voiceOf = (line: number) => played.filter((clip) => clip.line === line).map((c) => c.voice);

describe('Dub of a video with captions', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    played = [];
    speakers = [];
    video = { timeMs: 0, paused: false, pausedMs: 0 };
    gain = 1;
    clipMsPerLine = 3000;
    hasSpeakerModel = true;
    transcribed = 0;
    loaded = [];
    vi.stubGlobal('chrome', {
      runtime: {
        getURL: (path: string) => path,
        onMessage: { addListener: (fn: typeof listener) => (listener = fn) },
        sendMessage: async (message: RuntimeMessage) => {
          if (message.type === 'OFFSCREEN_VIDEO_CONTROL') {
            const wasPaused = video.paused;
            video.paused = message.action === 'pause';
            if (wasPaused && !video.paused) setTimeout(() => sync('play'), 10);
          } else if (message.type === 'OFFSCREEN_STATE_EVENT') {
            speakers = message.state.telemetry?.speakers ?? speakers;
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
    vi.stubGlobal('fetch', async (url: string) => {
      if (!url.startsWith('wasm/')) throw new Error('offline');
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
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
    vi.doMock('../src/shared/persian', () => ({
      preparePersianForTts: (text: string) => text,
      preparePersianForReading: (text: string) => text,
    }));
    await import('../src/offscreen/offscreen');
  });

  afterEach(async () => {
    send({ type: 'OFFSCREEN_STOP_CAPTURE' });
    await vi.advanceTimersByTimeAsync(10);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('speaks every line in the voice of the person who says it', async () => {
    const lines = makeLines([
      MAN, WOMAN, WOMAN, MAN, WOMAN, MAN, MAN, MAN, WOMAN, MAN, WOMAN, WOMAN, WOMAN, MAN,
    ]);
    await start(lines);
    await playTo(lines, 55000);

    const expected = lines.map(({ pitch }) => (pitch === MAN ? PERSIAN_MAN : PARISA));
    expect(lines.map((_, i) => voiceOf(i)[0])).toEqual(expected);
    expect(speakers).toHaveLength(2);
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
    expect(speakers).toHaveLength(3);
  });

  it('tells men and women apart by the pitch without the speaker model', async () => {
    hasSpeakerModel = false;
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
      const clip = played.find((item) => item.line === i)!;
      expect(clip.voice).toBe(PERSIAN_MAN);
      if (i >= 4) expect(clip.atMs - line.startMs).toBeLessThan(400);
    }
  });

  it('joins two entries of the same person', async () => {
    const lines = makeLines([MAN, SECOND_MAN, MAN, SECOND_MAN, MAN, SECOND_MAN, MAN, SECOND_MAN]);
    await start(lines);
    await playTo(lines, 16100);
    expect(speakers).toHaveLength(2);
    expect(voiceOf(3)).toEqual([GANJI]);

    const [first, second] = speakers;
    send({ type: 'OFFSCREEN_MERGE_SPEAKERS', speakers: [first.id, second.id] });
    await playTo(lines, 32000);
    expect([5, 6, 7].flatMap(voiceOf)).toEqual([PERSIAN_MAN, PERSIAN_MAN, PERSIAN_MAN]);
    expect(speakers).toHaveLength(1);
  });

  it('forgets the people when the next video starts', async () => {
    const lines = makeLines([MAN, WOMAN, MAN, WOMAN]);
    await start(lines);
    await playTo(lines, 16100);
    expect(speakers).toHaveLength(2);
    sync('navigate');
    await vi.advanceTimersByTimeAsync(100);
    expect(speakers).toHaveLength(0);
  });

  it('holds the video when the dub falls behind, and skips no line', async () => {
    clipMsPerLine = 7500;
    const lines = makeLines(Array(8).fill(MAN));
    await start(lines, { autoGenderVoice: false });
    await playTo(lines, 40000);
    expect(played.map(({ line }) => line)).toEqual(lines.map((_, i) => i));
    expect(video.pausedMs).toBeGreaterThan(5000);
    for (const { line, atMs } of played) expect(atMs - lines[line].startMs).toBeLessThan(1700);
  });

  it('never holds the video when the switch is off', async () => {
    clipMsPerLine = 7500;
    const lines = makeLines(Array(8).fill(MAN));
    await start(lines, { smartSyncPause: false, autoPauseVideo: false });
    await playTo(lines, 32000);
    expect(video.pausedMs).toBe(0);
  });

  it('lets the person go on with a video that waits', async () => {
    clipMsPerLine = 9000;
    const lines = makeLines(Array(8).fill(MAN));
    await start(lines, { autoGenderVoice: false, autoPauseVideo: false });
    while (!video.paused || video.timeMs < 4000) await step(lines);
    video.paused = false;
    sync('play');
    const { pausedMs } = video;
    await playTo(lines, video.timeMs + 10000);
    expect(video.pausedMs).toBe(pausedMs);
  });

  it('uses a new speech speed for the lines that are already prepared', async () => {
    const lines = makeLines(Array(12).fill(MAN));
    await start(lines, { autoGenderVoice: false });
    await playTo(lines, 9000);
    send({
      type: 'OFFSCREEN_UPDATE_SETTINGS',
      settings: { ...DEFAULT_SETTINGS, dubRate: 1.5 },
    });
    const changedAt = video.timeMs;
    await playTo(lines, 45000);
    const next = played.filter(({ line }) => lines[line].startMs > changedAt + 2000);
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
    expect(gain).toBe(0.2);
    await playTo(lines, 5500);
    expect(gain).toBe(0.2);
    await playTo(lines, 16000);
    expect(gain).toBe(1);
    await playTo(lines, 31000);
    expect(gain).toBe(0.2);
  });

  it('also gives every person a voice without captions', async () => {
    const lines = makeLines([WOMAN, MAN, SECOND_MAN, WOMAN, MAN, SECOND_MAN], 3500, 1500);
    await start(lines, {}, false);
    // The voices load while the first people speak
    await playTo(lines, 40000);
    expect(transcribed).toBe(6);
    expect([3, 4, 5].map((line) => voiceOf(line)[0])).toEqual([PARISA, PERSIAN_MAN, GANJI]);
  });

  it('downloads all voices and the speaker model when the person asks for it', async () => {
    const settings = { ...DEFAULT_SETTINGS, autoGenderVoice: true };
    send({ type: 'OFFSCREEN_PRELOAD_MODELS', settings });
    await vi.advanceTimersByTimeAsync(5000);
    // The chosen voice comes with the main models
    expect(loaded).toEqual([PERSIAN_MAN, 'speaker model']);

    send({ type: 'OFFSCREEN_PRELOAD_MODELS', settings: DEFAULT_SETTINGS });
    await vi.advanceTimersByTimeAsync(5000);
    expect(loaded).toHaveLength(2);
  });
});
