import { isPersianLanguage, type TargetLanguageCode } from '../languages';
import type { PipelineStage } from '../types';
import { ASR_MODEL_OPTIONS } from './listening-models';
import {
  ACCURATE_LISTENING_MODEL_ID,
  AVA_MODEL_ID,
  DEFAULT_ENGLISH_VOICE,
  DEFAULT_PERSIAN_VOICE,
  FIREFOX_MODEL_ID,
} from './model-ids';
import type { ComputeDevice, CustomModel, SelectableModelOption } from './model-option';
import { MT_HELPER_OPTIONS, MT_MODEL_OPTIONS } from './translation-models';
import { AVA_MODEL_OPTION, SPEAKER_MODEL_OPTION, TTS_MODEL_OPTIONS } from './voice-models';

const STAGE_OPTIONS: Record<PipelineStage, SelectableModelOption[]> = {
  asr: ASR_MODEL_OPTIONS,
  mt: MT_MODEL_OPTIONS,
  tts: TTS_MODEL_OPTIONS,
};

let customModels: CustomModel[] = [];

/** Custom model IDs can contain a private account or repository name. */
export function publicModelId(id: string): string {
  if (['off', 'local', 'azure', 'gemini', 'openai', 'elevenlabs'].includes(id)) return id;
  return Object.values(STAGE_OPTIONS).some(options => options.some(option => option.id === id))
    ? id
    : 'custom';
}

/** Every page and worker calls this with the settings, so the lookups below know the models. */
export function setCustomModels(models: CustomModel[]): void {
  customModels = models;
}

/** The list for one step, with the models the user added. */
export function getModelOptions(stage: PipelineStage): SelectableModelOption[] {
  return [...STAGE_OPTIONS[stage], ...customModels.filter((model) => model.stage === stage)];
}

function getAllModels(): SelectableModelOption[] {
  return [
    ...ASR_MODEL_OPTIONS,
    ...MT_MODEL_OPTIONS,
    ...MT_HELPER_OPTIONS,
    ...TTS_MODEL_OPTIONS,
    AVA_MODEL_OPTION,
    SPEAKER_MODEL_OPTION,
    ...customModels,
  ];
}

export function getDownloadableModels(): SelectableModelOption[] {
  return getAllModels().filter(({ store, filesId }) => store !== 'built-in' && !filesId);
}

export function findModelOption(modelId: string): SelectableModelOption | undefined {
  return getAllModels().find(({ id }) => id === modelId);
}

/** The download a model belongs to, which is the model itself for most. */
export function getFilesId(modelId: string): string {
  return findModelOption(modelId)?.filesId ?? modelId;
}

export const isAvaVoice = (voiceId: string): boolean => getFilesId(voiceId) === AVA_MODEL_ID;

export function findCustomModel(modelId: string): CustomModel | undefined {
  return customModels.find(({ id }) => id === modelId);
}

/** Keeps the chosen voice when it speaks the language, else takes the standard one. */
export function getVoiceForLanguage(voiceId: string, targetLang: TargetLanguageCode): string {
  const wanted = isPersianLanguage(targetLang) ? 'fa' : 'en';
  const lang = findModelOption(voiceId)?.lang;
  if (lang === wanted || lang === 'multi') return voiceId;
  return wanted === 'fa' ? DEFAULT_PERSIAN_VOICE : DEFAULT_ENGLISH_VOICE;
}

/** The model that really runs. Without a graphics card, a smaller one stands in for some models. */
export function getRunningModelId(modelId: string, hasWebGPU: boolean): string {
  const option = findModelOption(modelId);
  if (hasWebGPU) return modelId;
  if (option?.mtKind === 'webllm') return FIREFOX_MODEL_ID;
  return option?.graphicsCardOnly ? ACCURATE_LISTENING_MODEL_ID : modelId;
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
