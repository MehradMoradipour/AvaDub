import { getDirection, getTranslations, type Translations } from '../shared/i18n';
import { getMissingModels } from '../shared/model-needs';
import { describeStatus, getDownloadPercent } from '../shared/status-text';
import {
  getPresetModelsForTier,
  SOURCE_LANGUAGE_LIST,
  TARGET_LANGUAGE_LIST,
} from '../shared/tiers';
import { isYouTubeUrl } from '../shared/transcript';
import {
  DEFAULT_SETTINGS,
  type AvaDubSettings,
  type ExtensionStateSnapshot,
  type LanguageCode,
  type OutputMode,
  type RuntimeMessage,
  type TargetLanguageCode,
} from '../shared/types';
import { checkLatestGitHubRelease, type ReleaseUpdateInfo } from '../shared/update-checker';
import { getAppVersion } from '../shared/version';
import { applyTypographySettings } from './typography';

const SLIDER_SAVE_DELAY_MS = 120;
const FALLBACK_SYNC_MS = 1500;

let settings: AvaDubSettings = { ...DEFAULT_SETTINGS };
let state: ExtensionStateSnapshot | null = null;
let currentTab: chrome.tabs.Tab | undefined;
let startError: string | null = null;
let busy = false;
let release: ReleaseUpdateInfo | null = null;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing popup element #${id}`);
  return el as T;
}

function send<T>(message: RuntimeMessage): Promise<T | undefined> {
  return chrome.runtime.sendMessage(message) as Promise<T | undefined>;
}

async function syncState(): Promise<void> {
  const res = await send<{ state?: ExtensionStateSnapshot; settings?: AvaDubSettings }>({
    type: 'AVADUB_GET_STATE',
  });
  if (res?.settings) settings = { ...DEFAULT_SETTINGS, ...res.settings };
  if (res?.state) state = res.state;
  render();
}

function updateSettings(patch: Partial<AvaDubSettings>): void {
  settings = { ...settings, ...patch };
  render();
  void send({ type: 'AVADUB_UPDATE_SETTINGS', settings: patch });
}

function hasMissingKey(): boolean {
  const keys: Record<string, string> = {
    gemini: settings.geminiApiKey,
    openai: settings.openaiApiKey,
    azure: settings.azureSpeechKey,
    elevenlabs: settings.elevenlabsApiKey,
  };
  const needsListening = settings.translationSourceMode === 'live-audio' || !captionsPossible();
  return [
    settings.mtProvider,
    ...(needsListening ? [settings.asrProvider] : []),
    ...(settings.outputMode !== 'subtitles' ? [settings.ttsProvider] : []),
  ].some((provider) => provider !== 'local' && !keys[provider]?.trim());
}

function captionsPossible(): boolean {
  return isYouTubeUrl(currentTab?.url);
}

/** Pages where the browser lets no extension listen, such as its own settings and the store. */
function isProtectedPage(url: string | undefined): boolean {
  return (
    url !== undefined &&
    (!/^(https?|file):/.test(url) ||
      /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(url))
  );
}

function renderTexts(t: Translations): void {
  document.documentElement.lang = settings.uiLanguage;
  document.documentElement.dir = getDirection(settings.uiLanguage);
  applyTypographySettings(settings);

  byId('title').textContent = t.appName;
  byId('ui-lang').textContent = settings.uiLanguage === 'fa' ? 'English' : 'فارسی';
  byId('ui-lang').lang = settings.uiLanguage === 'fa' ? 'en' : 'fa';
  byId('open-settings').textContent = t.quick.settings;
  byId('label-source').textContent = t.quick.sourceLanguage;
  byId('label-target').textContent = t.targetLanguage;
  byId('label-dub-volume').textContent = t.quick.dubVolume;
  byId('label-original-volume').textContent = t.quick.originalVolume;
  byId('modes').setAttribute('aria-label', t.quick.outputLabel);

  fillLanguages('source-lang', SOURCE_LANGUAGE_LIST, settings.sourceLang, t);
  fillLanguages('target-lang', TARGET_LANGUAGE_LIST, settings.targetLang, t);
}

function fillLanguages(
  id: string,
  codes: readonly LanguageCode[],
  selected: LanguageCode,
  t: Translations
): void {
  const select = byId<HTMLSelectElement>(id);
  if (select.dataset.uiLanguage !== settings.uiLanguage) {
    select.dataset.uiLanguage = settings.uiLanguage;
    select.replaceChildren(...codes.map((code) => new Option(t.langNames[code], code)));
  }
  select.value = selected;
}

function renderVolume(name: 'dub-volume' | 'original-volume', value: number): void {
  const percent = Math.round(value * 100);
  const input = byId<HTMLInputElement>(name);
  if (document.activeElement !== input) input.value = String(percent);
  byId(`value-${name}`).textContent = `${percent.toLocaleString(settings.uiLanguage)}${
    settings.uiLanguage === 'fa' ? '٪' : '%'
  }`;
}

function render(): void {
  const t = getTranslations(settings.uiLanguage);
  renderTexts(t);

  for (const label of document.querySelectorAll<HTMLLabelElement>('#modes label')) {
    const input = label.querySelector('input') as HTMLInputElement;
    input.checked = input.value === settings.outputMode;
    (label.querySelector('span') as HTMLSpanElement).textContent =
      t.quick.modes[input.value as OutputMode];
  }

  byId('row-dub-volume').hidden = settings.outputMode === 'subtitles';
  renderVolume('dub-volume', settings.dubVolume);
  renderVolume('original-volume', settings.originalVolume);

  const running = Boolean(state?.isRunning);
  const working = running || Boolean(state?.isDownloading);
  const toggle = byId<HTMLButtonElement>('toggle');
  toggle.textContent = working
    ? t.quick.stop
    : settings.outputMode === 'subtitles'
      ? t.quick.startSubtitles
      : t.quick.start;
  toggle.classList.toggle('running', working);
  toggle.disabled = busy || state === null;

  byId('status-text').textContent = getStatusText(t);

  const percent = state?.isDownloading ? getDownloadPercent(state.models) : null;
  const download = byId<HTMLProgressElement>('download');
  download.hidden = percent === null;
  download.value = percent ?? 0;

  const problem = startError ?? (state?.status === 'error' ? state.lastError : null);
  byId('problem').hidden = !problem;
  byId('status').hidden = Boolean(problem);
  byId('problem-text').textContent = t.stepHeadlines.error;
  byId('problem-detail').textContent = problem;

  const update = byId('update');
  update.hidden = !release?.updateAvailable || Boolean(problem);
  update.textContent = `${t.updateAvailablePrefix} v${release?.latestVersion ?? ''}`;
}

function getStatusText(t: Translations): string {
  if (state?.isRunning && currentTab?.id !== undefined && state.activeTabId !== currentTab.id) {
    return t.quick.otherTab;
  }
  if (state && !state.isRunning && !state.isDownloading) {
    if (isProtectedPage(currentTab?.url)) return t.quick.openVideoFirst;
    if (hasMissingKey()) return t.quick.needsKey;
    const needsListening =
      settings.translationSourceMode === 'live-audio' || !captionsPossible();
    const { missingMB } = getMissingModels(settings, state.storage, needsListening);
    if (state.storage && missingMB > 0) {
      return t.quick.firstDownload.replace(
        '{size}',
        missingMB.toLocaleString(settings.uiLanguage, { useGrouping: false })
      );
    }
  }
  return describeStatus(state, t, settings.uiLanguage);
}

async function toggleDub(): Promise<void> {
  startError = null;
  if (state?.isRunning || state?.isDownloading) {
    if (state.isDownloading) await send({ type: 'AVADUB_CANCEL_DOWNLOAD' });
    await send({ type: 'AVADUB_STOP' });
    return;
  }

  const t = getTranslations(settings.uiLanguage);
  if (currentTab?.id === undefined) {
    startError = t.errorNoActiveTab;
    return;
  }
  if (isProtectedPage(currentTab.url)) {
    startError = t.errorProtectedTab;
    return;
  }
  const res = await send<{ ok?: boolean; error?: string }>({
    type: 'AVADUB_START_TAB',
    tabId: currentTab.id,
    settings,
  });
  if (!res?.ok) startError = res?.error || t.stepHeadlines.error;
}

function bindVolume(id: string, field: 'dubVolume' | 'originalVolume'): void {
  let timer: number | undefined;
  byId<HTMLInputElement>(id).addEventListener('input', (event) => {
    const value = Number((event.target as HTMLInputElement).value) / 100;
    settings = { ...settings, [field]: value };
    render();
    window.clearTimeout(timer);
    timer = window.setTimeout(() => updateSettings({ [field]: value }), SLIDER_SAVE_DELAY_MS);
  });
  // Saves at once on release, because the popup may close before the delay ends
  byId<HTMLInputElement>(id).addEventListener('change', (event) => {
    window.clearTimeout(timer);
    updateSettings({ [field]: Number((event.target as HTMLInputElement).value) / 100 });
  });
}

function bindEvents(): void {
  byId('ui-lang').addEventListener('click', () => {
    updateSettings({ uiLanguage: settings.uiLanguage === 'fa' ? 'en' : 'fa' });
  });
  const openSettings = () => {
    void chrome.runtime.openOptionsPage().then(() => window.close());
  };
  byId('open-settings').addEventListener('click', openSettings);
  byId('update').addEventListener('click', openSettings);

  byId<HTMLSelectElement>('source-lang').addEventListener('change', (event) => {
    updateSettings({ sourceLang: (event.target as HTMLSelectElement).value as LanguageCode });
  });
  byId<HTMLSelectElement>('target-lang').addEventListener('change', (event) => {
    const targetLang = (event.target as HTMLSelectElement).value as TargetLanguageCode;
    const { ttsModelId } = getPresetModelsForTier(settings.tier, targetLang);
    updateSettings({ targetLang, ttsModelId });
  });
  byId('modes').addEventListener('change', (event) => {
    const outputMode = (event.target as HTMLInputElement).value as OutputMode;
    updateSettings({
      outputMode,
      enableDubbing: outputMode !== 'subtitles',
      enableSubtitles: outputMode !== 'dub-only',
    });
  });
  bindVolume('dub-volume', 'dubVolume');
  bindVolume('original-volume', 'originalVolume');

  byId('toggle').addEventListener('click', () => {
    busy = true;
    render();
    void toggleDub()
      .catch((err: unknown) => {
        startError = err instanceof Error ? err.message : String(err);
      })
      .then(() => {
        busy = false;
        return syncState();
      });
  });

  chrome.runtime.onMessage.addListener((message: RuntimeMessage) => {
    if (message.type !== 'OFFSCREEN_STATE_EVENT' || !state) return;
    // Sound level changes several times a second and is not shown here
    if (Object.keys(message.state).every((key) => key === 'audioLevel')) return;
    state = {
      ...state,
      ...message.state,
      models: { ...state.models, ...message.state.models },
    };
    render();
  });
}

async function init(): Promise<void> {
  bindEvents();
  [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await syncState();
  await send({ type: 'AVADUB_INSPECT_STORAGE' });
  await syncState();

  // The browser can drop a pushed update, so ask again now and then while something runs
  window.setInterval(() => {
    if (state?.isRunning || state?.isDownloading) void syncState();
  }, FALLBACK_SYNC_MS);

  release = await checkLatestGitHubRelease(getAppVersion());
  render();
}

void init();
