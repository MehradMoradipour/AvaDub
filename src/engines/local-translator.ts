import { pipeline } from '@huggingface/transformers';
import { normalizePersianText } from '../shared/persian';
import type { ProgressCallback, TranslatorEngine } from '../shared/providers';
import {
  findModelOption,
  NLLB_LANG_CODES,
  resolveEffectiveDevice,
} from '../shared/tiers';
import type { HardwareTierId, LanguageCode } from '../shared/types';
import {
  configureTransformersEnv,
  createAggregateProgressTracker,
} from './local-asr';

const NLLB_DEFAULT_MODEL = 'Xenova/nllb-200-distilled-600M';

interface ChromeTranslatorSession {
  translate(input: string): Promise<string>;
  destroy?: () => void;
}

interface ChromeTranslatorApi {
  availability(options: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<'readily' | 'available' | 'downloadable' | 'downloading' | 'unavailable'>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<ChromeTranslatorSession>;
}

type MtPipelineFn = (
  text: string,
  options?: Record<string, unknown>
) => Promise<Array<{ translation_text?: string }> | { translation_text?: string }>;

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

type LlmPipelineFn = (
  messages: ChatMessage[],
  options?: Record<string, unknown>
) => Promise<Array<{ generated_text?: ChatMessage[] | string }>>;

function getChromeTranslatorApi(): ChromeTranslatorApi | null {
  const g = globalThis as unknown as { Translator?: ChromeTranslatorApi };
  return g.Translator ?? null;
}

export async function checkChromeTranslatorSupport(
  sourceLang: Exclude<LanguageCode, 'auto'> = 'en',
  targetLang: Exclude<LanguageCode, 'auto'> = 'fa'
): Promise<boolean> {
  const api = getChromeTranslatorApi();
  if (!api || typeof api.availability !== 'function') return false;
  try {
    const status = await api.availability({
      sourceLanguage: sourceLang,
      targetLanguage: targetLang,
    });
    return status !== 'unavailable';
  } catch {
    return false;
  }
}

export class LocalTranslator implements TranslatorEngine {
  readonly id = 'local-browser-mt-and-webgpu-llm';
  readonly isLocal = true;

  private nllbPipeline: MtPipelineFn | null = null;
  private llmPipeline: LlmPipelineFn | null = null;
  private loadedKey: string | null = null;
  private chromeSessions = new Map<string, ChromeTranslatorSession>();
  private activeMode: 'nllb' | 'llm' | 'chrome' = 'nllb';
  private targetModelId = NLLB_DEFAULT_MODEL;
  private hasWebGPU = false;

  async init(
    modelId: string,
    _tier: HardwareTierId,
    hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void> {
    configureTransformersEnv();
    this.hasWebGPU = hasWebGPU;

    const opt = findModelOption(modelId);
    const kind = opt?.mtKind ?? 'nllb';

    if (kind === 'chrome') {
      const supported = await checkChromeTranslatorSupport('en', 'fa');
      if (supported) {
        this.activeMode = 'chrome';
        onProgress?.({
          stage: 'mt',
          modelId: 'chrome-built-in-translator',
          status: 'ready',
          progress: 100,
        });
        return;
      }
      // Graceful fallback to NLLB when browser doesn't ship built-in Translator API
      this.activeMode = 'nllb';
      this.targetModelId = NLLB_DEFAULT_MODEL;
      await this.ensureNllb(onProgress);
      return;
    }

    if (kind === 'llm') {
      this.activeMode = 'llm';
      this.targetModelId = modelId;
      await this.ensureWebGpuLlm(modelId, opt?.dtype ?? 'q4f16', onProgress);
      return;
    }

    this.activeMode = 'nllb';
    this.targetModelId = modelId || NLLB_DEFAULT_MODEL;
    await this.ensureNllb(onProgress);
  }

  private async ensureWebGpuLlm(
    modelId: string,
    preferredDtype: string,
    onProgress?: ProgressCallback
  ): Promise<void> {
    const device = resolveEffectiveDevice('webgpu', this.hasWebGPU);
    const dtype = device === 'webgpu' ? preferredDtype : 'q4';
    const cacheKey = `llm:${modelId}:${device}:${dtype}`;

    if (this.llmPipeline && this.loadedKey === cacheKey) {
      onProgress?.({ stage: 'mt', modelId, status: 'ready', progress: 100 });
      return;
    }

    onProgress?.({ stage: 'mt', modelId, status: 'downloading', progress: 0 });
    const tracker = createAggregateProgressTracker('mt', modelId, onProgress);

    const loadLlm = async (targetDevice: 'webgpu' | 'wasm', targetDtype: string) => {
      return (pipeline as unknown as (
        task: string,
        model: string,
        opts: Record<string, unknown>
      ) => Promise<LlmPipelineFn>)('text-generation', modelId, {
        device: targetDevice,
        dtype: targetDtype,
        progress_callback: tracker,
      });
    };

    try {
      this.llmPipeline = await loadLlm(device, dtype);
      this.nllbPipeline = null;
      this.loadedKey = cacheKey;
    } catch (firstErr) {
      try {
        // Fallback to q4 if q4f16 shader/file isn't available on this GPU
        this.llmPipeline = await loadLlm(device, 'q4');
        this.nllbPipeline = null;
        this.loadedKey = `llm:${modelId}:${device}:q4`;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : firstErr instanceof Error
              ? firstErr.message
              : String(err);
        onProgress?.({
          stage: 'mt',
          modelId,
          status: 'error',
          progress: 0,
          error: msg,
        });
        throw new Error(`WebGPU LLM (${modelId}): ${msg}`);
      }
    }

    onProgress?.({ stage: 'mt', modelId, status: 'ready', progress: 100 });
  }

  private async ensureNllb(onProgress?: ProgressCallback): Promise<void> {
    const modelId = this.targetModelId;
    const cacheKey = `nllb:${modelId}:wasm:q8`;

    if (this.nllbPipeline && this.loadedKey === cacheKey) {
      onProgress?.({ stage: 'mt', modelId, status: 'ready', progress: 100 });
      return;
    }

    onProgress?.({ stage: 'mt', modelId, status: 'downloading', progress: 0 });
    const tracker = createAggregateProgressTracker('mt', modelId, onProgress);

    try {
      this.nllbPipeline = await (pipeline as unknown as (
        task: string,
        model: string,
        opts: Record<string, unknown>
      ) => Promise<MtPipelineFn>)('translation', modelId, {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: tracker,
      });
      this.llmPipeline = null;
      this.loadedKey = cacheKey;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onProgress?.({
        stage: 'mt',
        modelId,
        status: 'error',
        progress: 0,
        error: msg,
      });
      throw new Error(`Translator (${modelId}): ${msg}`);
    }

    onProgress?.({ stage: 'mt', modelId, status: 'ready', progress: 100 });
  }

  async translate(
    text: string,
    sourceLang: Exclude<LanguageCode, 'auto'>,
    targetLang: Exclude<LanguageCode, 'auto'>
  ): Promise<string> {
    const trimmed = text.trim();
    if (!trimmed) return '';
    if (sourceLang === targetLang) {
      return targetLang === 'fa' ? normalizePersianText(trimmed) : trimmed;
    }

    // 1. In-browser WebGPU LLM (Gemma 3 / Qwen 2.5 — far more natural spoken Persian!)
    if (this.activeMode === 'llm' && this.llmPipeline) {
      const isQwen3 = this.targetModelId.toLowerCase().includes('qwen3');
      const systemPrompt =
        targetLang === 'fa'
          ? 'You are a subtitle translator. Translate English into natural, fluent spoken Persian (Farsi). Output ONLY the Persian translation—no quotes, no notes, no English.'
          : 'You are a subtitle translator. Translate into natural, concise English. Output ONLY the translation.';
      const userPrompt = isQwen3 ? `${trimmed} /no_think` : trimmed;

      const out = await this.llmPipeline(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        {
          max_new_tokens: 96,
          do_sample: false,
          repetition_penalty: 1.15,
        }
      );

      const generated = out[0]?.generated_text;
      let reply = '';
      if (Array.isArray(generated)) {
        const last = generated[generated.length - 1];
        reply = typeof last?.content === 'string' ? last.content : '';
      } else if (typeof generated === 'string') {
        reply = generated;
      }

      const cleaned = reply
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/<\/?think>/gi, '')
        .split('\n')
        .map((line) => line.replace(/^["«']+|["»']+$/g, '').trim())
        .find((line) => line.length > 0) ?? '';

      return targetLang === 'fa' ? normalizePersianText(cleaned) : cleaned;
    }

    // 2. Chrome Built-in Translator API
    if (this.activeMode === 'chrome') {
      const api = getChromeTranslatorApi();
      if (api) {
        const pairKey = `${sourceLang}->${targetLang}`;
        try {
          let session = this.chromeSessions.get(pairKey);
          if (!session) {
            const avail = await api.availability({
              sourceLanguage: sourceLang,
              targetLanguage: targetLang,
            });
            if (avail !== 'unavailable') {
              session = await api.create({
                sourceLanguage: sourceLang,
                targetLanguage: targetLang,
              });
              this.chromeSessions.set(pairKey, session);
            }
          }
          if (session) {
            const out = await session.translate(trimmed);
            return targetLang === 'fa' ? normalizePersianText(out) : out.trim();
          }
        } catch {
          // Fall back cleanly to NLLB
        }
      }
    }

    // 3. In-browser NLLB-200 with repetition guards
    if (!this.nllbPipeline) {
      await this.ensureNllb();
    }

    const result = await this.nllbPipeline!(trimmed, {
      src_lang: NLLB_LANG_CODES[sourceLang],
      tgt_lang: NLLB_LANG_CODES[targetLang],
      max_new_tokens: 120,
      repetition_penalty: 1.25,
      no_repeat_ngram_size: 3,
    });

    const translated = Array.isArray(result)
      ? result[0]?.translation_text ?? ''
      : result.translation_text ?? '';

    return targetLang === 'fa' ? normalizePersianText(translated) : translated.trim();
  }

  async dispose(): Promise<void> {
    for (const session of this.chromeSessions.values()) {
      session.destroy?.();
    }
    this.chromeSessions.clear();
    this.nllbPipeline = null;
    this.llmPipeline = null;
    this.loadedKey = null;
  }
}
