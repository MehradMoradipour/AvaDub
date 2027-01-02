import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkModelLink, findLanguageModel, parseModelLink } from '../src/engines/files/model-link';

const file = (rfilename: string, size = 1e6) => ({ rfilename, size });

function stubHub(hub: object, files: Record<string, object> = {}): void {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('/api/models/')) return Response.json({ id: 'owner/name', ...hub });
    const name = url.split('/resolve/main/')[1];
    return name in files ? Response.json(files[name]) : new Response('', { status: 404 });
  });
}

describe('Own models', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the forms a Hugging Face link can have', () => {
    const repo = 'owner/some-model.v2';
    for (const link of [
      `https://huggingface.co/${repo}`,
      ` https://huggingface.co/${repo}/tree/main?not-for-all-audiences=true `,
      `https://hf.co/${repo}/`,
      repo,
    ]) {
      expect(parseModelLink(link)).toEqual({ repo, file: null });
    }
    expect(parseModelLink(`https://huggingface.co/${repo}/blob/main/fa/voice.onnx`)).toEqual({
      repo,
      file: 'fa/voice.onnx',
    });
    for (const link of ['', 'https://ollama.com/library/gemma2', 'datasets/owner/name']) {
      expect(parseModelLink(link)).toBeNull();
    }
  });

  it('accepts a Piper voice and asks which one when a page holds several', async () => {
    const siblings = ['a', 'b'].flatMap((name) => [
      file(`fa/${name}.onnx`, 63.5e6),
      file(`fa/${name}.onnx.json`),
    ]);
    stubHub({ siblings }, { 'fa/a.onnx.json': { espeak: { voice: 'fa' } } });

    expect(await checkModelLink('owner/name')).toMatchObject({ ok: false });
    expect(
      await checkModelLink('https://huggingface.co/owner/name/blob/main/fa/a.onnx')
    ).toMatchObject({ ok: true, model: { stage: 'tts', lang: 'fa', approxMB: 64 } });
  });

  it('refuses a voice in another language', async () => {
    const siblings = [file('de.onnx'), file('de.onnx.json')];
    stubHub({ siblings }, { 'de.onnx.json': { espeak: { voice: 'de' } } });
    const result = await checkModelLink('owner/name');
    expect(!result.ok && result.reason.en).toContain('neither Persian nor English');
  });

  it('knows which step an ONNX model is for', async () => {
    const siblings = [
      file('onnx/encoder_model_quantized.onnx', 20e6),
      file('onnx/decoder_model_merged_quantized.onnx', 50e6),
    ];
    stubHub({ siblings, config: { model_type: 'whisper' } });
    expect(await checkModelLink('owner/name')).toMatchObject({
      ok: true,
      model: { stage: 'asr', approxMB: 70 },
    });
    stubHub({ siblings, config: { model_type: 'm2m_100' } });
    expect(await checkModelLink('owner/name')).toMatchObject({
      ok: true,
      model: { stage: 'mt', mtKind: 'nllb' },
    });
  });

  it('says why a model does not fit', async () => {
    stubHub({ siblings: [file('model-Q4_K_M.gguf')] });
    const gguf = await checkModelLink('owner/name');
    expect(!gguf.ok && gguf.reason.en).toContain('GGUF');
    stubHub({ siblings: [], gated: 'manual' });
    const gated = await checkModelLink('owner/name');
    expect(!gated.ok && gated.reason.en).toContain('sign-in');
    for (const answer of [
      async () => new Response('', { status: 429 }),
      async () => Promise.reject(new TypeError('Failed to fetch')),
    ]) {
      vi.stubGlobal('fetch', answer);
      const busy = await checkModelLink('owner/name');
      expect(!busy.ok && busy.reason.en).toContain('try again');
    }
  });

  it('finds the engine for a language model of a known family', () => {
    const engines = ['gemma-2-2b-it-q4f16_1-MLC', 'gemma-2-2b-it-q4f32_1-MLC'].map((id) => ({
      model_id: id,
      model: '',
      model_lib: `${id}.wasm`,
    }));
    const find = (name: string) =>
      findLanguageModel({ id: `owner/${name}`, siblings: [file('params_shard_0.bin')] }, engines);

    expect(find('gemma-2-2b-it-farsi-q4f16_1-MLC')).toMatchObject({
      stage: 'mt',
      mtKind: 'webllm',
      engineUrl: 'gemma-2-2b-it-q4f16_1-MLC.wasm',
    });
    expect(find('gemma-2-2b-it-q4f32_1-MLC')?.engineUrl).toContain('q4f32');
    expect(find('other-3b-q4f16_1-MLC')).toBeNull();
  });
});
