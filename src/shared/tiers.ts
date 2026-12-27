import type { HardwareCapabilities, HardwareTierId, LanguageCode } from './types';

export type ComputeDevice = 'webgpu' | 'wasm';
export type QuantizationDtype = 'fp16' | 'q8' | 'q4';
export type LocalTtsBackend = 'piper-onnx' | 'web-speech';
export type LocalMtBackend = 'chrome-or-nllb' | 'nllb';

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
    label: string;
  };
}

export const TIER_SPECS: Record<HardwareTierId, TierSpec> = {
  'ultra-light': {
    id: 'ultra-light',
    order: 1,
    approxDownloadMB: 180,
    recommendedMinRamGB: 4,
    requiresWebGPU: false,
    asr: {
      modelId: 'Xenova/whisper-tiny',
      preferredDevice: 'wasm',
      dtype: 'q8',
      label: 'Whisper Tiny (q8)',
    },
    mt: {
      backend: 'chrome-or-nllb',
      modelId: 'Xenova/nllb-200-distilled-600M',
      preferredDevice: 'wasm',
      dtype: 'q4',
      label: 'Chrome Translator / NLLB-600M (q4)',
    },
    tts: {
      backend: 'web-speech',
      label: 'Browser Voice (0 MB)',
    },
  },
  balanced: {
    id: 'balanced',
    order: 2,
    approxDownloadMB: 650,
    recommendedMinRamGB: 8,
    requiresWebGPU: false,
    asr: {
      modelId: 'Xenova/whisper-base',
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
      label: 'Piper Neural ONNX (Persian / English)',
    },
  },
  'high-quality': {
    id: 'high-quality',
    order: 3,
    approxDownloadMB: 1150,
    recommendedMinRamGB: 12,
    requiresWebGPU: true,
    asr: {
      modelId: 'Xenova/whisper-small',
      preferredDevice: 'webgpu',
      dtype: 'q8',
      label: 'Whisper Small (WebGPU)',
    },
    mt: {
      backend: 'nllb',
      modelId: 'Xenova/nllb-200-distilled-600M',
      preferredDevice: 'webgpu',
      dtype: 'q8',
      label: 'NLLB-200 Distilled 600M (WebGPU)',
    },
    tts: {
      backend: 'piper-onnx',
      label: 'Piper Neural ONNX (Persian / English)',
    },
  },
  'max-quality': {
    id: 'max-quality',
    order: 4,
    approxDownloadMB: 1850,
    recommendedMinRamGB: 16,
    requiresWebGPU: true,
    asr: {
      modelId: 'onnx-community/whisper-large-v3-turbo',
      preferredDevice: 'webgpu',
      dtype: 'q4',
      label: 'Whisper Large v3 Turbo (WebGPU q4)',
    },
    mt: {
      backend: 'nllb',
      modelId: 'Xenova/nllb-200-distilled-600M',
      preferredDevice: 'webgpu',
      dtype: 'fp16',
      label: 'NLLB-200 Distilled 600M (fp16)',
    },
    tts: {
      backend: 'piper-onnx',
      label: 'Piper Neural ONNX (Persian / English)',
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
  const deviceMemoryGB = params.deviceMemoryGB && params.deviceMemoryGB > 0 ? params.deviceMemoryGB : 8;
  const hardwareConcurrency =
    params.hardwareConcurrency && params.hardwareConcurrency > 0 ? params.hardwareConcurrency : 4;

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
