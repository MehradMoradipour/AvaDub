import { DOWNLOADED_PAIRS, getFirefoxModelId } from './firefox-models';
import {
  isPersianLanguage,
  type CustomModel,
  type LanguageCode,
  type PipelineStage,
  type TargetLanguageCode,
} from './types';

/** English to Persian on the processor. It is part of the extension, so it always works. */
export const FIREFOX_MODEL_ID = getFirefoxModelId('en-fa');
export const NLLB_MODEL_ID = 'Xenova/nllb-200-distilled-600M';
/** Writes the most natural spoken Persian. The second one is for graphics cards without 16-bit numbers. */
export const GEMMA_MODEL_ID = 'gemma-4-E2B-it-q4f16_1-MLC';
export const GEMMA_OLDER_GPU_MODEL_ID = 'gemma-4-E2B-it-q4f32_1-MLC';
/** Hears all languages. It is loaded only for videos without captions. */
export const LISTENING_MODEL_ID = 'onnx-community/whisper-base';
export const DEFAULT_PERSIAN_VOICE = 'ava-parisa';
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
  approxMB: number;
  store: 'cache-api' | 'opfs' | 'built-in';
  sourceLabel: string;
  preferredDevice?: ComputeDevice;
  dtype?: QuantizationDtype;
  mtKind?: 'firefox' | 'nllb' | 'webllm';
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
  freeQuotaNoteEn: string;
  freeQuotaNoteFa: string;
}

export const GEMINI_TEXT_MODEL_OPTIONS: CloudModelOption[] = [
  {
    id: 'gemini-2.5-flash-lite',
    nameEn: 'Gemini 2.5 Flash-Lite · Free ★',
    nameFa: 'Gemini 2.5 Flash-Lite · رایگان ★',
    freeQuotaNoteEn: 'Highest free quota (~15–30 RPM / 1,000/day)',
    freeQuotaNoteFa: 'بیشترین سهمیه رایگان (~۱۰۰۰ درخواست روزانه)',
  },
  {
    id: 'gemini-2.5-flash',
    nameEn: 'Gemini 2.5 Flash · Balanced',
    nameFa: 'Gemini 2.5 Flash · متعادل',
    freeQuotaNoteEn: 'Great quality (~10–15 RPM / 250/day free)',
    freeQuotaNoteFa: 'کیفیت عالی (~۲۵۰ درخواست روزانه رایگان)',
  },
  {
    id: 'gemini-2.5-pro',
    nameEn: 'Gemini 2.5 Pro · Best (Paid)',
    nameFa: 'Gemini 2.5 Pro · بهترین (پولی)',
    freeQuotaNoteEn: 'Best translation quality — Paid tier recommended',
    freeQuotaNoteFa: 'بالاترین کیفیت ترجمه — مناسب اکانت پولی',
  },
];

export const GEMINI_TTS_MODEL_OPTIONS: CloudModelOption[] = [
  {
    id: 'gemini-2.5-flash-preview-tts',
    nameEn: 'Flash TTS (10/day Free)',
    nameFa: 'Flash TTS (۱۰ تا رایگان روزانه)',
    freeQuotaNoteEn: 'Free tier capped at 10 req/day; unlimited on Paid',
    freeQuotaNoteFa: 'سقف رایگان: ۱۰ درخواست در روز؛ نامحدود در پولی',
  },
  {
    id: 'gemini-2.5-pro-preview-tts',
    nameEn: 'Pro TTS (Paid)',
    nameFa: 'Pro TTS (پولی)',
    freeQuotaNoteEn: 'Studio Pro voice — requires Paid Billing',
    freeQuotaNoteFa: 'صدای استودیویی — نیازمند اکانت پولی',
  },
];

export const ASR_MODEL_OPTIONS: SelectableModelOption[] = [
  {
    id: 'onnx-community/moonshine-tiny-ONNX',
    nameEn: 'Moonshine Tiny · Ultra-Fast EN',
    nameFa: 'Moonshine Tiny · بسیار سریع EN',
    approxMB: 65,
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
    approxMB: 130,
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
    approxMB: 240,
    store: 'cache-api',
    sourceLabel: 'Hugging Face Distil-Whisper (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'en',
    experimental: true,
  },
  {
    id: 'onnx-community/whisper-tiny',
    nameEn: 'Whisper Tiny · Fast CPU',
    nameFa: 'Whisper Tiny · سبک و سریع',
    approxMB: 95,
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
    approxMB: 165,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'multi',
  },
  {
    id: 'onnx-community/whisper-small',
    nameEn: 'Whisper Small · Accurate',
    nameFa: 'Whisper Small · دقت بالا',
    approxMB: 586,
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
    approxMB: 760,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q4',
    lang: 'multi',
    experimental: true,
  },
  {
    id: 'onnx-community/whisper-large-v3-turbo',
    nameEn: 'Whisper Large v3 · Best GPU',
    nameFa: 'Whisper Large v3 · بهترین GPU',
    approxMB: 759,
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
    approxMB: 65,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'ar',
    experimental: true,
  },
  {
    id: 'onnx-community/moonshine-tiny-ja-ONNX',
    nameEn: 'Moonshine Tiny · Japanese',
    nameFa: 'Moonshine Tiny · ژاپنی',
    approxMB: 65,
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
    approxMB: 65,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'ko',
    experimental: true,
  },
  {
    id: 'onnx-community/moonshine-tiny-zh-ONNX',
    nameEn: 'Moonshine Tiny · Chinese',
    nameFa: 'Moonshine Tiny · چینی',
    approxMB: 65,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'zh',
    experimental: true,
  },
];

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
  {
    id: GEMMA_MODEL_ID,
    nameEn: 'Gemma 4 E2B · Graphics Card',
    nameFa: 'Gemma 4 E2B · کارت گرافیک',
    approxMB: 2830,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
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
  {
    id: GEMMA_OLDER_GPU_MODEL_ID,
    nameEn: 'Gemma 4 E2B · Older Graphics Card',
    nameFa: 'Gemma 4 E2B · کارت گرافیک قدیمی‌تر',
    approxMB: 2830,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4',
    mtKind: 'webllm',
    lang: 'multi',
    experimental: true,
  },
  {
    id: 'gemma-2-2b-it-q4f16_1-MLC-1k',
    nameEn: 'Gemma 2 2B · Smaller Download',
    nameFa: 'Gemma 2 2B · دانلود کمتر',
    approxMB: 1500,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
    experimental: true,
  },
  {
    id: 'gemma-2-9b-it-q4f16_1-MLC',
    nameEn: 'Gemma 2 9B · 16 GB Graphics Card',
    nameFa: 'Gemma 2 9B · کارت گرافیک ۱۶ گیگ',
    approxMB: 5200,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
    experimental: true,
  },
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

export function resolveEffectiveDevice(
  preferred: ComputeDevice,
  hasWebGPU: boolean
): ComputeDevice {
  if (preferred === 'webgpu' && hasWebGPU) {
    return 'webgpu';
  }
  return 'wasm';
}
