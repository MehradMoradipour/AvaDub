import { isPersianLanguage } from '../../shared/languages';
import {
  AZURE_TTS_VOICES,
  ELEVENLABS_VOICES,
  GEMINI_TTS_VOICES,
  OPENAI_TTS_VOICES,
} from '../../shared/models/cloud-catalog';
import {
  findModelOption,
  getFilesId,
  getModelOptions,
  getRunningModelId,
} from '../../shared/models/find-model';
import {
  getDownloadMB,
  getStageModelIds,
  isModelInstalled,
  lacksGraphicsCard,
} from '../../shared/models/model-needs';
import type { SelectableModelOption } from '../../shared/models/model-option';
import {
  GEMINI_TEXT_MODEL_OPTIONS,
  GEMINI_TTS_MODEL_OPTIONS,
} from '../../shared/models/online-models';
import type { AvaDubSettings, StageProvider } from '../../shared/settings';
import type { ModelProgress, PipelineStage } from '../../shared/types';
import { confirmDelete, getLabel, run, showNote, text } from '../common/page';
import { redraw, store } from '../common/store';
import {
  byId,
  fillSelect,
  formatPercent,
  formatSize,
  hasKey,
  type SelectOption,
} from '../common/ui';

export const STAGES: PipelineStage[] = ['asr', 'mt', 'tts'];
const STAGE_PROVIDERS: Record<PipelineStage, StageProvider[]> = {
  asr: ['local', 'gemini', 'openai'],
  mt: ['local', 'gemini', 'openai'],
  tts: ['local', 'azure', 'gemini', 'openai', 'elevenlabs'],
};
const EXPERIMENTAL_KEY = 'avadub-show-experimental';

/** The model lists stay short until someone asks for the experimental ones. */
let showsExperimental = localStorage.getItem(EXPERIMENTAL_KEY) !== null;

export function getProvider(stage: PipelineStage): StageProvider {
  return store.settings[`${stage}Provider`];
}

/** The setting that holds the model or voice of a step, and what it can be set to. */
export function getModelChoice(stage: PipelineStage): {
  field: keyof AvaDubSettings | null;
  options: SelectOption[];
} {
  const provider = getProvider(stage);
  if (provider === 'local') {
    return { field: `${stage}ModelId`, options: getLocalModels(stage).map(toModelChoice) };
  }
  if (stage === 'tts') {
    const [field, voices] = {
      azure: ['azureVoiceName', AZURE_TTS_VOICES],
      gemini: ['geminiVoiceName', GEMINI_TTS_VOICES],
      openai: ['openaiVoiceName', OPENAI_TTS_VOICES],
      elevenlabs: ['elevenlabsVoiceId', ELEVENLABS_VOICES],
    }[provider] as [keyof AvaDubSettings, typeof AZURE_TTS_VOICES];
    return { field, options: voices.map((voice) => ({ value: voice.id, label: getLabel(voice) })) };
  }
  if (provider === 'gemini') {
    return {
      field: 'geminiModelId',
      options: GEMINI_TEXT_MODEL_OPTIONS.map((model) => ({
        value: model.id,
        label: getLabel(model),
      })),
    };
  }
  return {
    field: null,
    options: [{ value: '', label: stage === 'asr' ? 'Whisper' : 'GPT-4o mini' }],
  };
}

function toModelChoice(model: SelectableModelOption): SelectOption {
  const megabytes = getDownloadMB(model.id, store.state?.hardware);
  const size =
    model.store === 'built-in'
      ? ''
      : ` · ${formatSize(megabytes * 1e6, store.settings.uiLanguage)}`;
  return {
    value: model.id,
    label: `${getLabel(model)}${size}`,
    group: model.experimental ? text().experimental : undefined,
  };
}

/** Local models that can handle the chosen languages, plus the one in use. */
export function getLocalModels(stage: PipelineStage): SelectableModelOption[] {
  const { settings } = store;
  const voiceLang = isPersianLanguage(settings.targetLang) ? 'fa' : 'en';
  return getModelOptions(stage).filter(({ id, lang, experimental }) => {
    if (id === settings[`${stage}ModelId`]) return true;
    if (experimental && !showsExperimental) return false;
    return (
      stage === 'mt' ||
      lang === 'multi' ||
      lang === (stage === 'asr' ? settings.sourceLang : voiceLang)
    );
  });
}

function describeDownload({ progress, loadedBytes, totalBytes }: ModelProgress): string {
  const { uiLanguage } = store.settings;
  const percent = formatPercent(Math.round(progress) / 100, uiLanguage);
  if (!loadedBytes || !totalBytes) return percent;
  return text()
    .downloadBytes.replace('{percent}', percent)
    .replace('{loaded}', formatSize(loadedBytes, uiLanguage))
    .replace('{total}', formatSize(totalBytes, uiLanguage));
}

function getStageStatus(stage: PipelineStage): { label: string; tone: '' | 'good' | 'warning' } {
  const t = text();
  const provider = getProvider(stage);
  if (provider !== 'local') {
    return hasKey(provider)
      ? { label: t.keyReady, tone: 'good' }
      : { label: t.keyMissing, tone: 'warning' };
  }
  const hardware = store.state?.hardware;
  const modelId = store.settings[`${stage}ModelId`];
  if (lacksGraphicsCard(modelId, hardware)) {
    const model = findModelOption(getRunningModelId(modelId, false))!;
    return { label: t.standIn.replace('{model}', getLabel(model)), tone: 'warning' };
  }
  const live = store.state?.models[stage];
  if (live?.modelId === modelId) {
    if (live.status === 'error') return { label: t.failed, tone: 'warning' };
    if (live.status === 'loading') return { label: t.preparing, tone: '' };
    if (live.status === 'downloading') return { label: describeDownload(live), tone: '' };
    if (live.status === 'ready') return { label: t.inMemory, tone: 'good' };
  }
  const isInstalled = getStageModelIds(store.settings, stage, hardware).every((id) =>
    isModelInstalled(id, store.state?.storage)
  );
  if (!isInstalled) return { label: t.notInstalled, tone: '' };
  const isBuiltIn = findModelOption(modelId)?.store === 'built-in';
  return { label: isBuiltIn ? t.builtIn : t.installed, tone: 'good' };
}

function createStages(): void {
  for (const stage of STAGES) {
    const group = document.querySelector(`[data-stage="${stage}"]`) as HTMLElement;
    group.append(byId<HTMLTemplateElement>('stage-template').content.cloneNode(true));
    (group.querySelector('.provider') as HTMLSelectElement).dataset.setting = `${stage}Provider`;
    if (stage !== 'tts') {
      for (const row of group.querySelectorAll('.custom-voice, .gemini-voice')) row.remove();
    }
    group.querySelector('.delete')?.addEventListener('click', () => {
      void deleteModel(getFilesId(store.settings[`${stage}ModelId`]));
    });
  }
}

export function renderStages(): void {
  byId<HTMLInputElement>('experimental').checked = showsExperimental;
  const t = text();
  for (const stage of STAGES) {
    const find = <T extends HTMLElement>(selector: string) =>
      document.querySelector(`[data-stage="${stage}"] ${selector}`) as T;
    const provider = getProvider(stage);
    fillSelect(
      find('.provider'),
      STAGE_PROVIDERS[stage].map((value) => ({ value, label: t.providers[value] })),
      provider
    );

    find('.model-label').textContent = stage === 'tts' ? t.voice : t.model;
    const { field, options } = getModelChoice(stage);
    const model = find<HTMLSelectElement>('.model');
    model.disabled = field === null;
    if (field) model.dataset.setting = field;
    else delete model.dataset.setting;
    fillSelect(model, options, field ? String(store.settings[field]) : '');

    const { label, tone } = getStageStatus(stage);
    const status = find('.status');
    status.textContent = label;
    status.className = `value status ${tone}`;
    find('.add-key').hidden = hasKey(provider);

    const modelId = store.settings[`${stage}ModelId`];
    const live = store.state?.models[stage];
    const isDownloading =
      provider === 'local' && live?.modelId === modelId && live.status === 'downloading';
    const progress = find<HTMLProgressElement>('progress');
    progress.hidden = !isDownloading;
    progress.value = isDownloading ? live.progress : 0;
    find('.delete').hidden =
      provider !== 'local' ||
      isDownloading ||
      findModelOption(modelId)?.store === 'built-in' ||
      !isModelInstalled(modelId, store.state?.storage);
  }
  const voiceModel = document.querySelector('.gemini-voice select') as HTMLSelectElement;
  (voiceModel.closest('.row') as HTMLElement).hidden = getProvider('tts') !== 'gemini';
  fillSelect(
    voiceModel,
    GEMINI_TTS_MODEL_OPTIONS.map((model) => ({ value: model.id, label: getLabel(model) })),
    store.settings.geminiTtsModelId
  );
  (document.querySelector('.custom-voice') as HTMLElement).hidden =
    getProvider('tts') !== 'elevenlabs' || store.settings.elevenlabsVoiceId !== 'custom';
}

export async function deleteModel(modelId: string): Promise<void> {
  const option = findModelOption(modelId);
  const name = option ? getLabel(option) : modelId;
  if (!(await confirmDelete(text().deleteTitle.replace('{name}', name)))) return;
  if (await run({ type: 'AVADUB_DELETE_MODEL', modelId })) showNote(text().deleted);
}

export function bindStages(): void {
  createStages();
  byId<HTMLInputElement>('experimental').addEventListener('change', () => {
    showsExperimental = !showsExperimental;
    if (showsExperimental) localStorage.setItem(EXPERIMENTAL_KEY, 'yes');
    else localStorage.removeItem(EXPERIMENTAL_KEY);
    redraw();
  });
}
