import { afterEach, describe, expect, it, vi } from 'vitest';
import { DubPlaybackQueue } from '../src/audio/playback-queue';

class FakeSource {
  buffer: unknown = null;
  playbackRate = { value: 1 };
  onended: (() => void) | null = null;
  connect = vi.fn();
  start = vi.fn();
  // Like a browser, the end event arrives after stop() returned
  stop = vi.fn(() => queueMicrotask(() => this.onended?.()));
}

class FakeContext {
  static created: FakeContext[] = [];
  state = 'running';
  currentTime = 0;
  destination = {};
  sources: FakeSource[] = [];

  constructor() {
    FakeContext.created.push(this);
  }

  createGain() {
    return { connect: vi.fn(), gain: { setTargetAtTime: vi.fn() } };
  }

  createBufferSource() {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const clip = (id: string) => ({ id, audioBuffer: {} as AudioBuffer, rate: 1, volume: 1 });

describe('Dub playback queue', () => {
  afterEach(() => {
    FakeContext.created = [];
    vi.unstubAllGlobals();
  });

  it('never plays two clips at once after a jump in the video', async () => {
    const speaking: boolean[] = [];
    const ctx = new FakeContext();
    const queue = new DubPlaybackQueue({ onSpeakingChange: (value) => speaking.push(value) });
    queue.attachAudioContext(ctx as unknown as AudioContext);

    queue.enqueue(clip('old'));
    await flush();
    queue.clear();
    queue.enqueue(clip('new-1'));
    queue.enqueue(clip('new-2'));
    await flush();

    expect(ctx.sources).toHaveLength(2);
    expect(speaking).toEqual([true, false, true]);

    ctx.sources[1].onended?.();
    await flush();
    expect(ctx.sources).toHaveLength(3);
  });

  it('opens a new audio context when the last session closed its own', async () => {
    vi.stubGlobal('AudioContext', FakeContext);
    const closed = new FakeContext();
    closed.state = 'closed';
    const queue = new DubPlaybackQueue();
    queue.attachAudioContext(closed as unknown as AudioContext);

    queue.enqueue(clip('voice-test'));
    await flush();

    expect(closed.sources).toHaveLength(0);
    expect(FakeContext.created[1].sources).toHaveLength(1);
  });
});
