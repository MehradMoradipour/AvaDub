import { env, pipeline } from '@huggingface/transformers';
import { cleanAsrTranscript } from '../shared/persian';
import type { ASREngine, ASRResult, ProgressCallback } from '../shared/providers';
import {
  getTierSpec,
  resolveEffectiveDevice,
  WHISPER_LANG_NAMES,
} from '../shared/tiers';
import type { HardwareTierId, LanguageCode } from '../shared/types';

type AsrPipelineFn = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{ text?: string } | Array<{ text?: string }>>;

export function configureTransformersEnv(): void {
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  if (
    typeof chrome !== 'undefined' &&
    chrome.runtime &&
    typeof chrome.runtime.getURL === 'function' &&
    env.backends?.onnx?.wasm
  ) {
    env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('wasm/transformers/');
  }
}

export class LocalWhisperASR implements ASREngine {
  readonly id = 'local-whisper-transformers';
  readonly isLocal = true;

  private transcriber: AsrPipelineFn | null = null;
  private loadedKey: string | null = null;

  async init(
    tier: HardwareTierId,
    hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void> {
    configureTransformersEnv();
    const spec = getTierSpec(tier).asr;
    const device = resolveEffectiveDevice(spec.preferredDevice, hasWebGPU);
    const cacheKey = `${spec.modelId}:${device}:${spec.dtype}`;

    if (this.transcriber && this.loadedKey === cacheKey) {
      onProgress?.({
        stage: 'asr',
        modelId: spec.modelId,
        status: 'ready',
        progress: 100,
      });
      return;
    }

    onProgress?.({
      stage: 'asr',
      modelId: spec.modelId,
      status: 'downloading',
      progress: 0,
    });

    const loadWithDevice = async (targetDevice: 'webgpu' | 'wasm') => {
      const fn = await (pipeline as unknown as (
        task: string,
        model: string,
        opts: Record<string, unknown>
      ) => Promise<AsrPipelineFn>)('automatic-speech-recognition', spec.modelId, {
        device: targetDevice,
        dtype: spec.dtype,
        progress_callback: (info: {
          status?: string;
          progress?: number;
          file?: string;
        }) => {
          const pct =
            typeof info.progress === 'number'
              ? Math.round(Math.max(0, Math.min(100, info.progress)))
              : info.status === 'ready'
                ? 100
                : 0;
          onProgress?.({
            stage: 'asr',
            modelId: spec.modelId,
            status: info.status === 'ready' ? 'ready' : 'downloading',
            progress: pct,
            file: info.file,
          });
        },
      });
      return fn;
    };

    try {
      this.transcriber = await loadWithDevice(device);
      this.loadedKey = cacheKey;
    } catch (err) {
      if (device === 'webgpu') {
        // Graceful fallback to WASM when WebGPU adapter/shader fails
        this.transcriber = await loadWithDevice('wasm');
        this.loadedKey = `${spec.modelId}:wasm:${spec.dtype}`;
      } else {
        onProgress?.({
          stage: 'asr',
          modelId: spec.modelId,
          status: 'error',
          progress: 0,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    }

    onProgress?.({
      stage: 'asr',
      modelId: spec.modelId,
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

    const opts: Record<string, unknown> = {
      chunk_length_s: 30,
      stride_length_s: 5,
      task: 'transcribe',
    };

    if (sourceLang !== 'auto') {
      opts.language = WHISPER_LANG_NAMES[sourceLang];
    }

    const raw = await this.transcriber(pcm16k, opts);
    const rawText = Array.isArray(raw) ? raw.map((r) => r.text ?? '').join(' ') : raw.text ?? '';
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
