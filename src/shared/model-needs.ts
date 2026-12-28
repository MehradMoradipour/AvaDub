import { getFirefoxModelId, getTranslationRoute } from './firefox-models';
import { getVoicePool } from './speaker-voices';
import { FIREFOX_MODEL_ID, findModelOption, SPEAKER_MODEL_OPTION } from './tiers';
import type { AvaDubSettings, StorageInventory } from './types';

/** The small translator reaches other languages through English, with one more model. */
function getTranslationModelIds({ mtModelId, sourceLang, targetLang }: AvaDubSettings): string[] {
  if (mtModelId !== FIREFOX_MODEL_ID || sourceLang === 'auto') return [mtModelId];
  return getTranslationRoute(sourceLang, targetLang).map(getFirefoxModelId);
}

/** A voice for each person needs a second voice and the model that tells people apart. */
function getVoiceModelIds(settings: AvaDubSettings): string[] {
  const { ttsModelId, autoGenderVoice } = settings;
  if (!autoGenderVoice || ttsModelId === 'browser-speech-synthesis') return [ttsModelId];
  const { female, male } = getVoicePool(settings, 'local');
  return [...new Set([ttsModelId, female[0], male[0], SPEAKER_MODEL_OPTION.id])];
}

/**
 * Local models the current settings need but the computer does not have yet.
 * The listening model is optional, because videos with captions don't use it.
 */
export function getMissingModels(
  settings: AvaDubSettings,
  storage: StorageInventory | null | undefined,
  needsListening = true
): { missingCount: number; missingMB: number } {
  const ids = [
    ...(needsListening && settings.asrProvider === 'local' ? [settings.asrModelId] : []),
    ...(settings.mtProvider === 'local' ? getTranslationModelIds(settings) : []),
    ...(settings.outputMode !== 'subtitles' && settings.ttsProvider === 'local'
      ? getVoiceModelIds(settings)
      : []),
  ];
  let missingCount = 0;
  let missingMB = 0;
  for (const id of ids) {
    const option = findModelOption(id);
    if (!option || option.store === 'built-in' || storage?.models[id]?.cached) continue;
    missingCount += 1;
    missingMB += option.approxMB;
  }
  return { missingCount, missingMB };
}
