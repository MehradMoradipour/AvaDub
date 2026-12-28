import { getPresetModelsForTier, getTierSpec } from './tiers';
import type {
  AvaDubSettings,
  HardwareCapabilities,
  HardwareTierId,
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

function usesProviders(settings: AvaDubSettings, asr: string, mt: string, tts: string): boolean {
  return (
    settings.asrProvider === asr && settings.mtProvider === mt && settings.ttsProvider === tts
  );
}

function localPreset(
  tier: HardwareTierId,
  name: ModelPreset['name'],
  detail: ModelPreset['detail']
): ModelPreset {
  const spec = getTierSpec(tier);
  return {
    id: tier,
    name,
    detail,
    isRecommended: (hardware) => hardware?.recommendedTier === tier,
    isActive: (settings) =>
      usesProviders(settings, 'local', 'local', 'local') &&
      settings.tier === tier &&
      settings.asrModelId === spec.asr.modelId &&
      settings.mtModelId === spec.mt.modelId,
    apply: (settings) => ({
      engineMode: 'local',
      tier,
      asrProvider: 'local',
      mtProvider: 'local',
      ttsProvider: 'local',
      ...getPresetModelsForTier(tier, settings.targetLang),
    }),
  };
}

export const PRESETS: ModelPreset[] = [
  localPreset(
    'ultra-light',
    { en: 'Light', fa: 'سبک' },
    {
      en: 'The smallest models, for older laptops.',
      fa: 'کوچک‌ترین مدل‌ها، برای لپ‌تاپ‌های قدیمی‌تر.',
    }
  ),
  localPreset(
    'balanced',
    { en: 'Balanced', fa: 'متعادل' },
    {
      en: 'Understands speech better and needs no graphics card.',
      fa: 'گفتار را بهتر می‌فهمد و کارت گرافیک لازم ندارد.',
    }
  ),
  localPreset(
    'high-quality',
    { en: 'Fluent', fa: 'روان' },
    {
      en: 'More natural translation. Needs a graphics card.',
      fa: 'ترجمه طبیعی‌تر. کارت گرافیک لازم دارد.',
    }
  ),
  localPreset(
    'max-quality',
    { en: 'Studio', fa: 'حرفه‌ای' },
    {
      en: 'The most accurate speech recognition. Needs a strong graphics card.',
      fa: 'دقیق‌ترین تشخیص گفتار. کارت گرافیک قوی لازم دارد.',
    }
  ),
  {
    id: 'gemini-translation',
    name: { en: 'Gemini Translation', fa: 'ترجمه با Gemini' },
    detail: {
      en: 'Gemini translates. Speech and voice stay on this computer.',
      fa: 'Gemini ترجمه می‌کند. تشخیص گفتار و صدا روی همین رایانه می‌ماند.',
    },
    needsKey: true,
    isActive: (settings) => usesProviders(settings, 'local', 'gemini', 'local'),
    apply: (settings) => {
      const local = getPresetModelsForTier('balanced', settings.targetLang);
      return {
        engineMode: 'byok',
        translationSourceMode: 'srt-lookahead',
        asrProvider: 'local',
        asrModelId: local.asrModelId,
        mtProvider: 'gemini',
        geminiModelId: 'gemini-2.5-flash-lite',
        ttsProvider: 'local',
        ttsModelId: local.ttsModelId,
      };
    },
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
    apply: () => ({
      engineMode: 'byok',
      translationSourceMode: 'srt-lookahead',
      asrProvider: 'gemini',
      mtProvider: 'gemini',
      geminiModelId: 'gemini-2.5-flash-lite',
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
    apply: (settings, hardware) => {
      const tier: HardwareTierId = hardware?.hasWebGPU ? 'high-quality' : 'balanced';
      const local = getPresetModelsForTier(tier, settings.targetLang);
      return {
        engineMode: 'byok',
        translationSourceMode: 'srt-lookahead',
        asrProvider: 'local',
        asrModelId: local.asrModelId,
        // Translates online only with a key that is already there
        mtProvider: settings.geminiApiKey.trim()
          ? 'gemini'
          : settings.openaiApiKey.trim()
            ? 'openai'
            : 'local',
        mtModelId: local.mtModelId,
        geminiModelId: 'gemini-2.5-flash-lite',
        ttsProvider: 'elevenlabs',
      };
    },
  },
];
