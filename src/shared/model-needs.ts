import { getFirefoxModelId, getTranslationRoute } from './firefox-models';
import { FIREFOX_MODEL_ID, findModelOption } from './tiers';
import type { AvaDubSettings, StorageInventory } from './types';

/** The small translator reaches other languages through English, with one more model. */
function getTranslationModelIds({ mtModelId, sourceLang, targetLang }: AvaDubSettings): string[] {
  if (mtModelId !== FIREFOX_MODEL_ID || sourceLang === 'auto') return [mtModelId];
  return getTranslationRoute(sourceLang, targetLang).map(getFirefoxModelId);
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
      ? [settings.ttsModelId]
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
