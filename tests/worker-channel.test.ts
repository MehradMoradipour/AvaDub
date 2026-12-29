import { afterEach, expect, it, vi } from 'vitest';
import { WorkerChannel, WorkerResetError } from '../src/offscreen/models/worker-channel';

function setup() {
  vi.useFakeTimers();
  const workers: FakeWorker[] = [];
  class FakeWorker {
    constructor() { workers.push(this); }
    terminate = vi.fn();
    postMessage = vi.fn((_message: { id: number; type: string }) => {});
    onmessage!: (event: { data: object }) => void;
    onerror!: (event: { message: string }) => void;
    onmessageerror!: () => void;
    answer(index: number) {
      const [{ id }] = this.postMessage.mock.calls[index];
      this.onmessage({ data: { id, type: 'RESULT', ok: true, data: 'done' } });
    }
  }
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('chrome', { runtime: { getURL: (file: string) => file } });
  const failed = vi.fn();
  const channel = new WorkerChannel('test', vi.fn(), vi.fn(), 'ai-worker.js', failed);
  return { workers, channel, failed };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shares startup and drops expired work before starting the replacement worker', async () => {
  const { channel, workers, failed } = setup();
  const ready = Promise.all([channel.ensure(), channel.ensure()]);
  expect(workers[0].postMessage).toHaveBeenCalledOnce();
  workers[0].answer(0);
  await ready;
  const line = channel.call({ type: 'TRANSLATE', text: 'Hi', sourceLang: 'en', targetLang: 'fa' });
  const result = expect(line).rejects.toThrow('timed out on TRANSLATE');
  await vi.advanceTimersByTimeAsync(120_000);
  await result;
  expect(channel.isReady).toBe(false);
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  expect(failed).toHaveBeenCalledOnce();

  const replacement = channel.ensure();
  workers[0].answer(1);
  workers[0].onerror({ message: 'late error' });
  expect(channel.isReady).toBe(false);
  workers[1].answer(0);
  await replacement;
  expect(channel.isReady).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['crash', 'bad message', 'reset'])('settles every pending request on %s', async mode => {
  const { channel, workers, failed } = setup();
  const ready = channel.ensure();
  workers[0].answer(0);
  await ready;
  const results = Promise.allSettled(['a', 'b'].map(link => channel.call({ type: 'CHECK_MODEL_LINK', link })));
  if (mode === 'crash') workers[0].onerror({ message: 'worker crashed' });
  else if (mode === 'bad message') workers[0].onmessageerror();
  else channel.reset();
  for (const result of await results) {
    expect(result.status).toBe('rejected');
    if (result.status === 'rejected') expect(result.reason instanceof WorkerResetError).toBe(mode === 'reset');
  }
  expect(failed).toHaveBeenCalledTimes(mode === 'reset' ? 0 : 1);
  expect(channel.isReady).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it('clears the deadline if postMessage fails before the worker receives the call', async () => {
  const { channel, workers } = setup();
  const ready = channel.ensure();
  workers[0].answer(0);
  await ready;
  workers[0].postMessage.mockImplementationOnce(() => { throw new Error('could not clone'); });
  await expect(channel.call({ type: 'CHECK_MODEL_LINK', link: 'a/b' })).rejects.toThrow('could not clone');
  expect(vi.getTimerCount()).toBe(0);
  expect(channel.isReady).toBe(true);
});
