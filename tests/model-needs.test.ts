import { describe, expect, it } from 'vitest';
import {
  ACCURATE_LISTENING_MODEL_ID,
  FIREFOX_MODEL_ID,
  GEMMA_MODEL_ID,
  LISTENING_MODEL_ID,
} from '../src/shared/models/model-ids';
import {
  getMissingModels,
  getStageModelIds,
  lacksGraphicsCard,
} from '../src/shared/models/model-needs';
import { type AvaDubSettings, DEFAULT_SETTINGS } from '../src/shared/settings';

const MEDIUM = 'Xenova/whisper-medium';
const NO_GRAPHICS_CARD = {
  hasWebGPU: false,
  hasShaderF16: false,
  deviceMemoryGB: 8,
  hardwareConcurrency: 4,
};
const GRAPHICS_CARD = { ...NO_GRAPHICS_CARD, hasWebGPU: true, hasShaderF16: true };

describe('Models that a setup needs', () => {
  const use = (settings: Partial<AvaDubSettings>) => ({ ...DEFAULT_SETTINGS, ...settings });

  it('counts only what the chosen output and services really use', () => {
    const count = (settings: Partial<AvaDubSettings>, needsListening = true) =>
      getMissingModels(use(settings), { models: {} } as never, needsListening).missingCount;
    // The translator is part of the extension
    expect(count({})).toBe(2);
    expect(count({}, false)).toBe(1);
    expect(count({ outputMode: 'subtitles' })).toBe(1);
    expect(count({ asrProvider: 'gemini', ttsProvider: 'azure' })).toBe(0);
    // Three voices share one file, so only the speaker model is added
    expect(count({ autoGenderVoice: true })).toBe(3);
  });

  it('needs one more small translator for a video that is not in English', () => {
    expect(getStageModelIds(use({ sourceLang: 'de' }), 'mt')).toHaveLength(2);
    expect(getStageModelIds(use({ sourceLang: 'en' }), 'mt')).toEqual([FIREFOX_MODEL_ID]);
  });

  it('takes a smaller model when the chosen one needs a graphics card', () => {
    const settings = use({ asrModelId: MEDIUM, mtModelId: GEMMA_MODEL_ID });
    const getModels = (hardware: typeof GRAPHICS_CARD | null) => [
      ...getStageModelIds(settings, 'asr', hardware),
      ...getStageModelIds(settings, 'mt', hardware),
    ];
    expect(getModels(GRAPHICS_CARD)).toEqual([MEDIUM, GEMMA_MODEL_ID]);
    expect(getModels(NO_GRAPHICS_CARD)).toEqual([ACCURATE_LISTENING_MODEL_ID, FIREFOX_MODEL_ID]);
    // Not known yet
    expect(getModels(null)).toEqual([MEDIUM, GEMMA_MODEL_ID]);
    expect(lacksGraphicsCard(MEDIUM, NO_GRAPHICS_CARD)).toBe(true);
    expect(lacksGraphicsCard(LISTENING_MODEL_ID, NO_GRAPHICS_CARD)).toBe(false);
  });
});
