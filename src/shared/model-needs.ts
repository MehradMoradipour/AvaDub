import { findModelOption } from './tiers';
import type { AvaDubSettings, StorageInventory } from './types';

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
    ...(settings.mtProvider === 'local' ? [settings.mtModelId] : []),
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
