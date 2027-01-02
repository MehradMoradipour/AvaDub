import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalWhisperASR } from '../src/engines/local/local-asr';
import { LocalTranslator } from '../src/engines/local/local-translator';
import {
  FIREFOX_MODEL_ID, GEMMA_MODEL_ID, LISTENING_MODEL_ID, NLLB_MODEL_ID,
} from '../src/shared/models/model-ids';

const mocks = vi.hoisted(() => ({
  pipeline: vi.fn(),
  create: vi.fn(),
  load: vi.fn(),
}));
vi.mock('@huggingface/transformers', () => ({
  env: { fetch: vi.fn() },
  pipeline: mocks.pipeline,
}));
vi.mock('@mlc-ai/web-llm', () => ({ CreateMLCEngine: mocks.create, prebuiltAppConfig: {} }));
vi.mock('../src/engines/local/firefox-translator', () => ({
  FirefoxTranslator: class {
    load = mocks.load;
  },
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('Local engine selection with simulated devices', () => {
  it('shares overlapping initialization and releases a replaced ASR pipeline once', async () => {
    const asr = new LocalWhisperASR();
    const first = Object.assign(vi.fn(), { dispose: vi.fn() });
    const second = Object.assign(vi.fn(), { dispose: vi.fn() });
    mocks.pipeline.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    await Promise.all([asr.init(LISTENING_MODEL_ID, false), asr.init(LISTENING_MODEL_ID, false)]);
    expect(mocks.pipeline).toHaveBeenCalledOnce();
    await asr.init(LISTENING_MODEL_ID, true);
    expect(first.dispose).toHaveBeenCalledOnce();
    expect(first.dispose.mock.invocationCallOrder[0]).toBeLessThan(mocks.pipeline.mock.invocationCallOrder[1]);
    expect(second.dispose).not.toHaveBeenCalled();
    await Promise.all([asr.dispose(), asr.dispose()]);
    expect(second.dispose).toHaveBeenCalledOnce();
  });

  it('waits for the last transcription before freeing the model', async () => {
    const asr = new LocalWhisperASR();
    let finish!: (value: { text: string }) => void;
    const result = new Promise<{ text: string }>(resolve => { finish = resolve; });
    const model = Object.assign(vi.fn(() => result), { dispose: vi.fn() });
    mocks.pipeline.mockResolvedValueOnce(model);
    await asr.init(LISTENING_MODEL_ID, true);
    const line = asr.transcribe(new Float32Array(1600), 'en');
    await vi.waitFor(() => expect(model).toHaveBeenCalledOnce());
    const released = asr.dispose();
    await Promise.resolve();
    expect(model.dispose).not.toHaveBeenCalled();
    finish({ text: 'Hello world' });
    await expect(line).resolves.toMatchObject({ text: 'Hello world' });
    await released;
    expect(model.dispose).toHaveBeenCalledOnce();
    await expect(asr.transcribe(new Float32Array(1600), 'en')).rejects.toThrow('not initialized');
  });

  it('cannot revive a disposed model when a preload finishes late', async () => {
    const asr = new LocalWhisperASR();
    const model = Object.assign(vi.fn(), { dispose: vi.fn() });
    mocks.pipeline.mockResolvedValueOnce(model);
    await Promise.all([asr.init(LISTENING_MODEL_ID, true), asr.dispose()]);
    await expect(asr.transcribe(new Float32Array(1600), 'en')).rejects.toThrow('not initialized');
    expect(model.dispose).toHaveBeenCalledOnce();
  });

  it('keeps the engine reusable after a failed disposal', async () => {
    const asr = new LocalWhisperASR();
    const model = Object.assign(vi.fn(), { dispose: vi.fn().mockRejectedValue(new Error('device lost')) });
    mocks.pipeline.mockResolvedValueOnce(model).mockResolvedValueOnce(vi.fn());
    await asr.init(LISTENING_MODEL_ID, true);
    await expect(asr.dispose()).rejects.toThrow('device lost');
    await asr.init(LISTENING_MODEL_ID, true);
    expect(mocks.pipeline).toHaveBeenCalledTimes(2);
  });

  it('only reports ready once the pipeline has returned its selected backend', async () => {
    const asr = new LocalWhisperASR();
    const progress = vi.fn();
    mocks.pipeline.mockImplementationOnce(async (_task, _model, options) => {
      options.progress_callback({ status: 'ready' });
      return vi.fn();
    });
    await asr.init(LISTENING_MODEL_ID, true, progress);
    const ready = progress.mock.calls.filter(([event]) => event.status === 'ready');
    expect(ready).toEqual([[expect.objectContaining({ device: 'webgpu', progress: 100 })]]);
  });

  it('reuses the working CPU fallback on repeated GPU requests until disposal', async () => {
    const asr = new LocalWhisperASR();
    const progress = vi.fn();
    const recognize = Object.assign(vi.fn().mockResolvedValue({ text: 'Hello world' }), { dispose: vi.fn() });
    mocks.pipeline.mockRejectedValueOnce(new Error('Device unavailable')).mockResolvedValue(recognize);
    await asr.init(LISTENING_MODEL_ID, true, progress);
    await asr.init(LISTENING_MODEL_ID, true, progress);
    await asr.init(LISTENING_MODEL_ID, false, progress);
    expect(mocks.pipeline.mock.calls.map(call => call[2].device)).toEqual(['webgpu', 'wasm']);
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'ready', device: 'wasm' }));
    await asr.transcribe(new Float32Array(1600), 'en');
    expect(recognize).toHaveBeenCalledOnce();
    await asr.dispose();
    expect(recognize.dispose).toHaveBeenCalledOnce();
    await asr.init(LISTENING_MODEL_ID, true, progress);
    expect(mocks.pipeline).toHaveBeenCalledTimes(3);
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'ready', device: 'webgpu' }));
  });

  it('allows a GPU upgrade after an ordinary CPU load', async () => {
    const asr = new LocalWhisperASR();
    const progress = vi.fn();
    mocks.pipeline.mockResolvedValue(Object.assign(vi.fn(), { dispose: vi.fn() }));
    await asr.init(LISTENING_MODEL_ID, false, progress);
    await asr.init(LISTENING_MODEL_ID, true, progress);
    expect(mocks.pipeline.mock.calls.map(call => call[2].device)).toEqual(['wasm', 'webgpu']);
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ device: 'webgpu' }));
  });

  it('does not mark either backend ready when both fail', async () => {
    const asr = new LocalWhisperASR();
    const progress = vi.fn();
    mocks.pipeline.mockRejectedValue(new Error('Load failed'));
    await expect(asr.init(LISTENING_MODEL_ID, true, progress)).rejects.toThrow('Load failed');
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'error' }));
    expect(progress).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'ready' }));
    mocks.pipeline.mockResolvedValue(vi.fn());
    await asr.init(LISTENING_MODEL_ID, true, progress);
    expect(mocks.pipeline).toHaveBeenCalledTimes(3);
  });

  it('reports the translator that loaded, even if a graphics card was detected', async () => {
    const mt = new LocalTranslator('chrome-extension://test/');
    const progress = vi.fn();
    const pair = { source: 'en', target: 'fa' } as const;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.create.mockRejectedValueOnce(new Error('GPU out of memory'));
    await mt.init(GEMMA_MODEL_ID, true, pair, progress);
    expect(mocks.load).toHaveBeenCalledOnce();
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({
      modelId: FIREFOX_MODEL_ID, status: 'ready', device: 'wasm',
    }));
    mocks.create.mockResolvedValue({ unload: vi.fn() });
    await mt.init(GEMMA_MODEL_ID, true, pair, progress);
    await mt.init(GEMMA_MODEL_ID, true, pair, progress);
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({
      modelId: GEMMA_MODEL_ID, device: 'webgpu',
    }));
    mocks.pipeline.mockResolvedValue(vi.fn());
    await mt.init(NLLB_MODEL_ID, true, pair, progress);
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({
      modelId: NLLB_MODEL_ID, device: 'wasm',
    }));
  });
});
