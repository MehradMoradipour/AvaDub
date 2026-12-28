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
    id: 'gemini-2.0-flash-lite',
    nameEn: 'Gemini 2.0 Flash-Lite · Fast',
    nameFa: 'Gemini 2.0 Flash-Lite · سریع',
    freeQuotaNoteEn: 'Ultra-fast & high free limit',
    freeQuotaNoteFa: 'بسیار سریع با سهمیه رایگان بالا',
  },
  {
    id: 'gemini-2.0-flash',
    nameEn: 'Gemini 2.0 Flash · Classic',
    nameFa: 'Gemini 2.0 Flash · کلاسیک',
    freeQuotaNoteEn: 'Fast & reliable translation',
    freeQuotaNoteFa: 'ترجمه سریع و پایدار',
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
    nameEn: 'Moonshine Tiny · Ultra-Fast EN ★',
    nameFa: 'Moonshine Tiny · بسیار سریع EN ★',
    approxMB: 65,
    store: 'cache-api',
    sourceLabel: 'Useful Sensors / HF (Non-Whisper ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q8',
    lang: 'en',
  },
  {
    id: 'onnx-community/moonshine-base-ONNX',
    nameEn: 'Moonshine Base · Fast EN ★',
    nameFa: 'Moonshine Base · سریع و دقیق EN ★',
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
    id: 'Xenova/whisper-medium',
    nameEn: 'Whisper Medium · Multilingual',
    nameFa: 'Whisper Medium · چندزبانه قوی',
    approxMB: 760,
    store: 'cache-api',
    sourceLabel: 'Hugging Face (ONNX)',
    preferredDevice: 'webgpu',
    dtype: 'q4',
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
  },
];

export const MT_MODEL_OPTIONS: SelectableModelOption[] = [
  {
    id: 'gemma-2-2b-it-q4f16_1-MLC-1k',
    nameEn: 'Gemma 2 2B · Fast GPU ★',
    nameFa: 'Gemma 2 2B · فارسی روان ★',
    approxMB: 1350,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen3.5-0.8B-q4f16_1-MLC',
    nameEn: 'Qwen 3.5 0.8B · Ultra-Light',
    nameFa: 'Qwen 3.5 0.8B · خیلی سبک',
    approxMB: 650,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen3.5-2B-q4f16_1-MLC',
    nameEn: 'Qwen 3.5 2B · New GPU ★',
    nameFa: 'Qwen 3.5 2B · جدید GPU ★',
    approxMB: 1300,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen3.5-4B-q4f16_1-MLC',
    nameEn: 'Qwen 3.5 4B · New Strong',
    nameFa: 'Qwen 3.5 4B · جدید و قوی',
    approxMB: 2400,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen3-0.6B-q4f16_1-MLC',
    nameEn: 'Qwen 3 0.6B · Tiny GPU',
    nameFa: 'Qwen 3 0.6B · بسیار سبک',
    approxMB: 450,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen3-1.7B-q4f16_1-MLC',
    nameEn: 'Qwen 3 1.7B · Fast GPU',
    nameFa: 'Qwen 3 1.7B · سریع GPU',
    approxMB: 1100,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen3-4B-q4f16_1-MLC',
    nameEn: 'Qwen 3 4B · High Quality',
    nameFa: 'Qwen 3 4B · دقت بالا',
    approxMB: 2300,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen3-8B-q4f16_1-MLC',
    nameEn: 'Qwen 3 8B · 16GB+ GPU',
    nameFa: 'Qwen 3 8B · رم ۱۶+ GPU',
    approxMB: 4600,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    nameEn: 'Qwen 2.5 0.5B · Tiny',
    nameFa: 'Qwen 2.5 0.5B · خیلی سبک',
    approxMB: 400,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    nameEn: 'Qwen 2.5 1.5B · Light',
    nameFa: 'Qwen 2.5 1.5B · سبک',
    approxMB: 1000,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
    nameEn: 'Qwen 2.5 3B · Balanced',
    nameFa: 'Qwen 2.5 3B · متعادل',
    approxMB: 1800,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Qwen2.5-7B-Instruct-q4f16_1-MLC',
    nameEn: 'Qwen 2.5 7B · 16GB+ GPU',
    nameFa: 'Qwen 2.5 7B · رم ۱۶+ GPU',
    approxMB: 4200,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'gemma3-1b-it-q4f16_1-MLC',
    nameEn: 'Gemma 3 1B · Light GPU',
    nameFa: 'Gemma 3 1B · سبک GPU',
    approxMB: 700,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'gemma-4-E2B-it-q4f16_1-MLC',
    nameEn: 'Gemma 4 E2B · New GPU',
    nameFa: 'Gemma 4 E2B · جدید GPU',
    approxMB: 2100,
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
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    nameEn: 'Llama 3.2 1B · Fast GPU',
    nameFa: 'Llama 3.2 1B · سریع GPU',
    approxMB: 700,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC',
    nameEn: 'Llama 3.2 3B · Balanced',
    nameFa: 'Llama 3.2 3B · متعادل',
    approxMB: 1800,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
  {
    id: 'SmolLM3-3B-q4f16_1-MLC',
    nameEn: 'SmolLM3 3B · New GPU',
    nameFa: 'SmolLM3 3B · جدید GPU',
    approxMB: 1700,
    store: 'cache-api',
    sourceLabel: 'WebLLM / Hugging Face (Sharded WebGPU)',
    preferredDevice: 'webgpu',
    dtype: 'q4f16',
    mtKind: 'webllm',
    lang: 'multi',
  },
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
    id: 'fa_IR-magnoliasis-medium',
    nameEn: 'Magnoliasis · Iranian Female ★',
    nameFa: 'مگنولیا · زن ایرانی جدید ★',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (rhasspy/piper-voices)',
    lang: 'fa',
  },
  {
    id: 'fa_IR-mantatts-par',
    nameEn: 'ManaTTS Par · Iranian New',
    nameFa: 'مانا پار · ایرانی جدید',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (kiarashQ/fa-ir-tts-piper)',
    lang: 'fa',
  },
  {
    id: 'fa-haaniye_low',
    nameEn: 'Haaniye · Fast Iranian Female',
    nameFa: 'هانیه · زن ایرانی سریع',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (vits-piper-fa-haaniye)',
    lang: 'fa',
  },
  {
    id: 'fa_en-rezahedayatfar-ibrahimwalk-medium',
    nameEn: 'Reza+Ibrahim · FA+EN Bilingual',
    nameFa: 'رضا+ابراهیم · دوزبانه فارسی+انگلیسی',
    approxMB: 63,
    store: 'opfs',
    sourceLabel: 'Hugging Face (mah92/FA_EN-Piper)',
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
    approxDownloadMB: 1018,
    recommendedMinRamGB: 4,
    requiresWebGPU: false,
    asr: {
      modelId: 'onnx-community/whisper-tiny',
      preferredDevice: 'wasm',
      dtype: 'q8',
      label: 'Whisper Tiny (CPU)',
    },
    mt: {
      backend: 'nllb',
      modelId: 'Xenova/nllb-200-distilled-600M',
      preferredDevice: 'wasm',
      dtype: 'q8',
      label: 'NLLB-200 600M (CPU)',
    },
    tts: {
      backend: 'piper-onnx',
      defaultPersianVoice: 'fa_IR-mana-medium',
      defaultEnglishVoice: 'en_US-hfc_female-medium',
      label: 'Mana Iranian Neural Voice (63 MB)',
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
      label: 'Whisper Base (CPU/GPU)',
    },
    mt: {
      backend: 'nllb',
      modelId: 'Xenova/nllb-200-distilled-600M',
      preferredDevice: 'wasm',
      dtype: 'q8',
      label: 'NLLB-200 600M (CPU/GPU)',
    },
    tts: {
      backend: 'piper-onnx',
      defaultPersianVoice: 'fa_IR-mana-medium',
      defaultEnglishVoice: 'en_US-hfc_female-medium',
      label: 'Mana Iranian Neural Voice',
    },
  },
  'high-quality': {
    id: 'high-quality',
    order: 3,
    approxDownloadMB: 1773,
    recommendedMinRamGB: 8,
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
      label: 'Gemma 2 2B WebLLM (Fluent Iranian GPU)',
    },
    tts: {
      backend: 'piper-onnx',
      defaultPersianVoice: 'fa_IR-mana-medium',
      defaultEnglishVoice: 'en_US-hfc_female-medium',
      label: 'Mana Iranian Neural Voice',
    },
  },
  'max-quality': {
    id: 'max-quality',
    order: 4,
    approxDownloadMB: 2363,
    recommendedMinRamGB: 16,
    requiresWebGPU: true,
    asr: {
      modelId: 'onnx-community/whisper-large-v3-turbo',
      preferredDevice: 'webgpu',
      dtype: 'q4',
      label: 'Whisper Large v3 Turbo (Best Multilingual GPU)',
    },
    mt: {
      backend: 'webgpu-llm',
      modelId: 'gemma-2-2b-it-q4f16_1-MLC-1k',
      preferredDevice: 'webgpu',
      dtype: 'q4f16',
      label: 'Gemma 2 2B WebLLM (Fast & Stable GPU)',
    },
    tts: {
      backend: 'piper-onnx',
      defaultPersianVoice: 'fa_IR-mana-medium',
      defaultEnglishVoice: 'en_US-hfc_female-medium',
      label: 'Mana Iranian Neural Voice',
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
