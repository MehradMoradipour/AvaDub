import {
  AZURE_SPEECH_REGIONS,
  AZURE_TTS_VOICES,
  ELEVENLABS_VOICES,
  GEMINI_TTS_VOICES,
  OPENAI_TTS_VOICES,
} from '../shared/cloud-catalog';
import { parseCustomGlossary } from '../shared/glossary';
import { getTranslations } from '../shared/i18n';
import {
  getDownloadMB,
  getMissingModels,
  getStageModelIds,
  isModelInstalled,
  lacksGraphicsCard,
} from '../shared/model-needs';
import {
  ALL_LOCAL,
  findPreset,
  isAllLocal,
  PRESETS,
  recommendLevel,
  type ModelPreset,
} from '../shared/presets';
import { SESSION_LOG_STORAGE_KEY, type SessionRecord } from '../shared/session-log';
import { describeStatus, getDownloadPercent } from '../shared/status-text';
import {
  findModelOption,
  GEMINI_TEXT_MODEL_OPTIONS,
  GEMINI_TTS_MODEL_OPTIONS,
  getFilesId,
  getModelOptions,
  getRunningModelId,
  SOURCE_LANGUAGE_LIST,
  TARGET_LANGUAGE_LIST,
  TTS_MODEL_OPTIONS,
  type SelectableModelOption,
} from '../shared/tiers';
import {
  isPersianLanguage,
  pickSetup,
  type AvaDubSettings,
  type ModelProgress,
  type PipelineStage,
  type RuntimeMessage,
  type StageProvider,
} from '../shared/types';
import { GITHUB_RELEASE_TAG_BASE } from '../shared/update-checker';
import { getAppVersion } from '../shared/version';
import { bindAutoCard, renderAutoCard, startTest } from './auto-card';
import {
  bindBanners,
  getRelease,
  installUpdate,
  loadBanners,
  loadRelease,
  renderBanners,
} from './banners';
import { bindDeveloper, renderDeveloper } from './developer';
import { bindLive, getToday, renderLive, renderSoundLevel, saveFile } from './live';
import { bindOwnModels, renderOwnModels } from './own-models';
import {
  closeProblem,
  confirmDelete,
  copyReport,
  createButton,
  element,
  getLabel,
  getProblem,
  hasChanged,
  reportProblem,
  run,
  showNote,
  text,
} from './page';
import { connect, isAutoRunning, save, send, store, swapLanguages, sync } from './store';
import {
  bindSettings,
  byId,
  fillSelect,
  formatPercent,
  formatSize,
  hasKey,
  isKeyMissing,
  PANE_STORAGE_KEY,
  showSettings,
  translatePage,
  type SelectOption,
} from './ui';

const PANES = ['general', 'sound', 'models', 'keys', 'words', 'activity', 'help'] as const;
type Pane = (typeof PANES)[number];

const STAGES: PipelineStage[] = ['asr', 'mt', 'tts'];
const STAGE_PROVIDERS: Record<PipelineStage, StageProvider[]> = {
  asr: ['local', 'gemini', 'openai'],
  mt: ['local', 'gemini', 'openai'],
  tts: ['local', 'azure', 'gemini', 'openai', 'elevenlabs'],
};
const PRESET_LISTS: Record<ModelPreset['group'], string> = {
  simple: 'local-presets',
  level: 'level-presets',
  online: 'online-presets',
};
const LOG_LINES = 60;
const BUTTON_NOTE_MS = 2500;
const EXPERIMENTAL_KEY = 'avadub-show-experimental';

/** The model lists stay short until someone asks for the experimental ones. */
let showsExperimental = localStorage.getItem(EXPERIMENTAL_KEY) !== null;
/** Texts that a button shows for a moment instead of its own, such as "Copied". */
const buttonNotes = new Map<string, string>();

// Panes

function getPane(): Pane {
  const wanted = location.hash.slice(1) || localStorage.getItem(PANE_STORAGE_KEY);
  return PANES.find((pane) => pane === wanted) ?? 'general';
}

function showPane(): void {
  const current = getPane();
  localStorage.setItem(PANE_STORAGE_KEY, current);
  for (const pane of PANES) {
    byId(`pane-${pane}`).hidden = pane !== current;
    const link = document.querySelector(`nav a[href="#${pane}"]`);
    if (pane === current) link?.setAttribute('aria-current', 'page');
    else link?.removeAttribute('aria-current');
  }
  const title = text().panes[current];
  byId('pane-title').textContent = title;
  document.title = `${title} · ${text().title}`;
}

// Models

function getProvider(stage: PipelineStage): StageProvider {
  return store.settings[`${stage}Provider`];
}

/** The setting that holds the model or voice of a step, and what it can be set to. */
function getModelChoice(stage: PipelineStage): {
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
  return { field: null, options: [{ value: '', label: stage === 'asr' ? 'Whisper' : 'GPT-4o mini' }] };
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
function getLocalModels(stage: PipelineStage): SelectableModelOption[] {
  const { settings } = store;
  const voiceLang = isPersianLanguage(settings.targetLang) ? 'fa' : 'en';
  return getModelOptions(stage).filter(({ id, lang, experimental }) => {
    if (id === settings[`${stage}ModelId`]) return true;
    if (experimental && !showsExperimental) return false;
    return (
      stage === 'mt' || lang === 'multi' || lang === (stage === 'asr' ? settings.sourceLang : voiceLang)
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

function renderStages(): void {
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

function choosePreset(preset: ModelPreset): void {
  const { settings, state } = store;
  const before = pickSetup(settings);
  const isAuto = preset.id === 'auto';
  // Until the new test is done, Auto goes back to what the last one found
  const known = isAuto ? state?.auto?.result?.presetId : undefined;
  const setup = known ? findPreset(known) : preset;
  save({ ...setup.apply(settings, state?.hardware ?? null), autoMode: isAuto });
  if (isAuto) startTest(false, before);
}

function createPresets(): void {
  for (const preset of PRESETS) {
    const row = element('label', 'row preset');
    row.dataset.preset = preset.id;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'preset';
    input.addEventListener('change', () => choosePreset(preset));
    const label = element('span', 'text');
    label.append(element('span', 'name'), element('small', 'detail'));
    row.append(input, label, element('span', 'value note'));
    byId(PRESET_LISTS[preset.group]).append(row);
  }
}

function renderPresets(): void {
  const { settings, state } = store;
  const t = text();
  const hardware = state?.hardware ?? null;
  const active = PRESETS.find((preset) => preset.isActive(settings, hardware));
  const level = hardware && recommendLevel(hardware, store.memory);
  for (const preset of PRESETS) {
    const row = document.querySelector(`[data-preset="${preset.id}"]`) as HTMLElement;
    (row.querySelector('input') as HTMLInputElement).checked = preset === active;
    const name = row.querySelector('.name') as HTMLElement;
    name.textContent = preset.name[settings.uiLanguage];
    if (preset.id === 'auto') name.append(element('span', 'tag', t.recommended));
    if (preset.id === level) name.append(element('span', 'tag', `★ ${t.levelFits}`));
    (row.querySelector('.detail') as HTMLElement).textContent = preset.detail[settings.uiLanguage];
    // The row in use can have other models than it starts with
    const setup =
      preset === active ? settings : { ...settings, ...preset.apply(settings, hardware) };
    const needsGraphicsCard =
      setup.mtProvider === 'local' && lacksGraphicsCard(setup.mtModelId, hardware);
    (row.querySelector('input') as HTMLInputElement).disabled = needsGraphicsCard;
    const { missingMB } = getMissingModels(setup, state?.storage, true, hardware);
    (row.querySelector('.note') as HTMLElement).textContent = needsGraphicsCard
      ? t.needsGraphicsCard
      : missingMB > 0
        ? t.toDownload.replace('{size}', formatSize(missingMB * 1e6, settings.uiLanguage))
        : preset.group === 'online'
          ? ''
          : t.installed;
  }

  const allLocal = byId<HTMLButtonElement>('all-local');
  allLocal.disabled = isAllLocal(settings);
  allLocal.textContent = isAllLocal(settings) ? t.allLocalOn : t.allLocalUse;
}

function renderDownload(): void {
  const { settings, state } = store;
  const t = text();
  const { missingCount, missingMB } = getMissingModels(
    settings,
    state?.storage,
    true,
    state?.hardware
  );
  const isLoading = Boolean(state?.isDownloading);
  const hasFailed = STAGES.some((stage) => state?.models[stage].status === 'error');
  const usesLocal = STAGES.some((stage) => getProvider(stage) === 'local');

  // The Auto card and the comparison show their own progress
  byId('download-section').hidden = isAutoRunning() || state?.comparison?.phase === 'running';

  const start = byId('download-start');
  start.hidden = isLoading || missingCount === 0;
  start.textContent = hasFailed ? t.tryAgain : t.downloadStart;
  byId('download-cancel').hidden = !isLoading;
  byId('download-hint').hidden = isLoading || missingCount === 0;

  const progress = byId<HTMLProgressElement>('download-progress');
  progress.hidden = !isLoading;
  progress.value = state ? (getDownloadPercent(state.models) ?? 0) : 0;

  const size = formatSize(missingMB * 1e6, settings.uiLanguage);
  byId('download-text').textContent = isLoading
    ? describeStatus(state, getTranslations(settings.uiLanguage), settings.uiLanguage)
    : missingCount > 0
      ? `${hasFailed ? `${t.downloadFailed} ` : ''}${t.downloadMissing.replace('{size}', size)}`
      : usesLocal
        ? t.downloadReady
        : t.downloadNone;
}

async function deleteModel(modelId: string): Promise<void> {
  const option = findModelOption(modelId);
  const name = option ? getLabel(option) : modelId;
  if (!(await confirmDelete(text().deleteTitle.replace('{name}', name)))) return;
  if (await run({ type: 'AVADUB_DELETE_MODEL', modelId })) showNote(text().deleted);
}

function renderInstalled(): void {
  const { settings, state } = store;
  const t = text();
  const models = Object.values(state?.storage?.models ?? {}).filter(
    ({ cached, bytes }) => cached && bytes > 0
  );
  const list = byId('installed');
  byId('delete-all').hidden = models.length === 0;

  if (!hasChanged(list, models)) return;
  list.replaceChildren(
    ...models.map(({ modelId, bytes }) => {
      const option = findModelOption(modelId);
      const name = option ? getLabel(option) : modelId;
      const row = element('div', 'row');
      const remove = createButton(t.delete, 'destructive', () => void deleteModel(modelId));
      remove.setAttribute('aria-label', `${t.delete} ${name}`);
      const size = element('span', 'value', formatSize(bytes, settings.uiLanguage));
      row.append(element('span', 'text', name), size, remove);
      return row;
    })
  );
  const total = element('div', 'row');
  if (models.length > 0) {
    const sum = formatSize(state?.storage?.totalCachedBytes ?? 0, settings.uiLanguage);
    total.append(element('strong', 'text', t.total), element('span', 'value', sum));
  } else {
    total.append(element('span', 'text value', t.storageEmpty));
  }
  list.append(total);
}

// Activity, usage and log

function renderActivity(): void {
  const { settings, state } = store;
  const t = text();
  const language = settings.uiLanguage;
  const telemetry = state?.telemetry;
  const isWorking = Boolean(state?.isRunning || state?.isDownloading);

  byId('activity-text').textContent = isWorking
    ? describeStatus(state, getTranslations(language), language)
    : t.idle;
  byId('stop').hidden = !isWorking;
  byId('play-example').hidden = isWorking;
  renderLive();

  const speaker = telemetry?.detectedGender;
  const isHeard = isWorking && (speaker === 'male' || speaker === 'female');
  byId('speaker-row').hidden = !settings.autoGenderVoice;
  byId('speaker').textContent = !isHeard ? '–' : speaker === 'male' ? t.male : t.female;
}

/** Says next to each key whether it is saved and whether the current setup needs it. */
function renderKeys(): void {
  const { asrProvider, mtProvider, ttsProvider } = store.settings;
  const t = text();
  for (const status of document.querySelectorAll<HTMLElement>('[data-key-status]')) {
    const provider = status.dataset.keyStatus as StageProvider;
    const isNeeded = [asrProvider, mtProvider, ttsProvider].includes(provider as never);
    status.textContent = hasKey(provider) ? t.keySaved : isNeeded ? t.keyNeeded : t.keyUnused;
    status.classList.toggle('warning', isNeeded && !hasKey(provider));
  }
}

function renderUsage(): void {
  const t = text();
  const usage = store.state?.apiUsage;
  const language = store.settings.uiLanguage;
  byId('usage-session').textContent = (usage?.requestsSession ?? 0).toLocaleString(language);
  byId('usage-minute').textContent = (usage?.requestsLastMin ?? 0).toLocaleString(language);
  const seconds = Math.ceil(((usage?.cooldownUntilMs ?? 0) - Date.now()) / 1000);
  byId('usage-limit').textContent = usage?.dailyLimitHit
    ? t.usageLimit
    : seconds > 0
      ? t.usagePause.replace('{seconds}', seconds.toLocaleString(language))
      : '';
}

function renderLog(): void {
  const logs = store.state?.logs ?? [];
  const list = byId('log');
  if (!hasChanged(list, logs.length, logs.at(-1)?.ts)) return;
  const lines = logs
    .slice(-LOG_LINES)
    .reverse()
    .map(({ ts, level, scope, message, data }) => {
      const time = new Date(ts).toISOString().slice(11, 19);
      const details = Object.entries(data ?? {})
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => ` ${key}=${value}`)
        .join('');
      return element('div', level, `${time}  ${scope}  ${message}${details}`);
    });
  list.replaceChildren(...lines);
  if (lines.length === 0) {
    const empty = element('div', '', text().logEmpty);
    empty.dir = 'auto';
    list.append(empty);
  }
}

// The whole page

function render(): void {
  const { settings } = store;
  const translations = getTranslations(settings.uiLanguage);
  const { banners, langNames, quick, settings: t } = translations;
  const toOptions = (labels: Record<string, string>, ids = Object.keys(labels)): SelectOption[] =>
    ids.map((value) => ({ value, label: labels[value] }));
  const version = getAppVersion();
  const release = getRelease();

  translatePage(translations, settings.uiLanguage);
  showPane();

  fillSelect(byId('font'), toOptions(t.fonts), settings.uiFontFamily);
  fillSelect(byId('source-lang'), toOptions(langNames, SOURCE_LANGUAGE_LIST), settings.sourceLang);
  fillSelect(byId('target-lang'), toOptions(langNames, TARGET_LANGUAGE_LIST), settings.targetLang);
  fillSelect(byId('output'), toOptions(quick.modes), settings.outputMode);
  fillSelect(
    byId('azure-region'),
    AZURE_SPEECH_REGIONS.map((value) => ({ value, label: value })),
    settings.azureSpeechRegion
  );
  const speakerVoices = TTS_MODEL_OPTIONS.filter(
    ({ lang, store: place }) => lang === 'fa' && place === 'opfs'
  ).map((voice) => ({ value: voice.id, label: getLabel(voice) }));
  fillSelect(byId('female-voice'), speakerVoices, settings.femaleVoiceId);
  fillSelect(byId('male-voice'), speakerVoices, settings.maleVoiceId);
  for (const row of document.querySelectorAll<HTMLElement>('.speaker-voice')) {
    row.hidden = !settings.autoGenderVoice;
  }

  renderStages();
  showSettings(settings);

  const voice = getModelChoice('tts');
  const voiceId = voice.field ? String(settings[voice.field]) : '';
  const localVoice = settings.ttsProvider === 'local' ? findModelOption(voiceId) : undefined;
  byId('voice-name').textContent = localVoice
    ? getLabel(localVoice)
    : (voice.options.find(({ value }) => value === voiceId)?.label ?? voiceId);
  byId('voice-provider').textContent = t.providers[settings.ttsProvider];

  renderBanners(translations);
  renderPresets();
  renderAutoCard();
  renderDownload();
  byId<HTMLInputElement>('experimental').checked = showsExperimental;
  renderOwnModels();
  renderInstalled();
  renderActivity();
  renderDeveloper(getLocalModels('mt'));
  renderKeys();
  renderUsage();
  renderLog();

  byId<HTMLTextAreaElement>('word-list').placeholder = t.wordsPlaceholder;
  for (const input of document.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
    input.placeholder = t.keyPlaceholder;
    input.autocomplete = 'off';
  }
  byId('words-count').textContent = t.wordsCount.replace(
    '{count}',
    parseCustomGlossary(settings.customGlossaryText).length.toLocaleString(settings.uiLanguage)
  );
  byId('keys-badge').hidden = !isKeyMissing();

  const problem = getProblem();
  byId('problem').hidden = !problem;
  byId('problem-detail').textContent = problem;

  byId('version').textContent = t.version.replace('{version}', version);
  byId('help-badge').hidden = !release?.updateAvailable;
  byId('check-updates').textContent = release?.updateAvailable
    ? `${banners.updateNow} ${release.latestVersion}`
    : t.checkUpdates;
  byId('check-updates').classList.toggle('primary', Boolean(release?.updateAvailable));
  byId<HTMLAnchorElement>('whats-new').href = `${GITHUB_RELEASE_TAG_BASE}${
    release?.updateAvailable ? release.latestVersion : version
  }`;
  byId('play-sample').textContent = t.playSample;
  byId('play-example').textContent = t.example;
  for (const [id, note] of buttonNotes) byId(id).textContent = note;
}

function noteOnButton(id: string, note: string): void {
  buttonNotes.set(id, note);
  render();
  window.setTimeout(() => {
    buttonNotes.delete(id);
    render();
  }, BUTTON_NOTE_MS);
}

/** Runs a sound request. Its button is off and says so until the sound is ready. */
async function play(id: string, message: RuntimeMessage): Promise<void> {
  const button = byId<HTMLButtonElement>(id);
  button.disabled = true;
  buttonNotes.set(id, text().playing);
  await run(message);
  button.disabled = false;
  buttonNotes.delete(id);
  render();
}

async function saveSessions(): Promise<void> {
  const stored = await chrome.storage.local.get(SESSION_LOG_STORAGE_KEY);
  const sessions = (stored[SESSION_LOG_STORAGE_KEY] as SessionRecord[] | undefined) ?? [];
  if (sessions.length === 0) {
    showNote(text().noSessions);
    return;
  }
  const content = JSON.stringify(sessions, null, 2);
  saveFile(content, 'application/json', `avadub-sessions-${getToday()}.json`);
}

async function checkUpdates(): Promise<void> {
  if (getRelease()?.updateAvailable) {
    await installUpdate();
    return;
  }
  buttonNotes.set('check-updates', text().checking);
  render();
  const release = await loadRelease(true);
  buttonNotes.delete('check-updates');
  if (release?.updateAvailable) render();
  else noteOnButton('check-updates', release ? text().upToDate : text().updateFailed);
}

function bindEvents(): void {
  const onClick = (id: string, action: () => unknown) =>
    byId(id).addEventListener('click', () => void action());

  bindSettings();
  window.addEventListener('hashchange', showPane);
  // The popup asks for a pane while this page may already be open
  window.addEventListener('storage', ({ key, newValue }) => {
    if (key === PANE_STORAGE_KEY && newValue) location.hash = newValue;
  });
  window.addEventListener('focus', () => void sync());

  onClick('swap', swapLanguages);
  onClick('play-sample', () => {
    const { ttsModelId, targetLang, dubRate, dubVolume } = store.settings;
    return play('play-sample', {
      type: 'AVADUB_PREVIEW_VOICE',
      voiceId: ttsModelId,
      targetLang,
      rate: dubRate,
      volume: dubVolume,
    });
  });
  onClick('play-example', () =>
    play('play-example', { type: 'AVADUB_RUN_DEMO', settings: store.settings })
  );
  onClick('stop', async () => {
    if (store.state?.isDownloading) await run({ type: 'AVADUB_CANCEL_DOWNLOAD' });
    await run({ type: 'AVADUB_STOP' });
  });

  byId<HTMLInputElement>('experimental').addEventListener('change', () => {
    showsExperimental = !showsExperimental;
    if (showsExperimental) localStorage.setItem(EXPERIMENTAL_KEY, 'yes');
    else localStorage.removeItem(EXPERIMENTAL_KEY);
    render();
  });
  onClick('download-start', () =>
    run({ type: 'AVADUB_PRELOAD_MODELS', settings: store.settings })
  );
  onClick('download-cancel', async () => {
    if (await run({ type: 'AVADUB_CANCEL_DOWNLOAD' })) showNote(text().cancelled);
  });
  onClick('all-local', () => save(ALL_LOCAL));
  onClick('delete-all', async () => {
    if (!(await confirmDelete(text().deleteAllTitle))) return;
    if (await run({ type: 'AVADUB_CLEAR_CACHE' })) showNote(text().allDeleted);
  });

  onClick('check-updates', checkUpdates);
  onClick('open-extensions', () => chrome.tabs.create({ url: 'chrome://extensions' }));
  for (const button of document.querySelectorAll('.report')) {
    button.addEventListener('click', reportProblem);
  }
  onClick('problem-close', closeProblem);
  onClick('save-sessions', saveSessions);
  onClick('copy-log', () => copyReport().then(() => noteOnButton('copy-log', text().copied)));
  onClick('clear-log', async () => {
    if (await run({ type: 'AVADUB_CLEAR_LOGS' })) showNote(text().logCleared);
  });
}

async function init(): Promise<void> {
  createStages();
  createPresets();
  bindEvents();
  bindBanners();
  bindLive();
  bindAutoCard();
  bindOwnModels();
  await bindDeveloper(() => getLocalModels('mt'));
  await connect(render, renderSoundLevel);

  await send({
    type: store.state?.hardware ? 'AVADUB_INSPECT_STORAGE' : 'AVADUB_DETECT_HARDWARE',
  });
  await sync();

  await loadBanners();
}

void init();
