import type { HardwareCapabilities, HardwareTierId, LanguageCode } from './types';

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
  mtKind?: 'nllb' | 'llm' | 'chrome';
  lang?: Exclude<LanguageCode, 'auto'> | 'multi';
}

export const ASR_MODEL_OPTIONS: SelectableModelOption[] = [
  {
    id: 'onnx-community/whisper-tiny',
    nameEn: 'Whisper Tiny (Fastest / CPU)',
    nameFa: 'Whisper Tiny (سریع‌ترین / سبک)',
    approxMB: 95,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'wasm',
    dtype: 'q8',
    lang: 'multi',
  },
  {
    id: 'onnx-community/whisper-base',
    nameEn: 'Whisper Base (Balanced)',
    nameFa: 'Whisper Base (متعادل)',
    approxMB: 165,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'multi',
  },
  {
    id: 'onnx-community/whisper-small',
    nameEn: 'Whisper Small (High Accuracy)',
    nameFa: 'Whisper Small (دقت بالا)',
    approxMB: 360,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'multi',
  },
  {
    id: 'onnx-community/whisper-large-v3-turbo',
    nameEn: 'Whisper Large v3 Turbo (Best / GPU)',
    nameFa: 'Whisper Large v3 Turbo (قوی‌ترین / GPU)',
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
    nameEn: 'NLLB-200 Distilled 600M (CPU / Any PC)',
    nameFa: 'NLLB-200 600M (قابل اجرا روی هر سیستم / CPU)',
    approxMB: 860,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'wasm',
    dtype: 'q8',
    mtKind: 'nllb',
    lang: 'multi',
  },
  {
    id: 'onnx-community/gemma-3-1b-it-ONNX',
    nameEn: 'Gemma 3 1B Instruct (WebGPU — Natural Persian)',
    nameFa: 'Gemma 3 1B (شتاب WebGPU — فارسی روان)',
    approxMB: 780,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (WebGPU ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'llm',
    lang: 'multi',
  },
  {
    id: 'onnx-community/Qwen2.5-1.5B-Instruct',
    nameEn: 'Qwen 2.5 1.5B Instruct (WebGPU — High Persian Quality)',
    nameFa: 'Qwen 2.5 1.5B (شتاب WebGPU — فارسی باکیفیت)',
    approxMB: 1120,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (WebGPU ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'llm',
    lang: 'multi',
  },
  {
    id: 'onnx-community/Qwen2.5-3B-Instruct',
    nameEn: 'Qwen 2.5 3B Instruct (WebGPU — Best In-Browser Persian)',
    nameFa: 'Qwen 2.5 3B (شتاب WebGPU — بهترین فارسی داخل مرورگر)',
    approxMB: 1950,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (WebGPU ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'llm',
    lang: 'multi',
  },
  {
    id: 'chrome-built-in-translator',
    nameEn: 'Browser Built-in Translator (0 MB, NLLB fallback)',
    nameFa: 'مترجم داخلی مرورگر (۰ مگابایت، جایگزین NLLB)',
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
    nameEn: 'Browser / OS Voice (0 MB, Instant)',
    nameFa: 'صدای پیش‌فرض سیستم (۰ مگابایت، فوری)',
    approxMB: 0,
    store: 'built-in',
    sourceLabel: 'OS Built-in',
    lang: 'multi',
  },
  {
    id: 'fa_IR-mana-medium',
    nameEn: 'Piper Persian — Mana (Mana-TTS, Recommended)',
    nameFa: 'صدای عصبی فارسی مانا (Mana-TTS — پیشنهادی)',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (Mana-Persian-Piper)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-ganji-medium',
    nameEn: 'Piper Persian — Ganji (Conversational)',
    nameFa: 'صدای عصبی فارسی گنجی (محاوره‌ای)',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-ganji_adabi-medium',
    nameEn: 'Piper Persian — Ganji Adabi (Clear Formal)',
    nameFa: 'صدای عصبی فارسی گنجی ادبی (رسمی و شمرده)',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-reza_ibrahim-medium',
    nameEn: 'Piper Persian — Reza Ibrahim',
    nameFa: 'صدای عصبی فارسی رضا ابراهیم',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-amir-medium',
    nameEn: 'Piper Persian — Amir',
    nameFa: 'صدای عصبی فارسی امیر',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-gyro-medium',
    nameEn: 'Piper Persian — Gyro',
    nameFa: 'صدای عصبی فارسی گیرو',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'en_US-hfc_female-medium',
    nameEn: 'Piper English — Female (Neural)',
    nameFa: 'صدای عصبی انگلیسی Piper — زن',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'en',
  },
  {
    id: 'en_US-lessac-medium',
    nameEn: 'Piper English — Lessac (Neural)',
    nameFa: 'صدای عصبی انگلیسی Piper — Lessac',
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
    approxDownloadMB: 1008,
    recommendedMinRamGB: 8,
    requiresWebGPU: false,
    asr: {
      modelId: 'onnx-community/whisper-base',
      preferredDevice: 'webgpu',
      dtype: 'q8',
      label: 'Whisper Base (WebGPU/WASM)',
    },
    mt: {
      backend: 'webgpu-llm',
      modelId: 'onnx-community/gemma-3-1b-it-ONNX',
      preferredDevice: 'webgpu',
      dtype: 'q4f16',
      label: 'Gemma 3 1B Instruct (WebGPU)',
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
    approxDownloadMB: 1543,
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
      modelId: 'onnx-community/Qwen2.5-1.5B-Instruct',
      preferredDevice: 'webgpu',
      dtype: 'q4f16',
      label: 'Qwen 2.5 1.5B Instruct (WebGPU)',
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
    approxDownloadMB: 2963,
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
      modelId: 'onnx-community/Qwen2.5-3B-Instruct',
      preferredDevice: 'webgpu',
      dtype: 'q4f16',
      label: 'Qwen 2.5 3B Instruct (WebGPU)',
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
  fa: 'pes_Arab',
};

export const WHISPER_LANG_NAMES: Record<Exclude<LanguageCode, 'auto'>, string> = {
  en: 'english',
  fa: 'persian',
};

export function getPresetModelsForTier(
  tier: HardwareTierId,
  targetLang: Exclude<LanguageCode, 'auto'>
): { asrModelId: string; mtModelId: string; ttsModelId: string } {
  const spec = getTierSpec(tier);
  return {
    asrModelId: spec.asr.modelId,
    mtModelId: spec.mt.modelId,
    ttsModelId:
      targetLang === 'fa'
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
