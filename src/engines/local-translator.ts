import { pipeline } from '@huggingface/transformers';
import { normalizePersianText } from '../shared/persian';
import { colloquializeIranianPersian } from '../shared/persian-g2p';
import { buildTtsTranslationSystemPrompt } from '../shared/prompts';
import type {
  ProgressCallback,
  TranslationLanguages,
  TranslatorEngine,
} from '../shared/providers';
import {
  ENGLISH_LANG_LABELS,
  findCustomModel,
  findModelOption,
  FIREFOX_MODEL_ID,
  NLLB_LANG_CODES,
} from '../shared/tiers';
import {
  isPersianLanguage,
  type LanguageCode,
  type TargetLanguageCode,
} from '../shared/types';
import { FirefoxTranslator } from './firefox-translator';
import {
  configureTransformersEnv,
  createAggregateProgressTracker,
} from './local-asr';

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
  readonly id = 'local-translator';
  readonly isLocal = true;

  private readonly firefox: FirefoxTranslator;
  private nllbPipeline: MtPipelineFn | null = null;
  private webllmEngine: WebLlmEngineLike | null = null;
  private loadedKey: string | null = null;
  private activeMode: 'firefox' | 'nllb' | 'webllm' = 'firefox';
  private targetModelId = FIREFOX_MODEL_ID;
  private onProgress: ProgressCallback | undefined;

  constructor(extensionBaseUrl: string) {
    this.firefox = new FirefoxTranslator(extensionBaseUrl);
  }

  async init(
    modelId: string,
    hasWebGPU: boolean,
    languages: TranslationLanguages,
    onProgress?: ProgressCallback
  ): Promise<void> {
    this.onProgress = onProgress;
    const kind = findModelOption(modelId)?.mtKind;

    if (kind === 'webllm' && hasWebGPU) {
      this.activeMode = 'webllm';
      this.targetModelId = modelId;
      try {
        await this.ensureWebLlm(modelId, onProgress);
        return;
      } catch (err) {
        if (!isGpuMemoryOrDeviceError(err)) throw err;
        console.warn('[AvaDub] The graphics card could not load the model', err);
      }
    }

    if (kind === 'nllb') {
      this.activeMode = 'nllb';
      this.targetModelId = modelId;
      await this.ensureNllb(onProgress);
      return;
    }

    await this.useFirefox(languages);
  }

  /** The small translator needs no graphics card, so it is also the way out after a GPU error. */
  private async useFirefox({ source, target }: TranslationLanguages): Promise<void> {
    await this.releaseWebLlm();
    this.nllbPipeline = null;
    this.loadedKey = null;
    this.activeMode = 'firefox';
    this.targetModelId = FIREFOX_MODEL_ID;
    this.onProgress?.({ stage: 'mt', modelId: FIREFOX_MODEL_ID, status: 'loading', progress: 0 });
    await this.loadFirefox(source, target);
    this.onProgress?.({ stage: 'mt', modelId: FIREFOX_MODEL_ID, status: 'ready', progress: 100 });
  }

  /** Languages other than English need one more download, on their first use. */
  private async loadFirefox(
    sourceLang: Exclude<LanguageCode, 'auto'>,
    targetLang: TargetLanguageCode
  ): Promise<void> {
    let downloaded = false;
    await this.firefox.load(sourceLang, targetLang, (loadedBytes, totalBytes) => {
      downloaded = true;
      this.onProgress?.({
        stage: 'mt',
        modelId: FIREFOX_MODEL_ID,
        status: 'downloading',
        progress: totalBytes > 0 ? Math.min(99, Math.round((loadedBytes * 100) / totalBytes)) : 0,
        loadedBytes,
        totalBytes,
      });
    });
    if (downloaded) {
      this.onProgress?.({ stage: 'mt', modelId: FIREFOX_MODEL_ID, status: 'ready', progress: 100 });
    }
  }

  private async releaseWebLlm(): Promise<void> {
    try {
      await this.webllmEngine?.unload();
    } catch {
      // A lost graphics device cannot be unloaded any more
    }
    this.webllmEngine = null;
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

    await this.releaseWebLlm();

    onProgress?.({ stage: 'mt', modelId, status: 'downloading', progress: 0 });

    try {
      const webllm = await import('@mlc-ai/web-llm');
      const own = findCustomModel(modelId);
      const appConfig = { ...webllm.prebuiltAppConfig };
      if (own?.url && own.engineUrl) {
        appConfig.model_list = [
          { model_id: modelId, model: own.url, model_lib: own.engineUrl },
        ];
      }
      const engine = await webllm.CreateMLCEngine(modelId, {
        appConfig,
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
    configureTransformersEnv();
    const modelId = this.targetModelId;
    const cacheKey = `nllb:${modelId}:wasm:q8`;

    if (this.nllbPipeline && this.loadedKey === cacheKey) {
      onProgress?.({ stage: 'mt', modelId, status: 'ready', progress: 100 });
      return;
    }

    await this.releaseWebLlm();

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
        if (!isGpuMemoryOrDeviceError(err)) throw err;
        // The graphics card gave up: keep dubbing with the small translator
        console.warn('[AvaDub] Graphics card error, using the small translator', err);
        await this.useFirefox({ source: sourceLang, target: targetLang });
      }
    }

    if (this.activeMode !== 'nllb') {
      await this.loadFirefox(sourceLang, targetLang);
      return postProcess(await this.firefox.translate(trimmed, sourceLang, targetLang));
    }

    // 2. NLLB-200 with repetition guards (pes_Arab = Iranian Persian, prs_Arab = Afghan Dari)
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
    await this.releaseWebLlm();
    this.firefox.dispose();
    this.nllbPipeline = null;
    this.loadedKey = null;
  }
}
