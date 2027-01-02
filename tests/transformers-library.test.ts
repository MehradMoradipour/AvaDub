/** What AvaDub expects from Transformers.js itself. The real library runs, only the network is made up. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAggregateProgressTracker } from '../src/engines/local/local-asr';
import { LocalPersianEzafe } from '../src/engines/local/local-ezafe';
import type { ModelProgress } from '../src/shared/types';

// The library keeps the fetch that it finds at its start. Here it is a model host that is blocked.
vi.hoisted(() => {
  globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
});

const WORDS = ['[CLS]', '[SEP]', '<unk>', '▁کتاب', '▁خوب', '▁من'];
const special = (id: number) => ({ id, content: WORDS[id], special: true });
const TOKENIZER = {
  version: '1.0',
  added_tokens: [special(0), special(1), special(2)],
  normalizer: null,
  pre_tokenizer: { type: 'Metaspace', replacement: '▁', prepend_scheme: 'always', split: true },
  post_processor: {
    type: 'TemplateProcessing',
    single: [
      { SpecialToken: { id: '[CLS]', type_id: 0 } },
      { Sequence: { id: 'A', type_id: 0 } },
      { SpecialToken: { id: '[SEP]', type_id: 0 } },
    ],
    pair: [],
    special_tokens: {
      '[CLS]': { id: '[CLS]', ids: [0], tokens: ['[CLS]'] },
      '[SEP]': { id: '[SEP]', ids: [1], tokens: ['[SEP]'] },
    },
  },
  decoder: null,
  model: { type: 'Unigram', unk_id: 2, vocab: WORDS.map((word) => [word, -1]) },
};
const FILES: Record<string, unknown> = {
  'tokenizer.json': TOKENIZER,
  'tokenizer_config.json': { tokenizer_class: 'AlbertTokenizer', unk_token: '<unk>' },
  'model_quantized.onnx': {},
};

vi.mock('onnxruntime-web/wasm', () => ({
  env: { wasm: {} },
  Tensor: class {
    constructor(
      readonly type: string,
      readonly data: BigInt64Array
    ) {}
  },
  InferenceSession: {
    create: async () => ({
      inputNames: [],
      // The model wants an Ezafe after the first two words
      run: async ({ input_ids }: { input_ids: { data: BigInt64Array } }) => ({
        logits: {
          data: Float32Array.from(
            Array.from(input_ids.data).flatMap((id) => (id === 3n || id === 4n ? [0, 1] : [1, 0]))
          ),
        },
      }),
    }),
  },
}));

describe('Transformers.js', () => {
  const getName = (input: unknown) => String(input).split('/').at(-1)!;
  const answer = (name: string) =>
    new Response(JSON.stringify(FILES[name]), { status: name in FILES ? 200 : 404 });
  /** The patient fetch of the worker, which does reach the host. */
  const ask = vi.fn(async (input: RequestInfo | URL) => answer(getName(input)));
  /** Files that an older version of the library has kept. */
  let kept: string[] = [];

  beforeEach(() => {
    kept = [];
    ask.mockClear();
    vi.stubGlobal('fetch', ask);
    vi.stubGlobal('caches', {
      open: async () => ({
        match: async (key: unknown) =>
          kept.includes(getName(key)) ? answer(getName(key)) : undefined,
        put: async () => {},
      }),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('downloads with the patient fetch and marks the Ezafe that the neural model finds', async () => {
    const ezafe = new LocalPersianEzafe();
    expect(await ezafe.init('/')).toBe(true);
    expect(await ezafe.addNeuralEzafe('کتاب خوب من')).toBe('کتابِ خوبِ من');
  });

  it('does not wait for a newer copy of a kept file when the host is blocked', async () => {
    kept = ['tokenizer.json', 'tokenizer_config.json'];
    expect(await new LocalPersianEzafe().init('/')).toBe(true);
    expect(ask.mock.calls.map(([url]) => getName(url))).toEqual(['model_quantized.onnx']);
  });

  it('counts every downloaded byte once', () => {
    const seen: ModelProgress[] = [];
    const track = createAggregateProgressTracker('asr', 'model', (progress) => seen.push(progress));
    const files = { 'a.onnx': { loaded: 50, total: 100 }, 'b.onnx': { loaded: 0, total: 300 } };
    track({ status: 'progress_total', loaded: 50, total: 400, progress: 12.5 });
    track({ status: 'progress', file: 'a.onnx', ...files['a.onnx'] });
    track({ status: 'progress_total', loaded: 50, total: 400, progress: 12.5 });
    track({ status: 'progress', file: 'b.onnx', ...files['b.onnx'] });
    expect(seen.at(-1)).toMatchObject({ loadedBytes: 50, totalBytes: 400, progress: 13 });
  });
});
