import {
  isPersianLanguage,
  type HardwareCapabilities,
  type HardwareTierId,
  type LanguageCode,
  type TargetLanguageCode,
} from './types';

export type ComputeDevice = 'webgpu' | 'wasm';
export type QuantizationDtype = 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';
export type LocalTtsBackend = 'piper-onnx' | 'web-speech';
export type LocalMtBackend = 'nllb' | 'webgpu-llm' | 'chrome-or-nllb';

export interface SelectableModelOption {
  id: string;
  nameEn: string;
  nameFa: string;
  approxMB: number;
  store: 'cache-api' | 'opfs' | 'built-in';
  sourceLabel: string;
  preferredDevice?: ComputeDevice;
  dtype?: QuantizationDtype;
  mtKind?: 'nllb' | 'webllm' | 'llm' | 'chrome';
  lang?: Exclude<LanguageCode, 'auto'> | 'multi';
}

export const ASR_MODEL_OPTIONS: SelectableModelOption[] = [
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
  },
  {
    id: 'onnx-community/whisper-base',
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
    approxMB: 360,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'multi',
  },
  {
    id: 'onnx-community/whisper-large-v3-turbo',
    nameEn: 'Whisper Large v3 · Best GPU',
    nameFa: 'Whisper Large v3 · بهترین GPU',
    approxMB: 950,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q4',
    lang: 'multi',
  },
];

export const MT_MODEL_OPTIONS: SelectableModelOption[] = [
  {
    id: 'Xenova/nllb-200-distilled-600M',
    nameEn: 'NLLB-200 600M · CPU/GPU',
    nameFa: 'NLLB-200 600M · پایدار CPU/GPU',
    approxMB: 860,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'wasm',
    dtype: 'q8',
    mtKind: 'nllb',
    lang: 'multi',
  },
  {
    id: 'gemma-2-2b-it-q4f16_1-MLC-1k',
    nameEn: 'Gemma 2 2B · Fast GPU',
    nameFa: 'Gemma 2 2B · فارسی روان GPU',
    approxMB: 1350,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'gemma-2-9b-it-q4f16_1-MLC',
    nameEn: 'Gemma 2 9B · 16GB+ GPU',
    nameFa: 'Gemma 2 9B · رم ۱۶+ GPU',
    approxMB: 5200,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'chrome-built-in-translator',
    nameEn: 'Browser Built-in · 0 MB',
    nameFa: 'مترجم داخلی مرورگر · ۰ MB',
    approxMB: 0,
    store: 'built-in',
    sourceLabel: 'Browser Built-in',
    mtKind: 'chrome',
    lang: 'multi',
  },
];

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
  {
    id: 'fa_IR-mana-medium',
    nameEn: 'Mana · Iranian ★',
    nameFa: 'مانا · فارسی ایران ★',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (Mana-Persian-Piper)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-ganji-medium',
    nameEn: 'Ganji · Iranian Casual',
    nameFa: 'گنجی · ایرانی محاوره‌ای',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-ganji_adabi-medium',
    nameEn: 'Ganji Adabi · Formal',
    nameFa: 'گنجی ادبی · رسمی',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-reza_ibrahim-medium',
    nameEn: 'Reza Ibrahim · Male',
    nameFa: 'رضا ابراهیم · مرد',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-amir-medium',
    nameEn: 'Amir · Male',
    nameFa: 'امیر · مرد',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-gyro-medium',
    nameEn: 'Gyro · Male',
    nameFa: 'گیرو · مرد',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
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
    nameEn: 'Lessac · English',
    nameFa: 'انگلیسی Lessac · Piper',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'en',
  },
];

export const ALL_LOCAL_MODEL_IDS: string[] = [
  ...ASR_MODEL_OPTIONS,
  ...MT_MODEL_OPTIONS,
  ...TTS_MODEL_OPTIONS,
]
  .filter((m) => m.store !== 'built-in')
  .map((m) => m.id);

export function findModelOption(modelId: string): SelectableModelOption | undefined {
  return (
    ASR_MODEL_OPTIONS.find((m) => m.id === modelId) ||
    MT_MODEL_OPTIONS.find((m) => m.id === modelId) ||
    TTS_MODEL_OPTIONS.find((m) => m.id === modelId)
  );
}

export interface TierSpec {
  id: HardwareTierId;
  order: number;
  approxDownloadMB: number;
  recommendedMinRamGB: number;
  requiresWebGPU: boolean;
  asr: {
    modelId: string;
    preferredDevice: ComputeDevice;
    dtype: QuantizationDtype;
    label: string;
  };
  mt: {
    backend: LocalMtBackend;
    modelId: string;
    preferredDevice: ComputeDevice;
    dtype: QuantizationDtype;
    label: string;
  };
  tts: {
    backend: LocalTtsBackend;
    defaultPersianVoice: string;
    defaultEnglishVoice: string;
    label: string;
  };
}

export const TIER_SPECS: Record<HardwareTierId, TierSpec> = {
  'ultra-light': {
    id: 'ultra-light',
    order: 1,
    approxDownloadMB: 955,
    recommendedMinRamGB: 4,
    requiresWebGPU: false,
    asr: {
      modelId: 'onnx-community/whisper-tiny',
      preferredDevice: 'wasm',
      dtype: 'q8',
      label: 'Whisper Tiny (q8)',
    },
    mt: {
      backend: 'nllb',
      modelId: 'Xenova/nllb-200-distilled-600M',
      preferredDevice: 'wasm',
      dtype: 'q8',
      label: 'NLLB-200 Distilled 600M (q8)',
    },
    tts: {
      backend: 'web-speech',
      defaultPersianVoice: 'browser-speech-synthesis',
      defaultEnglishVoice: 'browser-speech-synthesis',
      label: 'Browser Voice (0 MB)',
    },
  },
  balanced: {
    id: 'balanced',
    order: 2,
    approxDownloadMB: 1088,
    recommendedMinRamGB: 8,
    requiresWebGPU: false,
    asr: {
      modelId: 'onnx-community/whisper-base',
      preferredDevice: 'webgpu',
      dtype: 'q8',
      label: 'Whisper Base (WebGPU/WASM)',
    },
    mt: {
      backend: 'nllb',
      modelId: 'Xenova/nllb-200-distilled-600M',
      preferredDevice: 'wasm',
      dtype: 'q8',
      label: 'NLLB-200 Distilled 600M (q8)',
    },
    tts: {
      backend: 'piper-onnx',
      defaultPersianVoice: 'fa_IR-mana-medium',
      defaultEnglishVoice: 'en_US-hfc_female-medium',
      label: 'Piper Mana Persian Neural Voice',
    },
  },
  'high-quality': {
    id: 'high-quality',
    order: 3,
    approxDownloadMB: 1773,
    recommendedMinRamGB: 12,
    requiresWebGPU: true,
    asr: {
      modelId: 'onnx-community/whisper-small',
      preferredDevice: 'webgpu',
      dtype: 'q8',
      label: 'Whisper Small (WebGPU)',
    },
    mt: {
      backend: 'webgpu-llm',
      modelId: 'gemma-2-2b-it-q4f16_1-MLC-1k',
      preferredDevice: 'webgpu',
      dtype: 'q4f16',
      label: 'Gemma 2 2B WebLLM (Sharded GPU)',
    },
    tts: {
      backend: 'piper-onnx',
      defaultPersianVoice: 'fa_IR-mana-medium',
      defaultEnglishVoice: 'en_US-hfc_female-medium',
      label: 'Piper Mana Persian Neural Voice',
    },
  },
  'max-quality': {
    id: 'max-quality',
    order: 4,
    approxDownloadMB: 6213,
    recommendedMinRamGB: 16,
    requiresWebGPU: true,
    asr: {
      modelId: 'onnx-community/whisper-large-v3-turbo',
      preferredDevice: 'webgpu',
      dtype: 'q4',
      label: 'Whisper Large v3 Turbo (WebGPU q4)',
    },
    mt: {
      backend: 'webgpu-llm',
      modelId: 'gemma-2-9b-it-q4f16_1-MLC',
      preferredDevice: 'webgpu',
      dtype: 'q4f16',
      label: 'Gemma 2 9B WebLLM (16 GB+ RAM GPU)',
    },
    tts: {
      backend: 'piper-onnx',
      defaultPersianVoice: 'fa_IR-mana-medium',
      defaultEnglishVoice: 'en_US-hfc_female-medium',
      label: 'Piper Mana Persian Neural Voice',
    },
  },
};

export const TIER_LIST: TierSpec[] = Object.values(TIER_SPECS).sort(
  (a, b) => a.order - b.order
);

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

export function getPresetModelsForTier(
  tier: HardwareTierId,
  targetLang: TargetLanguageCode
): { asrModelId: string; mtModelId: string; ttsModelId: string } {
  const spec = getTierSpec(tier);
  return {
    asrModelId: spec.asr.modelId,
    mtModelId: spec.mt.modelId,
    ttsModelId: isPersianLanguage(targetLang)
      ? spec.tts.defaultPersianVoice
      : spec.tts.defaultEnglishVoice,
  };
}

export function recommendTierForHardware(input: {
  hasWebGPU: boolean;
  deviceMemoryGB: number;
  hardwareConcurrency: number;
}): HardwareTierId {
  const { hasWebGPU, deviceMemoryGB, hardwareConcurrency } = input;

  if (!hasWebGPU) {
    if (deviceMemoryGB >= 8 && hardwareConcurrency >= 6) {
      return 'balanced';
    }
    return 'ultra-light';
  }

  if (deviceMemoryGB >= 16 && hardwareConcurrency >= 10) {
    return 'max-quality';
  }

  if (deviceMemoryGB >= 8 && hardwareConcurrency >= 8) {
    return 'high-quality';
  }

  if (deviceMemoryGB >= 6 && hardwareConcurrency >= 4) {
    return 'balanced';
  }

  return 'ultra-light';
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

export function getTierSpec(tier: HardwareTierId): TierSpec {
  return TIER_SPECS[tier] ?? TIER_SPECS.balanced;
}

export function buildHardwareCapabilities(params: {
  hasWebGPU: boolean;
  deviceMemoryGB?: number;
  hardwareConcurrency?: number;
  supportsChromeTranslator: boolean;
}): HardwareCapabilities {
  const deviceMemoryGB =
    params.deviceMemoryGB && params.deviceMemoryGB > 0 ? params.deviceMemoryGB : 8;
  const hardwareConcurrency =
    params.hardwareConcurrency && params.hardwareConcurrency > 0
      ? params.hardwareConcurrency
      : 4;

  return {
    hasWebGPU: params.hasWebGPU,
    deviceMemoryGB,
    hardwareConcurrency,
    supportsChromeTranslator: params.supportsChromeTranslator,
    recommendedTier: recommendTierForHardware({
      hasWebGPU: params.hasWebGPU,
      deviceMemoryGB,
      hardwareConcurrency,
    }),
  };
}
