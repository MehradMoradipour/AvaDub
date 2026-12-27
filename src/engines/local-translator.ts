import { pipeline } from '@huggingface/transformers';
import { normalizePersianText } from '../shared/persian';
import type { ProgressCallback, TranslatorEngine } from '../shared/providers';
import { findModelOption, NLLB_LANG_CODES } from '../shared/tiers';
import type { HardwareTierId, LanguageCode } from '../shared/types';
import {
  configureTransformersEnv,
  createAggregateProgressTracker,
} from './local-asr';

const NLLB_DEFAULT_MODEL = 'Xenova/nllb-200-distilled-600M';
const WEBLLM_SAFE_FALLBACK_MODEL = 'gemma-2-2b-it-q4f16_1-MLC-1k';

function isGpuMemoryOrDeviceError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('out of memory') ||
    msg.includes('oom') ||
    msg.includes('device') ||
    msg.includes('allocate') ||
    msg.includes('buffer') ||
    msg.includes('webgpu') ||
    msg.includes('gpu')
  );
}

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

interface WebLlmChatCompletion {
  choices?: Array<{ message?: { content?: string | null } }>;
}

interface WebLlmEngineLike {
  chat: {
    completions: {
      create(opts: {
        messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
        temperature?: number;
        top_p?: number;
        max_tokens?: number;
      }): Promise<WebLlmChatCompletion>;
    };
  };
  unload(): Promise<void>;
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

function cleanLlmTranslation(raw: string): string {
  return (
    raw
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/<\/?think>/gi, '')
      .split('\n')
      .map((line) =>
        line
          .replace(/^(?:translation|persian|farsi|ترجمه)\s*[:：]\s*/i, '')
          .replace(/^["«']+|["»']+$/g, '')
          .trim()
      )
      .find((line) => line.length > 0) ?? ''
  );
}

export class LocalTranslator implements TranslatorEngine {
  readonly id = 'local-browser-mt-and-webllm';
  readonly isLocal = true;

  private nllbPipeline: MtPipelineFn | null = null;
  private webllmEngine: WebLlmEngineLike | null = null;
  private loadedKey: string | null = null;
  private chromeSessions = new Map<string, ChromeTranslatorSession>();
  private activeMode: 'nllb' | 'webllm' | 'chrome' = 'nllb';
  private targetModelId = NLLB_DEFAULT_MODEL;
  private lastContext: { src: string; tgt: string } | null = null;

  async init(
    modelId: string,
    _tier: HardwareTierId,
    hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void> {
    configureTransformersEnv();

    const opt = findModelOption(modelId);
    const kind = opt?.mtKind ?? (modelId.includes('-MLC') ? 'webllm' : 'nllb');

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
      this.activeMode = 'nllb';
      this.targetModelId = NLLB_DEFAULT_MODEL;
      await this.ensureNllb(onProgress);
      return;
    }

    if (kind === 'webllm') {
      if (!hasWebGPU) {
        // Graceful fallback to NLLB-200 on CPU-only devices
        this.activeMode = 'nllb';
        this.targetModelId = NLLB_DEFAULT_MODEL;
        await this.ensureNllb(onProgress);
        return;
      }
      this.activeMode = 'webllm';
      this.targetModelId = modelId;
      try {
        await this.ensureWebLlm(modelId, onProgress);
      } catch (err) {
        // GPU/VRAM OOM safety net: 9B -> 2B -> NLLB-200 WASM so low-VRAM laptops never get stuck
        if (isGpuMemoryOrDeviceError(err)) {
          if (modelId !== WEBLLM_SAFE_FALLBACK_MODEL) {
            try {
              this.targetModelId = WEBLLM_SAFE_FALLBACK_MODEL;
              await this.ensureWebLlm(WEBLLM_SAFE_FALLBACK_MODEL, onProgress);
              return;
            } catch {
              // Fall through to NLLB-200 WASM
            }
          }
          this.activeMode = 'nllb';
          this.targetModelId = NLLB_DEFAULT_MODEL;
          await this.ensureNllb(onProgress);
          return;
        }
        throw err;
      }
      return;
    }

    this.activeMode = 'nllb';
    this.targetModelId = modelId || NLLB_DEFAULT_MODEL;
    await this.ensureNllb(onProgress);
  }

  private async ensureWebLlm(
    modelId: string,
    onProgress?: ProgressCallback
  ): Promise<void> {
    const cacheKey = `webllm:${modelId}`;
    if (this.webllmEngine && this.loadedKey === cacheKey) {
      onProgress?.({ stage: 'mt', modelId, status: 'ready', progress: 100 });
      return;
    }

    if (this.webllmEngine) {
      try {
        await this.webllmEngine.unload();
      } catch {
        // Ignore unload errors
      }
      this.webllmEngine = null;
    }

    onProgress?.({ stage: 'mt', modelId, status: 'downloading', progress: 0 });

    try {
      const webllm = await import('@mlc-ai/web-llm');
      const engine = await webllm.CreateMLCEngine(modelId, {
        initProgressCallback: (report) => {
          const pct = Math.max(0, Math.min(99, Math.round((report.progress ?? 0) * 100)));
          const lower = (report.text || '').toLowerCase();
          const isCacheOrShader =
            lower.includes('from cache') ||
            lower.includes('finish loading') ||
            lower.includes('compiling') ||
            pct >= 99;
          onProgress?.({
            stage: 'mt',
            modelId,
            status: isCacheOrShader ? 'loading' : 'downloading',
            progress: pct,
            file: report.text,
          });
        },
      });

      this.webllmEngine = engine as unknown as WebLlmEngineLike;
      this.nllbPipeline = null;
      this.loadedKey = cacheKey;
      this.lastContext = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onProgress?.({
        stage: 'mt',
        modelId,
        status: 'error',
        progress: 0,
        error: msg,
      });
      throw new Error(`WebLLM (${modelId}): ${msg}`);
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

    if (this.webllmEngine) {
      try {
        await this.webllmEngine.unload();
      } catch {
        // Ignore unload errors
      }
      this.webllmEngine = null;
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
      this.loadedKey = cacheKey;
      this.lastContext = null;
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
    targetLang: Exclude<LanguageCode, 'auto'>,
    videoContext?: { title?: string; glossary?: string[] }
  ): Promise<string> {
    const trimmed = text.trim();
    if (!trimmed) return '';
    if (sourceLang === targetLang) {
      return targetLang === 'fa' ? normalizePersianText(trimmed) : trimmed;
    }

    // 1. Sharded WebGPU LLM via WebLLM (Gemma 2 — TTS-ready vocalized Persian with harakat & Ezafe!)
    if (this.activeMode === 'webllm' && this.webllmEngine) {
      const ctxParts: string[] = [];
      if (videoContext?.title) {
        ctxParts.push(`Video topic: ${videoContext.title}.`);
      }
      if (videoContext?.glossary && videoContext.glossary.length > 0) {
        ctxParts.push(
          `Key names/terms in this video (transliterate phonetically into Persian for accurate TTS pronunciation): ${videoContext.glossary.slice(0, 10).join(', ')}.`
        );
      }
      const ctxSuffix = ctxParts.length > 0 ? `\nContext: ${ctxParts.join(' ')}` : '';
      const systemPrompt =
        targetLang === 'fa'
          ? `Translate the English text into natural Persian for a Text-to-Speech (TTS) voice model. Pronunciation accuracy is more important than minimalist orthography. Follow these rules:
1. Short vowel diacritics (harakat): Add short vowel marks (َ , ِ , ُ ) where needed to prevent ambiguity in pronunciation and homographs.
2. Long vowels & vowel letters: Keep long vowels (ا، و، ی) clear and do not omit required letters.
3. Ezafe & connectors: Explicitly mark the ezafe (ـِ / یِ) on noun phrases and clarify vowels on conjunctions/particles (such as و، به، که) when pronunciation could be ambiguous.
4. Ambiguous words & loanwords: Disambiguate homographs, names, acronyms, and foreign/English words (spell out or phonetically guide them in Persian script so TTS reads them accurately).
5. TTS formatting: Use natural punctuation (commas, periods) for pauses and intonation; expand numbers, dates, and symbols into spoken Persian forms.
Output ONLY the final Persian TTS-ready text—no quotes, no explanations, no English.${ctxSuffix}`
          : `You are a live video subtitle translator. Translate into natural, concise English. Output ONLY the English translation.${ctxSuffix}`;

      const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
        { role: 'system', content: systemPrompt },
      ];
      if (this.lastContext) {
        messages.push({ role: 'user', content: this.lastContext.src });
        messages.push({ role: 'assistant', content: this.lastContext.tgt });
      }
      messages.push({ role: 'user', content: trimmed });

      try {
        const completion = await this.webllmEngine.chat.completions.create({
          messages,
          temperature: 0.1,
          top_p: 0.9,
          max_tokens: 160,
        });

        const raw = completion.choices?.[0]?.message?.content ?? '';
        const cleaned = cleanLlmTranslation(raw);
        const finalOut = targetLang === 'fa' ? normalizePersianText(cleaned) : cleaned;
        if (finalOut) {
          this.lastContext = { src: trimmed, tgt: finalOut };
        }
        return finalOut;
      } catch (err) {
        // Mid-video WebGPU OOM / device-lost recovery -> seamlessly switch to NLLB-200
        if (isGpuMemoryOrDeviceError(err)) {
          try {
            await this.webllmEngine.unload();
          } catch {
            // Ignore
          }
          this.webllmEngine = null;
          this.activeMode = 'nllb';
          this.targetModelId = NLLB_DEFAULT_MODEL;
          this.loadedKey = null;
        } else {
          throw err;
        }
      }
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
    if (this.webllmEngine) {
      try {
        await this.webllmEngine.unload();
      } catch {
        // Ignore unload errors
      }
      this.webllmEngine = null;
    }
    this.nllbPipeline = null;
    this.loadedKey = null;
    this.lastContext = null;
  }
}
