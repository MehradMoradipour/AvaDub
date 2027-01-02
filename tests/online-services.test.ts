/** What AvaDub sends to the online services, and what it makes of their answers. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  azureSynthesizeSpeech,
  elevenlabsSynthesizeSpeech,
  openaiSynthesizeSpeech,
  openaiTranscribeAudio,
  openaiTranslateText,
} from '../src/engines/online/cloud-providers';
import {
  geminiSynthesizeSpeech,
  geminiTranscribeAudio,
  geminiTranslateBatch,
  geminiTranslateText,
  parseGeminiRateLimit,
} from '../src/engines/online/gemini-engine';

const KEY = 'secret-key';
const sound = new Float32Array(1600);

/** Answers every request in the same way and keeps the requests. */
function stubService(answer: BodyInit | object, status = 200) {
  const requests: Array<{ url: string; headers: Headers; body: unknown }> = [];
  vi.stubGlobal('fetch', async (url: string, { headers, body }: RequestInit) => {
    const content = typeof body === 'string' && body.startsWith('{') ? JSON.parse(body) : body;
    requests.push({ url, headers: new Headers(headers), body: content });
    return answer instanceof ArrayBuffer || typeof answer === 'string'
      ? new Response(answer, { status })
      : Response.json(answer, { status });
  });
  return requests;
}

const geminiText = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }] });

describe('Cloud request limits', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps the HTTP status and Retry-After even when the error has no quota text', async () => {
    vi.stubGlobal('fetch', async () => Response.json(
      { error: { message: 'Please wait' } },
      { status: 429, headers: { 'Retry-After': '37' } }
    ));
    const error = await geminiTranslateText(KEY, 'Hello', 'en', 'fa').catch(e => e);
    expect(error).toMatchObject({ status: 429, retryAfterSec: 37 });
    expect(parseGeminiRateLimit(error.message)).toMatchObject({ isRateLimit: true, retryAfterSec: 37 });
  });

  it('redacts the key when the service echoes it in an authentication error', async () => {
    stubService({ error: { message: 'Invalid key ' + KEY } }, 401);
    const error = await openaiTranslateText(KEY, 'Hello', 'en', 'fa').catch(e => e);
    expect(error).toMatchObject({ status: 401 });
    expect(error.message).toContain('401');
    expect(error.message).not.toContain(KEY);
  });

  it.each(['headers', 'JSON', 'audio'])('aborts a stalled request while waiting for %s', async stage => {
    vi.useFakeTimers();
    const ask = vi.fn(async (_url: string, { signal }: RequestInit) => {
      if (!signal) throw new Error('No timeout signal');
      const wait = () => new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      if (stage === 'headers') return wait();
      return { ok: true, json: wait, arrayBuffer: wait };
    });
    vi.stubGlobal('fetch', ask);
    const result = stage === 'audio'
      ? azureSynthesizeSpeech(KEY, 'eastus', 'سلام')
      : geminiTranslateText(KEY, 'Hello', 'en', 'fa');
    await Promise.all([
      expect(result).rejects.toThrow(/timed out/),
      vi.advanceTimersByTimeAsync(30_000),
    ]);
    expect(ask).toHaveBeenCalledOnce();
    expect(ask.mock.calls[0][1].signal?.aborted).toBe(true);
  });

  it('does not follow redirects with credentials or leave timers running', async () => {
    vi.useFakeTimers();
    const ask = vi.fn(async (_url: string, _options: RequestInit) => new Response(new ArrayBuffer(4)));
    vi.stubGlobal('fetch', ask);
    await elevenlabsSynthesizeSpeech(KEY, 'سلام');
    expect(ask.mock.calls[0][1]).toMatchObject({ redirect: 'error', credentials: 'omit' });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('Gemini', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the key in a header and never in the address', async () => {
    const requests = stubService(geminiText('سلام دنیا'));
    await geminiTranscribeAudio(KEY, sound, 'en');
    const line = await geminiTranslateText(KEY, 'Hello world', 'en', 'fa', undefined, 'gemini-x');
    expect(line).toBe('سلام دنیا');
    expect(requests).toHaveLength(2);
    for (const { url, headers } of requests) {
      expect(url).not.toContain(KEY);
      expect(headers.get('x-goog-api-key')).toBe(KEY);
    }
    expect(requests[1].url).toMatch(/\/models\/gemini-x:generateContent$/);
  });

  it('translates several lines with one request and refuses a wrong number of lines', async () => {
    const requests = stubService(geminiText('["یک", "دو"]'));
    expect(await geminiTranslateBatch(KEY, ['One', 'Two'], 'en', 'fa')).toEqual(['یک', 'دو']);
    expect(requests).toHaveLength(1);
    await expect(geminiTranslateBatch(KEY, ['1', '2', '3'], 'en', 'fa')).rejects.toThrow();
  });

  it('asks the chosen voice model for sound and makes a playable file of it', async () => {
    const pcm = btoa(String.fromCharCode(...new Uint8Array(480)));
    const audio = { type: 'audio', data: pcm, mime_type: 'audio/L16;rate=24000' };
    const requests = stubService({ steps: [{ type: 'model_output', content: [audio] }] });
    const file = await geminiSynthesizeSpeech(KEY, 'سلام', 'fa', 'Kore', 'gemini-voice-x');
    expect(new TextDecoder().decode(file.slice(0, 4))).toBe('RIFF');
    expect(file.byteLength).toBe(44 + 480);
    expect(requests[0].url).toMatch(/\/interactions$/);
    expect(requests[0].body).toMatchObject({
      model: 'gemini-voice-x',
      generation_config: { speech_config: [{ voice: 'Kore' }] },
    });
    expect(JSON.stringify(requests[0].body)).toContain('Tehran');
  });

  it('passes on the reason when Google refuses', async () => {
    stubService({ error: { message: 'API key not valid' } }, 400);
    await expect(geminiTranslateText(KEY, 'Hello', 'en', 'fa')).rejects.toThrow('API key not valid');
    await expect(geminiTranslateText(' ', 'Hello', 'en', 'fa')).rejects.toThrow('API Keys');
  });
});

describe('OpenAI, Azure and ElevenLabs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('OpenAI hears, translates and speaks', async () => {
    let requests = stubService({ text: ' Hello ' });
    expect(await openaiTranscribeAudio(KEY, sound, 'prs')).toBe('Hello');
    const form = requests[0].body as FormData;
    // The service has no code for Dari
    expect(form.get('language')).toBe('fa');
    expect(requests[0].headers.get('authorization')).toBe(`Bearer ${KEY}`);

    requests = stubService({ choices: [{ message: { content: '«سلام»' } }] });
    expect(await openaiTranslateText(KEY, 'Hello', 'en', 'fa')).toBe('سلام');

    requests = stubService(new ArrayBuffer(100));
    expect((await openaiSynthesizeSpeech(KEY, 'سلام', 'onyx', 9)).byteLength).toBe(100);
    expect(requests[0].body).toMatchObject({ voice: 'onyx', speed: 1.5 });
  });

  it('Azure gets the region, the voice and a safe text', async () => {
    const requests = stubService(new ArrayBuffer(10));
    await azureSynthesizeSpeech(KEY, 'West Europe!', 'a < b', 'fa-IR-FaridNeural', 1.2);
    expect(requests[0].url).toMatch(/^https:\/\/westeurope\.tts\.speech\.microsoft\.com\//);
    expect(requests[0].headers.get('ocp-apim-subscription-key')).toBe(KEY);
    expect(requests[0].body).toContain('fa-IR-FaridNeural');
    expect(requests[0].body).toContain('rate="+20%"');
    expect(requests[0].body).toContain('a &lt; b');
  });

  it('ElevenLabs uses the voice of the own account when one is entered', async () => {
    const requests = stubService(new ArrayBuffer(10));
    await elevenlabsSynthesizeSpeech(KEY, 'سلام', 'custom', ' my-voice ');
    await elevenlabsSynthesizeSpeech(KEY, 'سلام', 'listed-voice', 'my-voice');
    expect(requests.map(({ url }) => url.split('/').at(-1))).toEqual(['my-voice', 'listed-voice']);
    expect(requests[0].headers.get('xi-api-key')).toBe(KEY);
  });

  it('every service names a missing key and an error', async () => {
    stubService({}, 500);
    const calls = (key: string) => [
      openaiTranscribeAudio(key, sound, 'en'),
      openaiTranslateText(key, 'Hello', 'en', 'fa'),
      openaiSynthesizeSpeech(key, 'سلام'),
      azureSynthesizeSpeech(key, 'eastus', 'سلام'),
      elevenlabsSynthesizeSpeech(key, 'سلام'),
    ];
    for (const call of calls('')) await expect(call).rejects.toThrow('API Keys');
    for (const call of calls(KEY)) await expect(call).rejects.toThrow('500');
  });
});
