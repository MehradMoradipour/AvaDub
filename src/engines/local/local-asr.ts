import { env, pipeline } from '@huggingface/transformers';
import { type LanguageCode, WHISPER_LANG_NAMES } from '../../shared/languages';
import {
  findModelOption,
  getRunningModelId,
  resolveEffectiveDevice,
} from '../../shared/models/find-model';
import { cleanAsrTranscript } from '../../shared/persian/persian';
import type { ASREngine, ASRResult, ProgressCallback } from '../../shared/providers';

interface AsrPipelineFn {
  (audio: Float32Array, options?: Record<string, unknown>):
    Promise<{ text?: string } | Array<{ text?: string }>>;
  dispose(): Promise<void>;
}

let customWasmBaseUrl: string | null = null;

export function setTransformersWasmBaseUrl(baseUrl: string): void {
  customWasmBaseUrl = baseUrl;
}

/** The library keeps the fetch from before the worker made it patient. */
const impatientFetch = env.fetch;
const REFRESH_LIMIT_MS = 3000;

/**
 * Downloads are patient. The library also asks for a newer copy of a file that an older version of
 * it has kept, and uses the kept one without an answer. That must not delay the start when the
 * model host is busy or blocked.
 */
async function fetchForLibrary(input: string | URL, init?: RequestInit): Promise<Response> {
  const kept = await caches
    .open(env.cacheKey)
    .then((cache) => cache.match(input))
    .catch(() => undefined); // The library also goes on without a cache
  if (!kept) return fetch(input, init);
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), REFRESH_LIMIT_MS);
  try {
    return await impatientFetch(input, { ...init, signal: limit.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function configureTransformersEnv(): void {
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.fetch = fetchForLibrary;
  if (env.backends?.onnx?.wasm) {
    // Single-threaded WASM avoids SharedArrayBuffer hangs in extension workers without COOP/COEP
    env.backends.onnx.wasm.numThreads = 1;
    if (customWasmBaseUrl) {
      env.backends.onnx.wasm.wasmPaths = `${customWasmBaseUrl}transformers/`;
    } else if (
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      typeof chrome.runtime.getURL === 'function'
    ) {
      env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('wasm/transformers/');
    }
  }
}

export function createAggregateProgressTracker(
  stage: 'asr' | 'mt',
  modelId: string,
  onProgress?: ProgressCallback
) {
  const files = new Map<string, { loaded: number; total: number }>();

  return (info: {
    status?: string;
    file?: string;
    loaded?: number;
    total?: number;
    progress?: number;
  }) => {
    // Files are counted individually. Only the engine knows which backend finished loading.
    if (info.status === 'progress_total' || info.status === 'ready') return;
    const key = info.file || 'model';
    if (typeof info.total === 'number' && info.total > 0) {
      files.set(key, {
        loaded: typeof info.loaded === 'number' ? info.loaded : 0,
        total: info.total,
      });
    } else if (info.status === 'done' && files.has(key)) {
      const prev = files.get(key)!;
      files.set(key, { loaded: prev.total, total: prev.total });
    }

    let loadedBytes = 0;
    let totalBytes = 0;
    for (const f of files.values()) {
      loadedBytes += f.loaded;
      totalBytes += f.total;
    }

    const pct =
      totalBytes > 0
        ? Math.round(Math.min(99, (loadedBytes * 100) / totalBytes))
        : typeof info.progress === 'number'
          ? Math.round(Math.min(99, Math.max(0, info.progress)))
          : 0;

    const isCompiling = info.status === 'done' && totalBytes > 0 && loadedBytes >= totalBytes;

    onProgress?.({
      stage,
      modelId,
      status: isCompiling ? 'loading' : 'downloading',
      progress: pct,
      loadedBytes: loadedBytes || undefined,
      totalBytes: totalBytes || undefined,
      file: info.file,
    });
  };
}

export class LocalWhisperASR implements ASREngine {
  readonly id = 'local-whisper-transformers';
  readonly isLocal = true;

  private transcriber: AsrPipelineFn | null = null;
  private loadedKey: string | null = null;
  // Keep the successful WASM pipeline warm for the request that triggered fallback.
  private fallbackFor: string | null = null;
  private loadedModelId = '';

  // Worker messages can overlap. A release must wait for the inference that owns
  // the session, and a pending load must not restore a model after a release.
  private pending = Promise.resolve();

  private inOrder<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    // Report failures to this caller while allowing the next operation to run.
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  init(
    chosenModelId: string,
    hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void> {
    return this.inOrder(() => this.load(chosenModelId, hasWebGPU, onProgress));
  }

  private async load(
    chosenModelId: string,
    hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void> {
    configureTransformersEnv();
    const modelId = getRunningModelId(chosenModelId, hasWebGPU);
    const option = findModelOption(modelId);
    const dtype = option?.dtype ?? 'q8';
    const device = resolveEffectiveDevice(option?.preferredDevice ?? 'webgpu', hasWebGPU);
    const cacheKey = `${modelId}:${device}:${dtype}`;

    if (this.transcriber && (this.loadedKey === cacheKey || this.fallbackFor === cacheKey)) {
      onProgress?.({
        stage: 'asr',
        modelId,
        device: this.fallbackFor ? 'wasm' : device,
        status: 'ready',
        progress: 100,
      });
      return;
    }

    if (this.transcriber) await this.release();
    onProgress?.({
      stage: 'asr',
      modelId,
      status: 'downloading',
      progress: 0,
    });

    const tracker = createAggregateProgressTracker('asr', modelId, onProgress);

    const loadWithConfig = async (
      targetDevice: 'webgpu' | 'wasm',
      targetDtype: string | Record<string, string>
    ) => {
      return (pipeline as unknown as (
        task: string,
        model: string,
        opts: Record<string, unknown>
      ) => Promise<AsrPipelineFn>)('automatic-speech-recognition', modelId, {
        device: targetDevice,
        dtype: targetDtype,
        progress_callback: tracker,
      });
    };

    try {
      const targetDtype = targetDtypeForAsr(modelId, device, dtype);
      this.transcriber = await loadWithConfig(device, targetDtype);
      this.loadedKey = cacheKey;
      this.fallbackFor = null;
      this.loadedModelId = modelId;
    } catch (firstErr) {
      try {
        // Fallback to universally available WASM q8/fp32 combination
        this.transcriber = await loadWithConfig('wasm', 'q8');
        this.loadedKey = `${modelId}:wasm:q8`;
        this.fallbackFor = cacheKey;
        this.loadedModelId = modelId;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : firstErr instanceof Error
              ? firstErr.message
              : String(err);
        onProgress?.({
          stage: 'asr',
          modelId,
          status: 'error',
          progress: 0,
          error: message,
        });
        throw new Error(`ASR (${modelId}): ${message}`);
      }
    }

    onProgress?.({
      stage: 'asr',
      modelId,
      device: this.fallbackFor ? 'wasm' : device,
      status: 'ready',
      progress: 100,
    });
  }

  transcribe(pcm16k: Float32Array, sourceLang: LanguageCode): Promise<ASRResult> {
    return this.inOrder(() => this.recognize(pcm16k, sourceLang));
  }

  private async recognize(
    pcm16k: Float32Array,
    sourceLang: LanguageCode
  ): Promise<ASRResult> {
    if (!this.transcriber) {
      throw new Error('ASR engine is not initialized');
    }

    const isMoonshine = this.loadedModelId.toLowerCase().includes('moonshine');
    const isEnglishOnly = this.loadedModelId.toLowerCase().includes('.en');

    const opts: Record<string, unknown> = isMoonshine
      ? { max_new_tokens: 128 }
      : {
          chunk_length_s: 30,
          stride_length_s: 5,
          max_new_tokens: 128,
          return_timestamps: false,
          ...(isEnglishOnly ? {} : { task: 'transcribe' }),
        };

    if (!isMoonshine && !isEnglishOnly && sourceLang !== 'auto') {
      opts.language = WHISPER_LANG_NAMES[sourceLang];
    }

    const raw = await this.transcriber(pcm16k, opts);
    const rawText = Array.isArray(raw)
      ? raw.map((r) => r.text ?? '').join(' ')
      : raw.text ?? '';
    const cleaned = cleanAsrTranscript(rawText);

    return {
      text: cleaned,
      detectedLang: sourceLang === 'auto' ? undefined : sourceLang,
    };
  }

  dispose(): Promise<void> {
    return this.inOrder(() => this.release());
  }

  private async release(): Promise<void> {
    const transcriber = this.transcriber;
    this.transcriber = null;
    this.loadedKey = null;
    this.fallbackFor = null;
    this.loadedModelId = '';
    await transcriber?.dispose();
  }
}

function targetDtypeForAsr(
  modelId: string,
  device: 'webgpu' | 'wasm',
  _dtype: string
): string | Record<string, string> {
  const lower = modelId.toLowerCase();
  const isMoonshine = lower.includes('moonshine');
  const isLarge = lower.includes('large') || lower.includes('medium');
  if (device === 'webgpu') {
    if (isMoonshine) {
      return {
        encoder_model: 'fp32',
        decoder_model_merged: 'q4',
      };
    }
    // q8 Whisper decoders produce corrupted logits on macOS Metal WebGPU (JSEP);
    // official Transformers.js WebGPU Whisper config uses fp32 encoder + q4 decoder.
    return {
      encoder_model: isLarge ? 'q4' : 'fp32',
      decoder_model_merged: 'q4',
    };
  }
  return isLarge ? 'q4' : 'q8';
}
