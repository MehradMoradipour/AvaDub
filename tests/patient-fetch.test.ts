import { afterEach, describe, expect, it, vi } from 'vitest';
import { makePatient } from '../src/engines/files/patient-fetch';

describe('Downloads from a busy model host', () => {
  afterEach(() => vi.restoreAllMocks());

  /** Answers with these status codes in turn; 0 is a broken connection. */
  function createHost(...answers: number[]) {
    const ask = vi.fn(async () => {
      const status = answers.shift() ?? 200;
      if (status === 0) throw new TypeError('Failed to fetch');
      return new Response('', { status });
    });
    const waits: number[] = [];
    const load = makePatient(ask, async (ms) => void waits.push(ms));
    return { ask, waits, load: () => load('https://example.com/model.onnx') };
  }

  it('asks again after a refusal or a broken connection, with longer breaks', async () => {
    const { load, waits } = createHost(429, 0, 503, 200);
    expect((await load()).status).toBe(200);
    expect(waits).toEqual([1000, 3000, 8000]);
  });

  it('says what to do when the host stays busy', async () => {
    const { load, ask } = createHost(429, 429, 429, 429);
    await expect(load()).rejects.toThrow('busy (429). Try again');
    expect(ask).toHaveBeenCalledTimes(4);
  });

  it('does not wait when another try is useless', async () => {
    const missing = createHost(404);
    expect((await missing.load()).status).toBe(404);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const offline = createHost(0);
    await expect(offline.load()).rejects.toThrow('Failed to fetch');
    expect([...missing.waits, ...offline.waits]).toEqual([]);
  });
});
