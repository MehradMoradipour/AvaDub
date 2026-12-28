import { getTranslations, type Translations } from '../shared/i18n';
import { getMissingModels } from '../shared/model-needs';
import { describeStatus, getDownloadPercent } from '../shared/status-text';
import { SOURCE_LANGUAGE_LIST, TARGET_LANGUAGE_LIST } from '../shared/tiers';
import { isYouTubeUrl } from '../shared/transcript';
import { checkLatestGitHubRelease, type ReleaseUpdateInfo } from '../shared/update-checker';
import { getAppVersion } from '../shared/version';
import { connect, save, send, store, sync } from './store';
import {
  bindSettings,
  byId,
  fillSelect,
  formatSize,
  isKeyMissing,
  PANE_STORAGE_KEY,
  showSettings,
  translatePage,
} from './ui';

let currentTab: chrome.tabs.Tab | undefined;
let startError: string | null = null;
let busy = false;
let release: ReleaseUpdateInfo | null = null;

/** Pages where the browser lets no extension listen, such as its own settings and the store. */
function isProtectedPage(url: string | undefined): boolean {
  return (
    url !== undefined &&
    (!/^(https?|file):/.test(url) ||
      /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(url))
  );
}

/** Videos with captions do not need the listening model. */
function needsListening(): boolean {
  return store.settings.translationSourceMode === 'live-audio' || !isYouTubeUrl(currentTab?.url);
}

function render(): void {
  const { settings, state } = store;
  const t = getTranslations(settings.uiLanguage);
  const toOptions = (codes: Array<keyof Translations['langNames']>) =>
    codes.map((code) => ({ value: code, label: t.langNames[code] }));

  translatePage(t, settings.uiLanguage);
  byId('ui-lang').lang = settings.uiLanguage === 'fa' ? 'en' : 'fa';
  fillSelect(byId('source-lang'), toOptions(SOURCE_LANGUAGE_LIST), settings.sourceLang);
  fillSelect(byId('target-lang'), toOptions(TARGET_LANGUAGE_LIST), settings.targetLang);
  showSettings(settings);
  byId('row-dub-volume').hidden = settings.outputMode === 'subtitles';

  renderSpeakers(t);

  const working = Boolean(state?.isRunning || state?.isDownloading);
  const toggle = byId<HTMLButtonElement>('toggle');
  toggle.textContent = working
    ? t.quick.stop
    : settings.outputMode === 'subtitles'
      ? t.quick.startSubtitles
      : t.quick.start;
  toggle.classList.toggle('running', working);
  toggle.disabled = busy || state === null;

  const problem = startError ?? (state?.status === 'error' ? state.lastError : null);
  byId('problem').hidden = !problem;
  byId('problem-detail').textContent = problem;
  byId('status').hidden = Boolean(problem);
  byId('status-text').textContent = getStatusText(t);
  byId('open-keys').hidden = working || !isKeyMissing(needsListening());

  const percent = state?.isDownloading ? getDownloadPercent(state.models) : null;
  const download = byId<HTMLProgressElement>('download');
  download.hidden = percent === null;
  download.value = percent ?? 0;

  const update = byId('update');
  update.hidden = !release?.updateAvailable || Boolean(problem);
  update.textContent = t.quick.update.replace('{version}', release?.latestVersion ?? '');
}

/** Lets the person correct how many people speak, and join one person heard as two. */
function renderSpeakers({ quick }: Translations): void {
  const { settings, state } = store;
  byId('speakers').hidden = !settings.autoGenderVoice || settings.outputMode === 'subtitles';
  const speakers = state?.telemetry.speakers ?? [];
  const isHere = Boolean(state?.isRunning) && state?.activeTabId === currentTab?.id;
  const canMerge = isHere && speakers.length > 1;
  byId('same-person-row').hidden = !canMerge;

  const format = (number: number) => number.toLocaleString(settings.uiLanguage);
  const now = canMerge ? speakers.findIndex(({ isSpeaking }) => isSpeaking) + 1 : 0;
  byId('speaking-now').textContent =
    now > 0 ? quick.speakingNow.replace('{number}', format(now)) : '';
  if (!canMerge) return;

  const pairs = speakers.flatMap((a, i) =>
    speakers.slice(i + 1).map((b, j) => ({
      value: `${a.id} ${b.id}`,
      label: quick.speakerPair
        .replace('{first}', format(i + 1))
        .replace('{second}', format(i + j + 2)),
    }))
  );
  fillSelect(byId('same-person'), [{ value: '', label: quick.choose }, ...pairs], '');
}

function getStatusText(t: Translations): string {
  const { settings, state } = store;
  if (state?.isRunning && currentTab?.id !== undefined && state.activeTabId !== currentTab.id) {
    return t.quick.otherTab;
  }
  if (state && !state.isRunning && !state.isDownloading) {
    if (isKeyMissing(needsListening())) return t.quick.needsKey;
    if (isProtectedPage(currentTab?.url)) return t.quick.openVideoFirst;
    const { missingMB } = getMissingModels(settings, state.storage, needsListening());
    if (state.storage && missingMB > 0) {
      const size = formatSize(missingMB * 1e6, settings.uiLanguage);
      return t.quick.firstDownload.replace('{size}', size);
    }
  }
  return describeStatus(state, t, settings.uiLanguage);
}

async function toggleDub(): Promise<void> {
  const { settings, state } = store;
  startError = null;
  if (state?.isRunning || state?.isDownloading) {
    if (state.isDownloading) await send({ type: 'AVADUB_CANCEL_DOWNLOAD' });
    await send({ type: 'AVADUB_STOP' });
    return;
  }

  const { quick } = getTranslations(settings.uiLanguage);
  if (currentTab?.id === undefined) {
    startError = quick.noTab;
    return;
  }
  if (isProtectedPage(currentTab.url)) {
    startError = quick.protectedPage;
    return;
  }
  const res = await send<{ ok?: boolean; error?: string }>({
    type: 'AVADUB_START_TAB',
    tabId: currentTab.id,
    settings,
  });
  if (!res?.ok) startError = res?.error || quick.problem;
}

function openSettings(pane?: string): void {
  if (pane) localStorage.setItem(PANE_STORAGE_KEY, pane);
  void chrome.runtime.openOptionsPage().then(() => window.close());
}

function bindEvents(): void {
  bindSettings();
  byId('ui-lang').addEventListener('click', () => {
    save({ uiLanguage: store.settings.uiLanguage === 'fa' ? 'en' : 'fa' });
  });
  byId('open-settings').addEventListener('click', () => openSettings());
  byId('open-keys').addEventListener('click', () => openSettings('keys'));
  byId('update').addEventListener('click', () => openSettings('help'));

  byId<HTMLSelectElement>('same-person').addEventListener('change', ({ target }) => {
    const [first, second] = (target as HTMLSelectElement).value.split(' ').map(Number);
    if (first && second) {
      void send({ type: 'AVADUB_MERGE_SPEAKERS', speakers: [first, second] }).then(sync);
    }
  });

  byId('toggle').addEventListener('click', () => {
    busy = true;
    render();
    void toggleDub()
      .catch((err: unknown) => {
        startError = err instanceof Error ? err.message : String(err);
      })
      .then(() => {
        busy = false;
        return sync();
      });
  });
}

async function init(): Promise<void> {
  bindEvents();
  [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await connect(render);
  await send({ type: 'AVADUB_INSPECT_STORAGE' });
  await sync();
  release = await checkLatestGitHubRelease(getAppVersion());
  render();
}

void init();
