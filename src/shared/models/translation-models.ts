import type { LanguageCode } from '../languages';
import { DOWNLOADED_PAIRS, getFirefoxModelId } from './firefox-models';
import {
  FIREFOX_MODEL_ID,
  GEMMA_2_MODEL_ID,
  GEMMA_MODEL_ID,
  GEMMA_OLDER_GPU_MODEL_ID,
  NLLB_MODEL_ID,
} from './model-ids';
import type { SelectableModelOption } from './model-option';

const LANGUAGE_NAMES = {
  en: new Intl.DisplayNames('en', { type: 'language' }),
  fa: new Intl.DisplayNames('fa', { type: 'language' }),
};

/** Language models that WebLLM runs on the graphics card. */
function createGraphicsCardModel(
  id: string,
  nameEn: string,
  nameFa: string,
  approxMB: number,
  isTested = false
): SelectableModelOption {
  return {
    id,
    nameEn,
    nameFa,
    approxMB,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: id.includes('q4f16') ? 'q4f16' : 'q4',
    mtKind: 'webllm',
    lang: 'multi',
    experimental: !isTested,
  };
}

export const MT_MODEL_OPTIONS: SelectableModelOption[] = [
  {
    id: FIREFOX_MODEL_ID,
    nameEn: 'Mozilla · Small and Fast',
    nameFa: 'موزیلا · سبک و سریع',
    approxMB: 15,
    store: 'built-in',
    sourceLabel: 'Mozilla Firefox Translations',
    preferredDevice: 'wasm',
    mtKind: 'firefox',
    lang: 'multi',
  },
  createGraphicsCardModel(
    GEMMA_MODEL_ID,
    'Gemma 4 E2B · Graphics Card',
    'Gemma 4 E2B · کارت گرافیک',
    2831,
    true
  ),
  {
    id: NLLB_MODEL_ID,
    nameEn: 'NLLB-200 600M · Processor',
    nameFa: 'NLLB-200 600M · پردازنده',
    approxMB: 895,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'wasm',
    dtype: 'q8',
    mtKind: 'nllb',
    lang: 'multi',
  },
  createGraphicsCardModel(
    GEMMA_OLDER_GPU_MODEL_ID,
    'Gemma 4 E2B · Older Graphics Card',
    'Gemma 4 E2B · کارت گرافیک قدیمی‌تر',
    2831
  ),
  createGraphicsCardModel(
    GEMMA_2_MODEL_ID,
    'Gemma 2 2B · Smaller Download',
    'Gemma 2 2B · دانلود کمتر',
    1493
  ),
  createGraphicsCardModel(
    'gemma-2-9b-it-q4f16_1-MLC',
    'Gemma 2 9B · 16 GB Graphics Card',
    'Gemma 2 9B · کارت گرافیک ۱۶ گیگ',
    5222
  ),
  createGraphicsCardModel(
    'gemma3-1b-it-q4f16_1-MLC',
    'Gemma 3 1B · Light',
    'Gemma 3 1B · سبک',
    602
  ),
  createGraphicsCardModel(
    'Qwen3.5-0.8B-q4f16_1-MLC',
    'Qwen 3.5 0.8B · Ultra-Light',
    'Qwen 3.5 0.8B · خیلی سبک',
    447
  ),
  createGraphicsCardModel(
    'Qwen3.5-2B-q4f16_1-MLC',
    'Qwen 3.5 2B · Balanced',
    'Qwen 3.5 2B · متعادل',
    1083
  ),
  createGraphicsCardModel(
    'Qwen3.5-4B-q4f16_1-MLC',
    'Qwen 3.5 4B · Strong',
    'Qwen 3.5 4B · قوی',
    2390
  ),
  createGraphicsCardModel(
    'Qwen3-0.6B-q4f16_1-MLC',
    'Qwen 3 0.6B · Tiny',
    'Qwen 3 0.6B · بسیار سبک',
    352
  ),
  createGraphicsCardModel(
    'Qwen3-1.7B-q4f16_1-MLC',
    'Qwen 3 1.7B · Fast',
    'Qwen 3 1.7B · سریع',
    984
  ),
  createGraphicsCardModel(
    'Qwen3-4B-q4f16_1-MLC',
    'Qwen 3 4B · High Quality',
    'Qwen 3 4B · دقت بالا',
    2279
  ),
  createGraphicsCardModel(
    'Qwen3-8B-q4f16_1-MLC',
    'Qwen 3 8B · 16 GB Graphics Card',
    'Qwen 3 8B · کارت گرافیک ۱۶ گیگ',
    4624
  ),
  createGraphicsCardModel(
    'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    'Qwen 2.5 0.5B · Tiny',
    'Qwen 2.5 0.5B · خیلی سبک',
    290
  ),
  createGraphicsCardModel(
    'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    'Qwen 2.5 1.5B · Light',
    'Qwen 2.5 1.5B · سبک',
    880
  ),
  createGraphicsCardModel(
    'Qwen2.5-3B-Instruct-q4f16_1-MLC',
    'Qwen 2.5 3B · Balanced',
    'Qwen 2.5 3B · متعادل',
    1748
  ),
  createGraphicsCardModel(
    'Qwen2.5-7B-Instruct-q4f16_1-MLC',
    'Qwen 2.5 7B · 16 GB Graphics Card',
    'Qwen 2.5 7B · کارت گرافیک ۱۶ گیگ',
    4296
  ),
  createGraphicsCardModel(
    'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    'Llama 3.2 1B · Fast',
    'Llama 3.2 1B · سریع',
    705
  ),
  createGraphicsCardModel(
    'Llama-3.2-3B-Instruct-q4f16_1-MLC',
    'Llama 3.2 3B · Balanced',
    'Llama 3.2 3B · متعادل',
    1817
  ),
  createGraphicsCardModel('SmolLM3-3B-q4f16_1-MLC', 'SmolLM3 3B', 'SmolLM3 3B', 1747),
];

/** Extra models that turn other spoken languages into English for the Mozilla translator. */
export const MT_HELPER_OPTIONS: SelectableModelOption[] = DOWNLOADED_PAIRS.map(
  ({ pair, approxMB }) => {
    const language = pair.split('-')[0] as LanguageCode;
    return {
      id: getFirefoxModelId(pair),
      nameEn: `Mozilla · ${LANGUAGE_NAMES.en.of(language)} to English`,
      nameFa: `موزیلا · ${LANGUAGE_NAMES.fa.of(language)} به انگلیسی`,
      approxMB,
      store: 'cache-api',
      sourceLabel: 'Mozilla Firefox Translations',
      mtKind: 'firefox',
      lang: 'multi',
    };
  }
);
