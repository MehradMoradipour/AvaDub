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
  readonly id = 'local-nllb-or-chrome-translator';
  readonly isLocal = true;

  private nllbPipeline: MtPipelineFn | null = null;
  private loadedKey: string | null = null;
  private chromeSessions = new Map<string, ChromeTranslatorSession>();
  private preferChrome = false;
  private targetModelId = NLLB_DEFAULT_MODEL;

  async init(
    modelId: string,
    _tier: HardwareTierId,
    _hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void> {
    configureTransformersEnv();
    this.preferChrome = modelId === 'chrome-built-in-translator';
    this.targetModelId =
      modelId && modelId !== 'chrome-built-in-translator'
        ? modelId
        : NLLB_DEFAULT_MODEL;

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

    if (!this.nllbPipeline) {
      await this.ensureNllb();
    }

    const result = await this.nllbPipeline!(trimmed, {
      src_lang: NLLB_LANG_CODES[sourceLang],
      tgt_lang: NLLB_LANG_CODES[targetLang],
      max_new_tokens: 256,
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
  }
}
