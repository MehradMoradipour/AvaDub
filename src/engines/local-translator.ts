import { pipeline } from '@huggingface/transformers';
import { normalizePersianText } from '../shared/persian';
import { colloquializeIranianPersian } from '../shared/persian-g2p';
import { buildTtsTranslationSystemPrompt } from '../shared/prompts';
import type { ProgressCallback, TranslatorEngine } from '../shared/providers';
import { ENGLISH_LANG_LABELS, findModelOption, NLLB_LANG_CODES } from '../shared/tiers';
import {
  isPersianLanguage,
  type HardwareTierId,
  type LanguageCode,
  type TargetLanguageCode,
} from '../shared/types';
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
        frequency_penalty?: number;
        presence_penalty?: number;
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
      // Strip markdown bold/italic asterisks that small LLMs sometimes emit
      .replace(/\*{1,3}|_{1,2}|`/g, '')
      // Strip stray CJK / Cyrillic hallucinations if a quantized model glitches
      .replace(/[\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]+/g, ' ')
      .split('\n')
      .map((line) =>
        line
          .replace(/^(?:translation|persian|farsi|ترجمه)\s*[:：]\s*/i, '')
          .replace(/^["«']+|["»']+$/g, '')
          .replace(/\s+/g, ' ')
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
    targetLang: TargetLanguageCode,
    videoContext?: { title?: string; glossary?: string[] }
  ): Promise<string> {
    const trimmed = text.trim();
    if (!trimmed) return '';
    if (sourceLang === targetLang) {
      return isPersianLanguage(targetLang) ? normalizePersianText(trimmed) : trimmed;
    }

    const postProcess = (raw: string): string => {
      if (targetLang === 'fa') {
        return colloquializeIranianPersian(normalizePersianText(raw));
      }
      if (targetLang === 'prs') {
        return normalizePersianText(raw);
      }
      return raw.trim();
    };

    // 1. Sharded WebGPU LLM via WebLLM (Gemma 2/3/4, Qwen 2.5/3/3.5, Llama 3.2, SmolLM3)
    if (this.activeMode === 'webllm' && this.webllmEngine) {
      const lowerId = this.targetModelId.toLowerCase();
      const isGemma = lowerId.includes('gemma');
      const isQwen3Family =
        lowerId.startsWith('qwen3') || lowerId.startsWith('smollm3');
      const isCompactModel =
        /(?:0\.5b|0\.6b|0\.8b|1b|1\.5b|1\.7b|2b|e2b|3b)\b/i.test(lowerId);
      const srcLabel = ENGLISH_LANG_LABELS[sourceLang] || 'Source';

      let messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      if (isGemma) {
        // Gemma IT models work cleanest with a single user turn (prevents prompt/metadata leaks)
        const targetName =
          targetLang === 'fa'
            ? 'natural everyday spoken Iranian Persian (فارسی محاوره‌ای ایران و تهرانی, NOT Afghan Dari and NOT formal book Persian; use spoken Iranian verbs like می‌خوایم، می‌تونید، قراره، یه، خیلی، می‌شه)'
            : targetLang === 'prs'
              ? 'natural everyday spoken Afghan Dari Persian (فارسی دری روزمره افغانستان — Kabul style, NOT Iranian Tehrani slang)'
              : 'natural everyday spoken English';
        const outTag =
          targetLang === 'fa'
            ? 'Iranian Persian'
            : targetLang === 'prs'
              ? 'Afghan Dari'
              : 'English';
        const promptText = isCompactModel
          ? `Translate the ${srcLabel} sentence below into ${targetName}. Output ONLY the translation without quotes, markdown, or extra words.\n\n${srcLabel}: ${trimmed}\n${outTag}:`
          : `${buildTtsTranslationSystemPrompt(targetLang, { sourceLang, compactModel: false })}\n\n${srcLabel}: ${trimmed}\n${outTag}:`;
        messages = [{ role: 'user', content: promptText }];
      } else {
        const systemPrompt = buildTtsTranslationSystemPrompt(targetLang, {
          ...videoContext,
          sourceLang,
          compactModel: isCompactModel,
        });
        // Disable chain-of-thought <think> tokens on Qwen3 / Qwen3.5 / SmolLM3 for low-latency real-time dubbing
        const userText = isQwen3Family ? `${trimmed} /no_think` : trimmed;
        messages = [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userText },
        ];
      }

      try {
        const completion = await this.webllmEngine.chat.completions.create({
          messages,
          temperature: 0.1,
          top_p: 0.9,
          frequency_penalty: 0.3,
          presence_penalty: 0.1,
          max_tokens: 96,
        });

        const raw = completion.choices?.[0]?.message?.content ?? '';
        const cleaned = cleanLlmTranslation(raw);
        return postProcess(cleaned);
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
        const chromeSrc = sourceLang === 'prs' ? 'fa' : sourceLang;
        const chromeTgt = targetLang === 'prs' ? 'fa' : targetLang;
        const pairKey = `${chromeSrc}->${chromeTgt}`;
        try {
          let session = this.chromeSessions.get(pairKey);
          if (!session) {
            const avail = await api.availability({
              sourceLanguage: chromeSrc,
              targetLanguage: chromeTgt,
            });
            if (avail !== 'unavailable') {
              session = await api.create({
                sourceLanguage: chromeSrc,
                targetLanguage: chromeTgt,
              });
              this.chromeSessions.set(pairKey, session);
            }
          }
          if (session) {
            const out = await session.translate(trimmed);
            return postProcess(out);
          }
        } catch {
          // Fall back cleanly to NLLB
        }
      }
    }

    // 3. In-browser NLLB-200 with repetition guards (pes_Arab = Iranian Persian, prs_Arab = Afghan Dari)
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

    return postProcess(translated);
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
  }
}
