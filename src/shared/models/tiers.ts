import {
  isPersianLanguage,
  type CustomModel,
  type LanguageCode,
  type PipelineStage,
  type TargetLanguageCode,
} from '../types';
import { DOWNLOADED_PAIRS, getFirefoxModelId } from './firefox-models';

/** English to Persian on the processor. It is part of the extension, so it always works. */
export const FIREFOX_MODEL_ID = getFirefoxModelId('en-fa');
export const NLLB_MODEL_ID = 'Xenova/nllb-200-distilled-600M';
/** Writes the most natural spoken Persian. The second one is for graphics cards without 16-bit numbers. */
export const GEMMA_MODEL_ID = 'gemma-4-E2B-it-q4f16_1-MLC';
export const GEMMA_OLDER_GPU_MODEL_ID = 'gemma-4-E2B-it-q4f32_1-MLC';
export const GEMMA_2_MODEL_ID = 'gemma-2-2b-it-q4f16_1-MLC-1k';
/** Hears all languages. It is loaded only for videos without captions. */
export const LISTENING_MODEL_ID = 'onnx-community/whisper-base';
export const TINY_LISTENING_MODEL_ID = 'onnx-community/whisper-tiny';
export const ACCURATE_LISTENING_MODEL_ID = 'onnx-community/whisper-small';
export const BEST_LISTENING_MODEL_ID = 'onnx-community/whisper-large-v3-turbo';
export const DEFAULT_PERSIAN_VOICE = 'ava-parisa';
/** The standard voice up to version 0.3.0. */
export const OLD_MANA_VOICE = 'fa_IR-mana-medium';
/** The model that Parisa, Mana and the man share. */
export const AVA_MODEL_ID = 'tiny-ava-v2';
export const DEFAULT_ENGLISH_VOICE = 'en_US-hfc_female-medium';

const LANGUAGE_NAMES = {
  en: new Intl.DisplayNames('en', { type: 'language' }),
  fa: new Intl.DisplayNames('fa', { type: 'language' }),
};

export type ComputeDevice = 'webgpu' | 'wasm';
export type QuantizationDtype = 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';

export interface SelectableModelOption {
  id: string;
  nameEn: string;
  nameFa: string;
  /** Size of the download. */
  approxMB: number;
  /** The same without a graphics card, where some models use smaller files. */
  processorMB?: number;
  store: 'cache-api' | 'opfs' | 'built-in';
  sourceLabel: string;
  preferredDevice?: ComputeDevice;
  dtype?: QuantizationDtype;
  mtKind?: 'firefox' | 'nllb' | 'webllm';
  /** On the processor it would need more memory than a browser gives to one program. */
  graphicsCardOnly?: boolean;
  lang?: Exclude<LanguageCode, 'auto'> | 'multi';
  /** The model whose files this one uses, when several share one download. */
  filesId?: string;
  /** Works, but is not one of the tested recommendations. */
  experimental?: boolean;
}

export interface CloudModelOption {
  id: string;
  nameEn: string;
  nameFa: string;
}

/** Google serves the 2.5 models only to accounts that used them before. */
export const GEMINI_TEXT_MODEL_OPTIONS: CloudModelOption[] = [
  {
    id: 'gemini-3.5-flash-lite',
    nameEn: 'Gemini 3.5 Flash-Lite · Fast ★',
    nameFa: 'Gemini 3.5 Flash-Lite · سریع ★',
  },
  {
    id: 'gemini-3.8-flash',
    nameEn: 'Gemini 3.8 Flash · Better Quality',
    nameFa: 'Gemini 3.8 Flash · کیفیت بهتر',
  },
  {
    id: 'gemini-2.5-flash-lite',
    nameEn: 'Gemini 2.5 Flash-Lite · Older Accounts',
    nameFa: 'Gemini 2.5 Flash-Lite · حساب‌های قدیمی',
  },
  {
    id: 'gemini-2.5-flash',
    nameEn: 'Gemini 2.5 Flash · Older Accounts',
    nameFa: 'Gemini 2.5 Flash · حساب‌های قدیمی',
  },
  {
    id: 'gemini-2.5-pro',
    nameEn: 'Gemini 2.5 Pro · Older Accounts, Paid',
    nameFa: 'Gemini 2.5 Pro · حساب‌های قدیمی، پولی',
  },
];

/** The 2.5 voices ended on 17 November 2026. These two took their place. */
export const GEMINI_TTS_MODEL_OPTIONS: CloudModelOption[] = [
  {
    id: 'gemini-3.8-flash-tts',
    nameEn: 'Gemini 3.8 Flash TTS',
    nameFa: 'Gemini 3.8 Flash TTS',
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    nameEn: 'Gemini 3.8 Flash-Lite TTS · Lighter',
    nameFa: 'Gemini 3.8 Flash-Lite TTS · سبک‌تر',
  },
];

export const ASR_MODEL_OPTIONS: SelectableModelOption[] = [
  {
    id: 'onnx-community/moonshine-tiny-ONNX',
    nameEn: 'Moonshine Tiny · Ultra-Fast EN',
    nameFa: 'Moonshine Tiny · بسیار سریع EN',
    approxMB: 80,
    processorMB: 32,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'en',
    experimental: true,
  },
  {
    id: 'onnx-community/moonshine-base-ONNX',
    nameEn: 'Moonshine Base · Fast EN',
    nameFa: 'Moonshine Base · سریع و دقیق EN',
    approxMB: 158,
    processorMB: 67,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'en',
  },
  {
    id: 'onnx-community/distil-small.en',
    nameEn: 'Distil-Whisper Small · Fast EN',
    nameFa: 'Distil-Whisper Small · سریع EN',
    approxMB: 542,
    processorMB: 176,
    store: 'cache-api',
    sourceLabel: 'Hugging Face Distil-Whisper (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'en',
    experimental: true,
  },
  {
    id: TINY_LISTENING_MODEL_ID,
    nameEn: 'Whisper Tiny · Fast CPU',
    nameFa: 'Whisper Tiny · سبک و سریع',
    approxMB: 45,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'wasm',
    dtype: 'q8',
    lang: 'multi',
    experimental: true,
  },
  {
    id: LISTENING_MODEL_ID,
    nameEn: 'Whisper Base · Balanced',
    nameFa: 'Whisper Base · متعادل',
    approxMB: 210,
    processorMB: 81,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'multi',
  },
  {
    id: ACCURATE_LISTENING_MODEL_ID,
    nameEn: 'Whisper Small · Accurate',
    nameFa: 'Whisper Small · دقت بالا',
    approxMB: 590,
    processorMB: 253,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'multi',
  },
  {
    id: 'Xenova/whisper-medium',
    nameEn: 'Whisper Medium · Multilingual',
    nameFa: 'Whisper Medium · چندزبانه قوی',
    approxMB: 684,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q4',
    graphicsCardOnly: true,
    lang: 'multi',
    experimental: true,
  },
  {
    id: BEST_LISTENING_MODEL_ID,
    nameEn: 'Whisper Large v3 · Best GPU',
    nameFa: 'Whisper Large v3 · بهترین GPU',
    approxMB: 763,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q4',
    lang: 'multi',
  },
  {
    id: 'onnx-community/moonshine-tiny-ar-ONNX',
    nameEn: 'Moonshine Tiny · Arabic',
    nameFa: 'Moonshine Tiny · عربی',
    approxMB: 80,
    processorMB: 32,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'ar',
    experimental: true,
  },
  {
    // The tiny model of this language lacks a file that the browser needs
    id: 'onnx-community/moonshine-base-ja-ONNX',
    nameEn: 'Moonshine Base · Japanese',
    nameFa: 'Moonshine Base · ژاپنی',
    approxMB: 155,
    processorMB: 65,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'ja',
    experimental: true,
  },
  {
    id: 'onnx-community/moonshine-tiny-ko-ONNX',
    nameEn: 'Moonshine Tiny · Korean',
    nameFa: 'Moonshine Tiny · کره‌ای',
    approxMB: 80,
    processorMB: 32,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'ko',
    experimental: true,
  },
  {
    // The tiny model of this language lacks a file that the browser needs
    id: 'onnx-community/moonshine-base-zh-ONNX',
    nameEn: 'Moonshine Base · Chinese',
    nameFa: 'Moonshine Base · چینی',
    approxMB: 155,
    processorMB: 65,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'zh',
    experimental: true,
  },
];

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

/** One small model with three Persian voices. */
export const AVA_MODEL_OPTION: SelectableModelOption = {
  id: AVA_MODEL_ID,
  nameEn: 'Parisa, Mana and Persian Man',
  nameFa: 'پریسا، مانا و مرد ایرانی',
  approxMB: 48,
  store: 'opfs',
  sourceLabel: 'Hugging Face (mehdi-hf/tiny-ava)',
  lang: 'fa',
};

export const TTS_MODEL_OPTIONS: SelectableModelOption[] = [
  {
    id: 'browser-speech-synthesis',
    nameEn: 'System Voice · 0 MB',
    nameFa: 'صدای سیستم · ۰ MB',
    approxMB: 0,
    store: 'built-in',
    sourceLabel: 'OS Built-in',
    lang: 'multi',
  },
  ...[
    { id: 'ava-parisa', nameEn: 'Parisa · Woman', nameFa: 'پریسا · زن' },
    { id: 'ava-mana', nameEn: 'Mana · Woman', nameFa: 'مانا · زن' },
    { id: 'ava-man', nameEn: 'Persian Man', nameFa: 'مرد ایرانی' },
  ].map((voice) => ({
    ...voice,
    approxMB: AVA_MODEL_OPTION.approxMB,
    store: AVA_MODEL_OPTION.store,
    sourceLabel: AVA_MODEL_OPTION.sourceLabel,
    lang: 'fa' as const,
    filesId: AVA_MODEL_ID,
  })),
  {
    id: OLD_MANA_VOICE,
    nameEn: 'Mana · First Version',
    nameFa: 'مانا · نسخه اول',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (MahtaFetrat/Mana-Persian-Piper)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'fa_IR-magnoliasis-medium',
    nameEn: 'Magnoliasis · Iranian Female',
    nameFa: 'مگنولیا · زن ایرانی جدید',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'fa_IR-mantatts-par',
    nameEn: 'ManaTTS Par · Iranian New',
    nameFa: 'مانا پار · ایرانی جدید',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (kiarashQ/fa-ir-tts-piper)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'fa-haaniye_low',
    nameEn: 'Haaniye · Fast Iranian Female',
    nameFa: 'هانیه · زن ایرانی سریع',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (vits-piper-fa-haaniye)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'fa_en-rezahedayatfar-ibrahimwalk-medium',
    nameEn: 'Reza+Ibrahim · FA+EN Bilingual',
    nameFa: 'رضا+ابراهیم · دوزبانه فارسی+انگلیسی',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (mah92/FA_EN-Piper)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'fa_IR-ganji-medium',
    nameEn: 'Ganji · Iranian Casual',
    nameFa: 'گنجی · ایرانی محاوره‌ای',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'fa_IR-ganji_adabi-medium',
    nameEn: 'Ganji Adabi · Formal',
    nameFa: 'گنجی ادبی · رسمی',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'fa_IR-reza_ibrahim-medium',
    nameEn: 'Reza Ibrahim · Male',
    nameFa: 'رضا ابراهیم · مرد',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'fa_IR-amir-medium',
    nameEn: 'Amir · Male',
    nameFa: 'امیر · مرد',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'fa_IR-gyro-medium',
    nameEn: 'Gyro · Male',
    nameFa: 'گیرو · مرد',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
    experimental: true,
  },
  {
    id: 'en_US-hfc_female-medium',
    nameEn: 'HFC Female · English',
    nameFa: 'انگلیسی زن · Piper',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'en',
  },
  {
    id: 'en_US-lessac-medium',
    nameEn: 'Lessac · English Female',
    nameFa: 'انگلیسی زن Lessac · Piper',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'en',
  },
  {
    id: 'en_US-kristin-medium',
    nameEn: 'Kristin · English Female',
    nameFa: 'انگلیسی زن Kristin · Piper',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'en',
    experimental: true,
  },
  {
    id: 'en_US-joe-medium',
    nameEn: 'Joe · English Male',
    nameFa: 'انگلیسی مرد Joe · Piper',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'en',
    experimental: true,
  },
  {
    id: 'en_US-norman-medium',
    nameEn: 'Norman · English Male',
    nameFa: 'انگلیسی مرد Norman · Piper',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'en',
    experimental: true,
  },
  {
    id: 'en_US-john-medium',
    nameEn: 'John · English Male',
    nameFa: 'انگلیسی مرد John · Piper',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'en',
    experimental: true,
  },
];

/** Tells the people in a video apart, so each one gets a voice. */
export const SPEAKER_MODEL_OPTION: SelectableModelOption = {
  id: 'campplus-voxceleb-16k',
  nameEn: 'CAM++ · Speaker Recognition',
  nameFa: 'CAM++ · تشخیص گوینده',
  approxMB: 30,
  store: 'opfs',
  sourceLabel: 'Hugging Face (csukuangfj/speaker-embedding-models)',
  lang: 'multi',
};

const STAGE_OPTIONS: Record<PipelineStage, SelectableModelOption[]> = {
  asr: ASR_MODEL_OPTIONS,
  mt: MT_MODEL_OPTIONS,
  tts: TTS_MODEL_OPTIONS,
};

let customModels: CustomModel[] = [];

/** Every page and worker calls this with the settings, so the lookups below know the models. */
export function setCustomModels(models: CustomModel[]): void {
  customModels = models;
}

/** The list for one step, with the models the user added. */
export function getModelOptions(stage: PipelineStage): SelectableModelOption[] {
  return [...STAGE_OPTIONS[stage], ...customModels.filter((model) => model.stage === stage)];
}

function getAllModels(): SelectableModelOption[] {
  return [
    ...ASR_MODEL_OPTIONS,
    ...MT_MODEL_OPTIONS,
    ...MT_HELPER_OPTIONS,
    ...TTS_MODEL_OPTIONS,
    AVA_MODEL_OPTION,
    SPEAKER_MODEL_OPTION,
    ...customModels,
  ];
}

export function getDownloadableModels(): SelectableModelOption[] {
  return getAllModels().filter(({ store, filesId }) => store !== 'built-in' && !filesId);
}

export function findModelOption(modelId: string): SelectableModelOption | undefined {
  return getAllModels().find(({ id }) => id === modelId);
}

/** The download a model belongs to, which is the model itself for most. */
export function getFilesId(modelId: string): string {
  return findModelOption(modelId)?.filesId ?? modelId;
}

export const isAvaVoice = (voiceId: string): boolean => getFilesId(voiceId) === AVA_MODEL_ID;

export function findCustomModel(modelId: string): CustomModel | undefined {
  return customModels.find(({ id }) => id === modelId);
}

export const NLLB_LANG_CODES: Record<Exclude<LanguageCode, 'auto'>, string> = {
  en: 'eng_Latn',
  de: 'deu_Latn',
  fr: 'fra_Latn',
  es: 'spa_Latn',
  ar: 'arb_Arab',
  tr: 'tur_Latn',
  ru: 'rus_Cyrl',
  zh: 'zho_Hans',
  ja: 'jpn_Jpan',
  ko: 'kor_Hang',
  it: 'ita_Latn',
  pt: 'por_Latn',
  hi: 'hin_Deva',
  fa: 'pes_Arab', // Western / Iranian Persian
  prs: 'prs_Arab', // Eastern / Afghan Dari
};

export const WHISPER_LANG_NAMES: Record<Exclude<LanguageCode, 'auto'>, string> = {
  en: 'english',
  de: 'german',
  fr: 'french',
  es: 'spanish',
  ar: 'arabic',
  tr: 'turkish',
  ru: 'russian',
  zh: 'chinese',
  ja: 'japanese',
  ko: 'korean',
  it: 'italian',
  pt: 'portuguese',
  hi: 'hindi',
  fa: 'persian',
  prs: 'persian',
};

export const ENGLISH_LANG_LABELS: Record<LanguageCode, string> = {
  auto: 'the spoken language',
  en: 'English',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  ar: 'Arabic',
  tr: 'Turkish',
  ru: 'Russian',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  it: 'Italian',
  pt: 'Portuguese',
  hi: 'Hindi',
  fa: 'Iranian Persian (fa-IR)',
  prs: 'Afghan Dari Persian (fa-AF)',
};

export const SOURCE_LANGUAGE_LIST: LanguageCode[] = [
  'auto',
  'en',
  'de',
  'fr',
  'es',
  'ar',
  'tr',
  'ru',
  'zh',
  'ja',
  'ko',
  'it',
  'pt',
  'hi',
  'fa',
  'prs',
];

export const TARGET_LANGUAGE_LIST: TargetLanguageCode[] = ['fa', 'prs', 'en'];

/** Keeps the chosen voice when it speaks the language, else takes the standard one. */
export function getVoiceForLanguage(voiceId: string, targetLang: TargetLanguageCode): string {
  const wanted = isPersianLanguage(targetLang) ? 'fa' : 'en';
  const lang = findModelOption(voiceId)?.lang;
  if (lang === wanted || lang === 'multi') return voiceId;
  return wanted === 'fa' ? DEFAULT_PERSIAN_VOICE : DEFAULT_ENGLISH_VOICE;
}

/** The model that really runs. Without a graphics card, a smaller one stands in for some models. */
export function getRunningModelId(modelId: string, hasWebGPU: boolean): string {
  const option = findModelOption(modelId);
  if (hasWebGPU) return modelId;
  if (option?.mtKind === 'webllm') return FIREFOX_MODEL_ID;
  return option?.graphicsCardOnly ? ACCURATE_LISTENING_MODEL_ID : modelId;
}

export function resolveEffectiveDevice(
  preferred: ComputeDevice,
  hasWebGPU: boolean
): ComputeDevice {
  if (preferred === 'webgpu' && hasWebGPU) {
    return 'webgpu';
  }
  return 'wasm';
}
