import {
  FIREFOX_MODEL_ID,
  getVoiceForLanguage,
  GEMMA_MODEL_ID,
  GEMMA_OLDER_GPU_MODEL_ID,
  LISTENING_MODEL_ID,
} from './tiers';
import type {
  AsrProvider,
  AvaDubSettings,
  HardwareCapabilities,
  MtProvider,
  OutputMode,
  TtsProvider,
  UiLanguage,
} from './types';

/** One choice in the setup list. The settings page draws the list from this data. */
export interface ModelPreset {
  id: string;
  name: Record<UiLanguage, string>;
  detail: Record<UiLanguage, string>;
  /** True when it sends text or sound to a service that needs an API key. */
  needsKey?: boolean;
  isRecommended?(hardware: HardwareCapabilities | null): boolean;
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

function useLocalModels(settings: AvaDubSettings, mtModelId: string): Partial<AvaDubSettings> {
  return {
    engineMode: 'local',
    autoMode: false,
    asrProvider: 'local',
    mtProvider: 'local',
    ttsProvider: 'local',
    asrModelId: LISTENING_MODEL_ID,
    mtModelId,
    ttsModelId: getVoiceForLanguage(settings.ttsModelId, settings.targetLang),
    ...setOutput(settings.outputMode === 'subtitles' ? 'dub-and-subtitles' : settings.outputMode),
  };
}

function usesLocalModels(settings: AvaDubSettings, mtModelIds: string[]): boolean {
  return (
    !settings.autoMode &&
    usesProviders(settings, 'local', 'local', 'local') &&
    settings.asrModelId === LISTENING_MODEL_ID &&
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

export const PRESETS: ModelPreset[] = [
  {
    id: 'auto',
    name: { en: 'Auto', fa: 'خودکار' },
    detail: {
      en: 'Tests this computer and takes the best models that keep up with the video.',
      fa: 'این رایانه را امتحان می‌کند و بهترین مدل‌هایی را برمی‌دارد که به ویدیو می‌رسند.',
    },
    isRecommended: () => true,
    isActive: (settings) =>
      settings.autoMode && usesProviders(settings, 'local', 'local', 'local'),
    // The models that work everywhere, until the test has found better ones
    apply: (settings) => ({ ...useLocalModels(settings, FIREFOX_MODEL_ID), autoMode: true }),
  },
  {
    id: 'light',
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
  {
    id: 'gemini-translation',
    name: { en: 'Gemini Translation', fa: 'ترجمه با Gemini' },
    detail: {
      en: 'Gemini translates. Speech and voice stay on this computer.',
      fa: 'Gemini ترجمه می‌کند. تشخیص گفتار و صدا روی همین رایانه می‌ماند.',
    },
    needsKey: true,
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
    needsKey: true,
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
    needsKey: true,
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
