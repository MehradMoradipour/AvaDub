import { pipeline } from '@huggingface/transformers';
import { normalizePersianText } from '../shared/persian';
import type { ProgressCallback, TranslatorEngine } from '../shared/providers';
import { NLLB_LANG_CODES } from '../shared/tiers';
import type { HardwareTierId, LanguageCode } from '../shared/types';
import {
  configureTransformersEnv,
  createAggregateProgressTracker,
} from './local-asr';

const NLLB_DEFAULT_MODEL = 'Xenova/nllb-200-distilled-600M';
const OLLAMA_ENDPOINT = 'http://127.0.0.1:11434';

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
  readonly id = 'local-nllb-ollama-chrome-translator';
  readonly isLocal = true;

  private nllbPipeline: MtPipelineFn | null = null;
  private loadedKey: string | null = null;
  private chromeSessions = new Map<string, ChromeTranslatorSession>();
  private preferChrome = false;
  private ollamaModel: string | null = null;
  private targetModelId = NLLB_DEFAULT_MODEL;

  async init(
    modelId: string,
    _tier: HardwareTierId,
    _hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void> {
    configureTransformersEnv();
    this.preferChrome = modelId === 'chrome-built-in-translator';
    this.ollamaModel = modelId.startsWith('ollama:') ? modelId.slice('ollama:'.length) : null;
    this.targetModelId =
      modelId &&
      modelId !== 'chrome-built-in-translator' &&
      !modelId.startsWith('ollama:')
        ? modelId
        : NLLB_DEFAULT_MODEL;

    // 1. Local Ollama native LLM (100% local on user's machine, far better Persian than NLLB)
    if (this.ollamaModel) {
      onProgress?.({
        stage: 'mt',
        modelId,
        status: 'downloading',
        progress: 30,
      });
      try {
        const res = await fetch(`${OLLAMA_ENDPOINT}/api/tags`);
        if (!res.ok) {
          throw new Error(`Ollama returned HTTP ${res.status}`);
        }
        const data = (await res.json()) as { models?: Array<{ name: string }> };
        const installed = (data.models ?? []).map((m) => m.name);
        const matched = installed.find(
          (name) => name === this.ollamaModel || name.startsWith(`${this.ollamaModel}:`)
        );
        if (!matched) {
          throw new Error(
            `Ollama is running, but "${this.ollamaModel}" is not installed. Run: ollama pull ${this.ollamaModel}`
          );
        }
        onProgress?.({
          stage: 'mt',
          modelId,
          status: 'ready',
          progress: 100,
        });
        return;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Cannot connect to local Ollama at http://127.0.0.1:11434 (ensure OLLAMA_ORIGINS=* is set)';
        onProgress?.({
          stage: 'mt',
          modelId,
          status: 'error',
          progress: 0,
          error: msg,
        });
        throw new Error(`Local Ollama (${this.ollamaModel}): ${msg}`);
      }
    }

    // 2. Chrome Built-in Translator API
    if (this.preferChrome) {
      const supported = await checkChromeTranslatorSupport('en', 'fa');
      if (supported) {
        onProgress?.({
          stage: 'mt',
          modelId: 'chrome-built-in-translator',
          status: 'ready',
          progress: 100,
        });
        return;
      }
    }

    // 3. In-browser local NLLB-200
    await this.ensureNllb(onProgress);
  }

  private async ensureNllb(onProgress?: ProgressCallback): Promise<void> {
    const modelId = this.targetModelId;
    const cacheKey = `${modelId}:wasm:q8`;

    if (this.nllbPipeline && this.loadedKey === cacheKey) {
      onProgress?.({
        stage: 'mt',
        modelId,
        status: 'ready',
        progress: 100,
      });
      return;
    }

    onProgress?.({
      stage: 'mt',
      modelId,
      status: 'downloading',
      progress: 0,
    });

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

    onProgress?.({
      stage: 'mt',
      modelId,
      status: 'ready',
      progress: 100,
    });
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

    // 1. Local Ollama translation (natural spoken Persian!)
    if (this.ollamaModel) {
      const targetName = targetLang === 'fa' ? 'natural spoken Persian (Farsi)' : 'natural English';
      const prompt =
        targetLang === 'fa'
          ? `Translate the following spoken subtitle into natural, fluent, conversational Persian (Farsi) for voice dubbing. Output ONLY the Persian translation with zero explanation or quotes:\n${trimmed}`
          : `Translate the following text into ${targetName}. Output ONLY the translation:\n${trimmed}`;

      const res = await fetch(`${OLLAMA_ENDPOINT}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.ollamaModel,
          prompt,
          stream: false,
          options: { temperature: 0.2, num_predict: 120 },
        }),
      });
      if (!res.ok) {
        throw new Error(`Ollama generate failed (${res.status})`);
      }
      const data = (await res.json()) as { response?: string };
      const out = (data.response ?? '').replace(/^["«']+|["»']+$/g, '').trim();
      return targetLang === 'fa' ? normalizePersianText(out) : out;
    }

    // 2. Chrome Built-in Translator
    if (this.preferChrome) {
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
          // Fall back cleanly to local NLLB-200
        }
      }
    }

    // 3. In-browser NLLB-200 with repetition guards to prevent infinite looping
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
    this.loadedKey = null;
    this.ollamaModel = null;
  }
}
