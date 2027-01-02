import type {
  AsrProvider,
  AvaDubSettings,
  MtProvider,
  OutputMode,
  TtsProvider,
  UiLanguage,
} from '../settings';
import type { DeviceMemory, HardwareCapabilities } from '../types';
import { getVoiceForLanguage } from './find-model';
import {
  ACCURATE_LISTENING_MODEL_ID,
  BEST_LISTENING_MODEL_ID,
  FIREFOX_MODEL_ID,
  GEMMA_2_MODEL_ID,
  GEMMA_MODEL_ID,
  GEMMA_OLDER_GPU_MODEL_ID,
  LISTENING_MODEL_ID,
  NLLB_MODEL_ID,
  TINY_LISTENING_MODEL_ID,
} from './model-ids';

/** One choice in the setup list. The settings page draws the list from this data. */
export interface ModelPreset {
  id: string;
  name: Record<UiLanguage, string>;
  detail: Record<UiLanguage, string>;
  /** Which list shows it. The online ones send text or sound to a service with an API key. */
  group: 'simple' | 'level' | 'online';
  isActive(settings: AvaDubSettings, hardware: HardwareCapabilities | null): boolean;
  apply(
    settings: AvaDubSettings,
    hardware: HardwareCapabilities | null
  ): Partial<AvaDubSettings>;
}

function usesProviders(
  settings: AvaDubSettings,
  asr: AsrProvider,
  mt: MtProvider,
  tts: TtsProvider
): boolean {
  return (
    settings.asrProvider === asr && settings.mtProvider === mt && settings.ttsProvider === tts
  );
}

/** Which of the graphics card models fits. Null without a usable graphics card. */
export function getGraphicsCardModel(hardware: HardwareCapabilities | null): string | null {
  if (!hardware?.hasWebGPU) return null;
  return hardware.hasShaderF16 ? GEMMA_MODEL_ID : GEMMA_OLDER_GPU_MODEL_ID;
}

function setOutput(outputMode: OutputMode): Partial<AvaDubSettings> {
  return {
    outputMode,
    enableDubbing: outputMode !== 'subtitles',
    enableSubtitles: outputMode !== 'dub-only',
  };
}

/** Every step runs here again. The models and the voice chosen before stay. */
export const ALL_LOCAL = {
  engineMode: 'local',
  asrProvider: 'local',
  mtProvider: 'local',
  ttsProvider: 'local',
} satisfies Partial<AvaDubSettings>;

export function isAllLocal(settings: AvaDubSettings): boolean {
  return usesProviders(settings, 'local', 'local', 'local');
}

function useLocalModels(
  settings: AvaDubSettings,
  mtModelId: string,
  asrModelId = LISTENING_MODEL_ID
): Partial<AvaDubSettings> {
  return {
    ...ALL_LOCAL,
    autoMode: false,
    asrModelId,
    mtModelId,
    ttsModelId: getVoiceForLanguage(settings.ttsModelId, settings.targetLang),
    ...setOutput(settings.outputMode === 'subtitles' ? 'dub-and-subtitles' : settings.outputMode),
  };
}

function usesLocalModels(
  settings: AvaDubSettings,
  mtModelIds: string[],
  asrModelId = LISTENING_MODEL_ID
): boolean {
  return (
    !settings.autoMode &&
    isAllLocal(settings) &&
    settings.asrModelId === asrModelId &&
    mtModelIds.includes(settings.mtModelId)
  );
}

function useOnlineServices(settings: AvaDubSettings): Partial<AvaDubSettings> {
  return {
    ...useLocalModels(settings, FIREFOX_MODEL_ID),
    engineMode: 'byok',
    translationSourceMode: 'srt-lookahead',
  };
}

/** One of the four steps from small to large models. */
function createLevel(
  id: string,
  name: ModelPreset['name'],
  detail: ModelPreset['detail'],
  asrModelId: string,
  mtModelIds: string[],
  pickModel: (hardware: HardwareCapabilities | null) => string = () => mtModelIds[0]
): ModelPreset {
  return {
    id,
    name,
    detail,
    group: 'level',
    isActive: (settings) =>
      usesLocalModels(settings, mtModelIds, asrModelId) && settings.outputMode !== 'subtitles',
    apply: (settings, hardware) => useLocalModels(settings, pickModel(hardware), asrModelId),
  };
}

const LEVELS = [
  createLevel(
    'ultra-light',
    { en: 'Ultra Light', fa: 'فوق سبک' },
    {
      en: 'The smallest models. For old laptops with little memory.',
      fa: 'کوچک‌ترین مدل‌ها. برای لپ‌تاپ‌های قدیمی با حافظه کم.',
    },
    TINY_LISTENING_MODEL_ID,
    [FIREFOX_MODEL_ID]
  ),
  createLevel(
    'balanced',
    { en: 'Balanced', fa: 'متعادل' },
    {
      en: 'NLLB-200 translates on the processor. Often better than the small translator, but takes seconds per line.',
      fa: 'NLLB-200 روی پردازنده ترجمه می‌کند. اغلب از مترجم کوچک بهتر است، ولی هر جمله چند ثانیه طول می‌کشد.',
    },
    LISTENING_MODEL_ID,
    [NLLB_MODEL_ID]
  ),
  createLevel(
    'high-quality',
    { en: 'High Quality', fa: 'کیفیت بالا' },
    {
      en: 'Hears more exactly and translates with Gemma 2. Needs a graphics card and 8 GB of memory.',
      fa: 'دقیق‌تر می‌شنود و با Gemma 2 ترجمه می‌کند. کارت گرافیک و ۸ گیگابایت حافظه لازم دارد.',
    },
    ACCURATE_LISTENING_MODEL_ID,
    [GEMMA_2_MODEL_ID]
  ),
  createLevel(
    'max-quality',
    { en: 'Maximum Quality', fa: 'بالاترین کیفیت' },
    {
      en: 'The best listening model and Gemma 4. Needs a fast graphics card and 16 GB of memory.',
      fa: 'بهترین مدل شنیدن و Gemma 4. کارت گرافیک سریع و ۱۶ گیگابایت حافظه لازم دارد.',
    },
    BEST_LISTENING_MODEL_ID,
    [GEMMA_MODEL_ID, GEMMA_OLDER_GPU_MODEL_ID],
    (hardware) => getGraphicsCardModel(hardware) ?? GEMMA_MODEL_ID
  ),
];

/** The highest level this computer can carry, judged by its parts and not by a test. */
export function recommendLevel(
  hardware: HardwareCapabilities | null,
  memory: DeviceMemory | null
): string {
  const cores = hardware?.hardwareConcurrency ?? 0;
  // A computer sold with 8 or 16 GB reports a little less
  const memoryGB = (memory ? memory.totalMB / 1000 : (hardware?.deviceMemoryGB ?? 0)) + 1;
  if (hardware?.hasWebGPU && memoryGB >= 16 && cores >= 10) return 'max-quality';
  if (hardware?.hasWebGPU && hardware.hasShaderF16 && memoryGB >= 8 && cores >= 8) {
    return 'high-quality';
  }
  return memoryGB >= 8 && cores >= 6 ? 'balanced' : 'ultra-light';
}

export const PRESETS: ModelPreset[] = [
  {
    id: 'auto',
    group: 'simple',
    name: { en: 'Auto', fa: 'خودکار' },
    detail: {
      en: 'Tests this computer and takes the best models that keep up with the video.',
      fa: 'این رایانه را امتحان می‌کند و بهترین مدل‌هایی را برمی‌دارد که به ویدیو می‌رسند.',
    },
    isActive: (settings) => settings.autoMode && isAllLocal(settings),
    // The models that work everywhere, until the test has found better ones
    apply: (settings) => ({ ...useLocalModels(settings, FIREFOX_MODEL_ID), autoMode: true }),
  },
  {
    id: 'light',
    group: 'simple',
    name: { en: 'Light', fa: 'سبک' },
    detail: {
      en: 'Small models for any laptop. No graphics card needed.',
      fa: 'مدل‌های کوچک برای هر لپ‌تاپ. کارت گرافیک لازم ندارد.',
    },
    isActive: (settings) =>
      usesLocalModels(settings, [FIREFOX_MODEL_ID]) && settings.outputMode !== 'subtitles',
    apply: (settings) => useLocalModels(settings, FIREFOX_MODEL_ID),
  },
  {
    id: 'better-translation',
    group: 'simple',
    name: { en: 'Better Translation', fa: 'ترجمه بهتر' },
    detail: {
      en: 'Gemma 4 writes more natural spoken Persian. Needs a good graphics card and a 2.8 GB download.',
      fa: 'Gemma 4 فارسی گفتاری طبیعی‌تری می‌نویسد. کارت گرافیک خوب و ۲٫۸ گیگابایت دانلود لازم دارد.',
    },
    isActive: (settings) =>
      usesLocalModels(settings, [GEMMA_MODEL_ID, GEMMA_OLDER_GPU_MODEL_ID]) &&
      settings.outputMode !== 'subtitles',
    apply: (settings, hardware) =>
      useLocalModels(settings, getGraphicsCardModel(hardware) ?? GEMMA_MODEL_ID),
  },
  {
    id: 'subtitles-only',
    group: 'simple',
    name: { en: 'Subtitles Only', fa: 'فقط زیرنویس' },
    detail: {
      en: 'Translates without a voice. For very old laptops.',
      fa: 'بدون صدا ترجمه می‌کند. برای لپ‌تاپ‌های خیلی قدیمی.',
    },
    isActive: (settings) =>
      usesLocalModels(settings, [FIREFOX_MODEL_ID]) && settings.outputMode === 'subtitles',
    apply: (settings) => ({
      ...useLocalModels(settings, FIREFOX_MODEL_ID),
      ...setOutput('subtitles'),
    }),
  },
  ...LEVELS,
  {
    id: 'gemini-translation',
    name: { en: 'Gemini Translation', fa: 'ترجمه با Gemini' },
    detail: {
      en: 'Gemini translates. Speech and voice stay on this computer.',
      fa: 'Gemini ترجمه می‌کند. تشخیص گفتار و صدا روی همین رایانه می‌ماند.',
    },
    group: 'online',
    isActive: (settings) => usesProviders(settings, 'local', 'gemini', 'local'),
    apply: (settings) => ({ ...useOnlineServices(settings), mtProvider: 'gemini' }),
  },
  {
    id: 'gemini-full',
    name: { en: 'Gemini for Everything', fa: 'همه چیز با Gemini' },
    detail: {
      en: 'Speech, translation and voice run at Google. No download.',
      fa: 'گفتار، ترجمه و صدا در سرویس گوگل انجام می‌شود. بدون دانلود.',
    },
    group: 'online',
    isActive: (settings) => usesProviders(settings, 'gemini', 'gemini', 'gemini'),
    apply: (settings) => ({
      ...useOnlineServices(settings),
      asrProvider: 'gemini',
      mtProvider: 'gemini',
      ttsProvider: 'gemini',
    }),
  },
  {
    id: 'elevenlabs',
    name: { en: 'ElevenLabs Voice', fa: 'صدای ElevenLabs' },
    detail: {
      en: 'ElevenLabs speaks. Speech recognition stays on this computer.',
      fa: 'ElevenLabs حرف می‌زند. تشخیص گفتار روی همین رایانه می‌ماند.',
    },
    group: 'online',
    isActive: (settings) => settings.ttsProvider === 'elevenlabs',
    apply: (settings) => ({
      ...useOnlineServices(settings),
      // Translates online only with a key that is already there
      mtProvider: settings.geminiApiKey.trim()
        ? 'gemini'
        : settings.openaiApiKey.trim()
          ? 'openai'
          : 'local',
      ttsProvider: 'elevenlabs',
    }),
  },
];

export function findPreset(id: string): ModelPreset {
  const preset = PRESETS.find((candidate) => candidate.id === id);
  if (!preset) throw new Error(`Unknown preset: ${id}`);
  return preset;
}
