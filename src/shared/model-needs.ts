import { getFirefoxModelId, getTranslationRoute } from './firefox-models';
import { getVoicePool } from './speaker-voices';
import { FIREFOX_MODEL_ID, findModelOption, getFilesId, SPEAKER_MODEL_OPTION } from './tiers';
import type {
  AvaDubSettings,
  HardwareCapabilities,
  PipelineStage,
  StorageInventory,
} from './types';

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

/** The local models one step runs with. Empty when an online service does the work. */
export function getStageModelIds(settings: AvaDubSettings, stage: PipelineStage): string[] {
  if (settings[`${stage}Provider`] !== 'local') return [];
  if (stage === 'mt') return getTranslationModelIds(settings);
  return stage === 'tts' ? getVoiceModelIds(settings) : [settings.asrModelId];
}

export function isModelInstalled(
  modelId: string,
  storage: StorageInventory | null | undefined
): boolean {
  return (
    findModelOption(modelId)?.store === 'built-in' || Boolean(storage?.models[getFilesId(modelId)]?.cached)
  );
}

/** True when the model cannot run here at all, because it needs a graphics card. */
export function lacksGraphicsCard(
  modelId: string,
  hardware: HardwareCapabilities | null | undefined
): boolean {
  return hardware?.hasWebGPU === false && findModelOption(modelId)?.mtKind === 'webllm';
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
  const stages: PipelineStage[] = ['mt'];
  if (needsListening) stages.push('asr');
  if (settings.outputMode !== 'subtitles') stages.push('tts');
  const needed = stages.flatMap((stage) => getStageModelIds(settings, stage)).map(getFilesId);
  const missing = [...new Set(needed)]
    .filter((id) => findModelOption(id) && !isModelInstalled(id, storage));
  return {
    missingCount: missing.length,
    missingMB: missing.reduce((sum, id) => sum + (findModelOption(id)?.approxMB ?? 0), 0),
  };
}
