import {
  AZURE_SPEECH_REGIONS,
  AZURE_TTS_VOICES,
  ELEVENLABS_VOICES,
  GEMINI_TTS_VOICES,
  OPENAI_TTS_VOICES,
} from '../shared/cloud-catalog';
import { parseCustomGlossary } from '../shared/glossary';
import { getTranslations, type Translations } from '../shared/i18n';
import { buildGitHubIssueUrl, formatLogsAsReport } from '../shared/logger';
import { getMissingModels } from '../shared/model-needs';
import { isRtlLanguage } from '../shared/persian';
import { PRESETS } from '../shared/presets';
import { SESSION_LOG_STORAGE_KEY, type SessionRecord } from '../shared/session-log';
import { describeStatus, getDownloadPercent } from '../shared/status-text';
import { exportSubtitlesToSrt } from '../shared/subtitles-export';
import {
  ASR_MODEL_OPTIONS,
  findModelOption,
  GEMINI_TEXT_MODEL_OPTIONS,
  MT_MODEL_OPTIONS,
  SOURCE_LANGUAGE_LIST,
  TARGET_LANGUAGE_LIST,
  TTS_MODEL_OPTIONS,
  type SelectableModelOption,
} from '../shared/tiers';
import {
  isPersianLanguage,
  type AvaDubSettings,
  type LanguageCode,
  type PipelineStage,
  type RuntimeMessage,
  type StageProvider,
  type SubtitlePayload,
  type TargetLanguageCode,
} from '../shared/types';
import {
  acknowledgeCurrentVersion,
  checkJustUpdated,
  checkLatestGitHubRelease,
  GITHUB_RELEASE_TAG_BASE,
  triggerExtensionUpdate,
  type ReleaseUpdateInfo,
} from '../shared/update-checker';
import { getAppVersion } from '../shared/version';
import { connect, save, send, store, sync } from './store';
import {
  bindSettings,
  byId,
  fillSelect,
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
const LOG_LINES = 60;
const BUTTON_NOTE_MS = 2500;

let release: ReleaseUpdateInfo | null = null;
let wasUpdated = false;
let isUpdateDownloaded = false;
let pageError: string | null = null;
let closedEngineError: string | null = null;
/** Texts that a button shows for a moment instead of its own, such as "Copied". */
const buttonNotes = new Map<string, string>();

function text(): Translations['settings'] {
  return getTranslations(store.settings.uiLanguage).settings;
}

function element(tag: string, className = '', content = ''): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = content;
  return el;
}

function getLabel(item: { nameEn: string; nameFa: string } | { labelEn: string; labelFa: string }) {
  const isFa = store.settings.uiLanguage === 'fa';
  if ('nameEn' in item) return isFa ? item.nameFa : item.nameEn;
  return isFa ? item.labelFa : item.labelEn;
}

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
  const { settings } = store;
  const provider = getProvider(stage);
  if (provider === 'local') {
    return { field: `${stage}ModelId`, options: getLocalModels(stage).map(toOption) };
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

  function toOption(model: SelectableModelOption): SelectOption {
    const size = model.approxMB > 0 ? ` · ${formatSize(model.approxMB * 1e6, settings.uiLanguage)}` : '';
    return { value: model.id, label: `${getLabel(model)}${size}` };
  }
}

/** Local models that can handle the chosen languages, plus the one in use. */
function getLocalModels(stage: PipelineStage): SelectableModelOption[] {
  const { settings } = store;
  if (stage === 'mt') return MT_MODEL_OPTIONS;
  if (stage === 'asr') {
    return ASR_MODEL_OPTIONS.filter(
      ({ id, lang }) =>
        lang === 'multi' || lang === settings.sourceLang || id === settings.asrModelId
    );
  }
  const wantsPersian = isPersianLanguage(settings.targetLang);
  return TTS_MODEL_OPTIONS.filter(
    ({ id, lang }) =>
      lang === 'multi' || (lang === 'fa') === wantsPersian || id === settings.ttsModelId
  );
}

function getStageStatus(stage: PipelineStage): { label: string; tone: '' | 'good' | 'warning' } {
  const t = text();
  const provider = getProvider(stage);
  if (provider !== 'local') {
    return hasKey(provider)
      ? { label: t.keyReady, tone: 'good' }
      : { label: t.keyMissing, tone: 'warning' };
  }
  const modelId = store.settings[`${stage}ModelId`];
  const live = store.state?.models[stage];
  if (live?.modelId === modelId) {
    if (live.status === 'error') return { label: t.failed, tone: 'warning' };
    if (live.status === 'loading') return { label: t.preparing, tone: '' };
    if (live.status === 'downloading') {
      const percent = (live.progress / 100).toLocaleString(store.settings.uiLanguage, {
        style: 'percent',
        maximumFractionDigits: 0,
      });
      return { label: `${t.download} ${percent}`, tone: '' };
    }
    if (live.status === 'ready') return { label: t.inMemory, tone: 'good' };
  }
  if (findModelOption(modelId)?.store === 'built-in') return { label: t.builtIn, tone: 'good' };
  return store.state?.storage?.models[modelId]?.cached
    ? { label: t.installed, tone: 'good' }
    : { label: t.notInstalled, tone: '' };
}

function createStages(): void {
  for (const stage of STAGES) {
    const group = document.querySelector(`[data-stage="${stage}"]`) as HTMLElement;
    group.append(byId<HTMLTemplateElement>('stage-template').content.cloneNode(true));
    (group.querySelector('.provider') as HTMLSelectElement).dataset.setting = `${stage}Provider`;
    if (stage !== 'tts') group.querySelector('.custom-voice')?.remove();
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
  }
  (document.querySelector('.custom-voice') as HTMLElement).hidden =
    getProvider('tts') !== 'elevenlabs' || store.settings.elevenlabsVoiceId !== 'custom';
}

function createPresets(): void {
  for (const preset of PRESETS) {
    const row = element('label', 'row preset');
    row.dataset.preset = preset.id;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'preset';
    input.addEventListener('change', () => {
      save(preset.apply(store.settings, store.state?.hardware ?? null));
    });
    const label = element('span', 'text');
    label.append(element('span', 'name'), element('small', 'detail'));
    row.append(input, label, element('span', 'value note'));
    byId(preset.needsKey ? 'online-presets' : 'local-presets').append(row);
  }
}

function renderPresets(): void {
  const { settings, state } = store;
  const t = text();
  const hardware = state?.hardware ?? null;
  const active = PRESETS.find((preset) => preset.isActive(settings, hardware));
  for (const preset of PRESETS) {
    const row = document.querySelector(`[data-preset="${preset.id}"]`) as HTMLElement;
    (row.querySelector('input') as HTMLInputElement).checked = preset === active;
    const name = row.querySelector('.name') as HTMLElement;
    name.textContent = preset.name[settings.uiLanguage];
    if (preset.isRecommended?.(hardware)) name.append(element('span', 'tag', t.recommended));
    (row.querySelector('.detail') as HTMLElement).textContent = preset.detail[settings.uiLanguage];
    const { missingMB } = getMissingModels(
      { ...settings, ...preset.apply(settings, hardware) },
      state?.storage
    );
    (row.querySelector('.note') as HTMLElement).textContent =
      missingMB > 0
        ? t.toDownload.replace('{size}', formatSize(missingMB * 1e6, settings.uiLanguage))
        : preset.needsKey
          ? ''
          : t.installed;
  }
}

function renderDownload(): void {
  const { settings, state } = store;
  const t = text();
  const { missingCount, missingMB } = getMissingModels(settings, state?.storage);
  const isLoading = Boolean(state?.isDownloading);
  const hasFailed = STAGES.some((stage) => state?.models[stage].status === 'error');
  const usesLocal = STAGES.some((stage) => getProvider(stage) === 'local');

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

function renderInstalled(): void {
  const { settings, state } = store;
  const t = text();
  const models = Object.values(state?.storage?.models ?? {}).filter(
    ({ cached, bytes }) => cached && bytes > 0
  );
  const list = byId('installed');
  byId('delete-all').hidden = models.length === 0;

  const signature = JSON.stringify([settings.uiLanguage, models]);
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;

  list.replaceChildren(
    ...models.map(({ modelId, bytes }) => {
      const option = findModelOption(modelId);
      const name = option ? getLabel(option) : modelId;
      const row = element('div', 'row');
      const remove = element('button', 'button destructive', t.delete) as HTMLButtonElement;
      remove.type = 'button';
      remove.setAttribute('aria-label', `${t.delete} ${name}`);
      remove.addEventListener('click', () => {
        void confirmDelete(t.deleteTitle.replace('{name}', name)).then((isConfirmed) => {
          if (isConfirmed) void run({ type: 'AVADUB_DELETE_MODEL', modelId });
        });
      });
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

function confirmDelete(title: string): Promise<boolean> {
  const dialog = byId<HTMLDialogElement>('confirm');
  byId('confirm-title').textContent = title;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), {
      once: true,
    });
  });
}

// Activity, usage and log

function formatTime(ms: number | undefined): string {
  if (!ms) return '–';
  return new Intl.NumberFormat(store.settings.uiLanguage, {
    style: 'unit',
    unit: 'second',
    maximumFractionDigits: 2,
  }).format(ms / 1000);
}

function createLine(source: string, translated: string, languages: [string, string]): Node[] {
  const lines = [
    element('span', '', translated),
    element('small', '', source),
  ];
  lines[0].dir = isRtlLanguage(languages[1] as LanguageCode) ? 'rtl' : 'ltr';
  lines[1].dir = isRtlLanguage(languages[0] as LanguageCode) ? 'rtl' : 'ltr';
  return lines;
}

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
  renderSoundLevel();

  const last = byId('last-line');
  last.hidden = !telemetry?.translatedText && !telemetry?.heardText;
  last.replaceChildren(
    ...createLine(telemetry?.heardText ?? '', telemetry?.translatedText ?? '', [
      settings.sourceLang,
      settings.targetLang,
    ])
  );

  byId('time-asr').textContent = formatTime(telemetry?.lastAsrMs);
  byId('time-mt').textContent = formatTime(telemetry?.lastMtMs);
  byId('time-tts').textContent = formatTime(telemetry?.lastTtsMs);
  byId('graphics').textContent = state?.hardware
    ? state.hardware.hasWebGPU
      ? t.graphicsYes
      : t.graphicsNo
    : '–';
  byId('memory').textContent = telemetry?.memoryUsedMB
    ? formatSize(telemetry.memoryUsedMB * 1e6, language)
    : '–';
  const speaker = telemetry?.detectedGender;
  byId('speaker-row').hidden = !settings.autoGenderVoice || !speaker || speaker === 'unknown';
  byId('speaker').textContent = speaker === 'male' ? t.male : t.female;

  renderRecentLines(state?.recentSubtitles ?? []);
}

function renderRecentLines(lines: SubtitlePayload[]): void {
  const list = byId('recent');
  byId('export').hidden = lines.length === 0;
  const signature = `${store.settings.uiLanguage} ${lines.map(({ id }) => id).join(' ')}`;
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;
  const rows = lines.map((line) => {
    const row = element('div', 'row line');
    row.append(
      ...createLine(line.sourceText, line.translatedText, [line.sourceLang, line.targetLang])
    );
    return row;
  });
  list.replaceChildren(...(rows.length > 0 ? rows : [element('div', 'row value', text().recentEmpty)]));
}

function renderSoundLevel(): void {
  const level = store.state?.isRunning ? Math.min(1, store.state.audioLevel) : 0;
  byId('sound-level').style.setProperty('--level', level.toFixed(2));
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
  const signature = `${store.settings.uiLanguage} ${logs.length} ${logs.at(-1)?.ts ?? 0}`;
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;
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

function getProblem(): string | null {
  const engineError = store.state?.lastError ?? null;
  if (!engineError) closedEngineError = null;
  return pageError ?? (engineError === closedEngineError ? null : engineError);
}

function render(): void {
  const { settings } = store;
  const translations = getTranslations(settings.uiLanguage);
  const { langNames, quick, settings: t } = translations;
  const toOptions = (labels: Record<string, string>, ids = Object.keys(labels)): SelectOption[] =>
    ids.map((value) => ({ value, label: labels[value] }));
  const version = getAppVersion();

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

  renderPresets();
  renderDownload();
  renderInstalled();
  renderActivity();
  renderUsage();
  renderLog();

  byId<HTMLTextAreaElement>('words').placeholder = t.wordsPlaceholder;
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
  byId('updated').textContent = wasUpdated ? t.updated.replace('{version}', version) : '';
  byId('help-badge').hidden = !release?.updateAvailable;
  byId('update-steps').hidden = !isUpdateDownloaded;
  byId('check-updates').textContent = release?.updateAvailable
    ? quick.update.replace('{version}', release.latestVersion)
    : t.checkUpdates;
  byId('check-updates').classList.toggle('primary', Boolean(release?.updateAvailable));
  byId<HTMLAnchorElement>('whats-new').href = `${GITHUB_RELEASE_TAG_BASE}${
    release?.updateAvailable ? release.latestVersion : version
  }`;
  byId('play-sample').textContent = t.playSample;
  byId('play-example').textContent = t.example;
  for (const [id, note] of buttonNotes) byId(id).textContent = note;
}

/** Sends a request, shows its error if it fails and reads the new state. */
async function run(message: RuntimeMessage): Promise<void> {
  pageError = null;
  closedEngineError = store.state?.lastError ?? null;
  render();
  try {
    const res = await send<{ ok?: boolean; error?: string }>(message);
    if (res?.ok === false) {
      pageError = res.error || getTranslations(store.settings.uiLanguage).quick.problem;
    }
  } catch (err) {
    pageError = err instanceof Error ? err.message : String(err);
  }
  await sync();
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

function saveFile(content: string, type: string, name: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function getReport(): string {
  const { settings, state } = store;
  return formatLogsAsReport({
    version: getAppVersion(),
    browserUA: navigator.userAgent,
    webgpu: Boolean(state?.hardware?.hasWebGPU),
    tier: settings.tier,
    asrModel: settings.asrModelId,
    mtModel: settings.mtModelId,
    ttsModel: settings.ttsModelId,
    logs: state?.logs ?? [],
  });
}

function copyReport(): Promise<void> {
  return navigator.clipboard.writeText(getReport());
}

function reportProblem(): void {
  void copyReport().catch(() => {});
  const problem = getProblem();
  const title = problem ? `[Bug]: ${problem.slice(0, 72)}` : '[Bug]: ';
  void chrome.tabs.create({ url: buildGitHubIssueUrl(title, getReport()) });
}

async function saveSessions(): Promise<void> {
  const stored = await chrome.storage.local.get(SESSION_LOG_STORAGE_KEY);
  const sessions = (stored[SESSION_LOG_STORAGE_KEY] as SessionRecord[] | undefined) ?? [];
  if (sessions.length === 0) {
    noteOnButton('save-sessions', text().noSessions);
    return;
  }
  const content = JSON.stringify(sessions, null, 2);
  saveFile(content, 'application/json', `avadub-sessions-${getToday()}.json`);
}

async function exportSubtitles(): Promise<void> {
  const res = await send<{ subtitles?: SubtitlePayload[] }>({ type: 'AVADUB_EXPORT_SUBTITLES' });
  const lines = res?.subtitles?.length ? res.subtitles : (store.state?.recentSubtitles ?? []);
  const content = exportSubtitlesToSrt(lines, store.settings.showSourceSubtitle);
  saveFile(content, 'text/plain;charset=utf-8', `avadub-subtitles-${getToday()}.srt`);
}

function swapLanguages(): void {
  const { sourceLang, targetLang } = store.settings;
  let newTarget: TargetLanguageCode =
    TARGET_LANGUAGE_LIST.find((language) => language === sourceLang) ?? 'en';
  if (newTarget === targetLang) newTarget = isPersianLanguage(targetLang) ? 'en' : 'fa';
  save({ sourceLang: targetLang, targetLang: newTarget });
}

async function checkUpdates(): Promise<void> {
  if (release?.updateAvailable) {
    isUpdateDownloaded = (await triggerExtensionUpdate(release)) === 'zip-download';
    render();
    return;
  }
  buttonNotes.set('check-updates', text().checking);
  render();
  release = await checkLatestGitHubRelease(getAppVersion(), true);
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
  onClick('export', exportSubtitles);

  onClick('download-start', () =>
    run({ type: 'AVADUB_PRELOAD_TIER', tier: store.settings.tier, settings: store.settings })
  );
  onClick('download-cancel', () => run({ type: 'AVADUB_CANCEL_DOWNLOAD' }));
  onClick('delete-all', async () => {
    if (await confirmDelete(text().deleteAllTitle)) await run({ type: 'AVADUB_CLEAR_CACHE' });
  });

  onClick('check-updates', checkUpdates);
  onClick('open-extensions', () => chrome.tabs.create({ url: 'chrome://extensions' }));
  for (const button of document.querySelectorAll('.report')) {
    button.addEventListener('click', reportProblem);
  }
  onClick('problem-close', () => {
    pageError = null;
    closedEngineError = store.state?.lastError ?? null;
    render();
  });
  onClick('save-sessions', saveSessions);
  onClick('copy-log', () => copyReport().then(() => noteOnButton('copy-log', text().copied)));
  onClick('clear-log', () => run({ type: 'AVADUB_CLEAR_LOGS' }));
}

async function init(): Promise<void> {
  createStages();
  createPresets();
  bindEvents();
  await connect(render, renderSoundLevel);

  await send({
    type: store.state?.hardware ? 'AVADUB_INSPECT_STORAGE' : 'AVADUB_DETECT_HARDWARE',
  });
  await sync();

  const version = getAppVersion();
  wasUpdated = Boolean(await checkJustUpdated(version));
  if (wasUpdated) void acknowledgeCurrentVersion(version);
  release = await checkLatestGitHubRelease(version);
  render();
}

void init();
