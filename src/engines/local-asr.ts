import { env, pipeline } from '@huggingface/transformers';
import { cleanAsrTranscript } from '../shared/persian';
import type { ASREngine, ASRResult, ProgressCallback } from '../shared/providers';
import {
  findModelOption,
  getTierSpec,
  resolveEffectiveDevice,
  WHISPER_LANG_NAMES,
} from '../shared/tiers';
import type { HardwareTierId, LanguageCode } from '../shared/types';

type AsrPipelineFn = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{ text?: string } | Array<{ text?: string }>>;

let customWasmBaseUrl: string | null = null;

export function setTransformersWasmBaseUrl(baseUrl: string): void {
  customWasmBaseUrl = baseUrl;
}

export function configureTransformersEnv(): void {
  env.allowLocalModels = false;
  env.useBrowserCache = true;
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
      info.status === 'ready'
        ? 100
        : totalBytes > 0
          ? Math.round(Math.min(99, (loadedBytes * 100) / totalBytes))
          : typeof info.progress === 'number'
            ? Math.round(Math.min(99, Math.max(0, info.progress)))
            : 0;

    const isCompiling = info.status === 'done' && totalBytes > 0 && loadedBytes >= totalBytes;

    onProgress?.({
      stage,
      modelId,
      status: info.status === 'ready' ? 'ready' : isCompiling ? 'loading' : 'downloading',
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
  private loadedModelId = '';

  async init(
    modelId: string,
    tier: HardwareTierId,
    hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void> {
    configureTransformersEnv();
    const resolvedId = modelId || getTierSpec(tier).asr.modelId;
    const opt = findModelOption(resolvedId);
    const preferredDevice = opt?.preferredDevice ?? getTierSpec(tier).asr.preferredDevice;
    const dtype = opt?.dtype ?? getTierSpec(tier).asr.dtype;
    const device = resolveEffectiveDevice(preferredDevice, hasWebGPU);
    const cacheKey = `${resolvedId}:${device}:${dtype}`;

    if (this.transcriber && this.loadedKey === cacheKey) {
      onProgress?.({
        stage: 'asr',
        modelId: resolvedId,
        status: 'ready',
        progress: 100,
      });
      return;
    }

    onProgress?.({
      stage: 'asr',
      modelId: resolvedId,
      status: 'downloading',
      progress: 0,
    });

    const tracker = createAggregateProgressTracker('asr', resolvedId, onProgress);

    const loadWithConfig = async (
      targetDevice: 'webgpu' | 'wasm',
      targetDtype: string | Record<string, string>
    ) => {
      return (pipeline as unknown as (
        task: string,
        model: string,
        opts: Record<string, unknown>
      ) => Promise<AsrPipelineFn>)('automatic-speech-recognition', resolvedId, {
        device: targetDevice,
        dtype: targetDtype,
        progress_callback: tracker,
      });
    };

    try {
      const targetDtype = targetDtypeForAsr(resolvedId, device, dtype);
      this.transcriber = await loadWithConfig(device, targetDtype);
      this.loadedKey = cacheKey;
      this.loadedModelId = resolvedId;
    } catch (firstErr) {
      try {
        // Fallback to universally available WASM q8/fp32 combination
        this.transcriber = await loadWithConfig('wasm', 'q8');
        this.loadedKey = `${resolvedId}:wasm:q8`;
        this.loadedModelId = resolvedId;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : firstErr instanceof Error
              ? firstErr.message
              : String(err);
        onProgress?.({
          stage: 'asr',
          modelId: resolvedId,
          status: 'error',
          progress: 0,
          error: message,
        });
        throw new Error(`ASR (${resolvedId}): ${message}`);
      }
    }

    onProgress?.({
      stage: 'asr',
      modelId: resolvedId,
      status: 'ready',
      progress: 100,
    });
  }

  async transcribe(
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

  async dispose(): Promise<void> {
    this.transcriber = null;
    this.loadedKey = null;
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
