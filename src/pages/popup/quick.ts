import { isYouTubeUrl } from '../../shared/captions/transcript';
import { getTranslations, type Translations } from '../../shared/i18n';
import { getMissingModels } from '../../shared/models/model-needs';
import { SOURCE_LANGUAGE_LIST, TARGET_LANGUAGE_LIST } from '../../shared/models/tiers';
import { describeStatus, getDownloadPercent } from '../../shared/status-text';
import { bindBanners, isSetupShown, loadBanners, renderBanners } from '../common/banners';
import { bindLive, renderLive, renderSoundLevel } from '../common/live';
import { closeProblem, getPageError, reportProblem, run, showProblem } from '../common/page';
import { connect, save, send, store, swapLanguages, sync } from '../common/store';
import {
  bindSettings,
  byId,
  fillSelect,
  formatSize,
  isKeyMissing,
  PANE_STORAGE_KEY,
  showSettings,
  translatePage,
} from '../common/ui';

let currentTab: chrome.tabs.Tab | undefined;
let busy = false;
let isExamplePlaying = false;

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
  const example = byId<HTMLButtonElement>('play-example');
  example.hidden = working && !isExamplePlaying;
  example.disabled = isExamplePlaying;
  example.textContent = isExamplePlaying ? t.settings.playing : t.quick.example;

  renderBanners(t, needsListening());
  renderLive();

  const problem = getPageError() ?? (state?.status === 'error' ? state.lastError : null);
  byId('problem').hidden = !problem;
  byId('problem-detail').textContent = problem;
  byId('status').hidden = Boolean(problem);
  byId('status-text').textContent = getStatusText(t);
  byId('open-keys').hidden = working || !isKeyMissing(needsListening());

  const percent = state?.isDownloading ? getDownloadPercent(state.models) : null;
  const download = byId<HTMLProgressElement>('download');
  download.hidden = percent === null;
  download.value = percent ?? 0;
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
    const { missingMB } = getMissingModels(
      settings,
      state.storage,
      needsListening(),
      state.hardware
    );
    if (state.storage && missingMB > 0 && !isSetupShown(needsListening())) {
      const size = formatSize(missingMB * 1e6, settings.uiLanguage);
      return t.quick.firstDownload.replace('{size}', size);
    }
  }
  return describeStatus(state, t, settings.uiLanguage);
}

async function toggleDub(): Promise<void> {
  const { settings, state } = store;
  closeProblem();
  if (state?.isRunning || state?.isDownloading) {
    if (state.isDownloading) await send({ type: 'AVADUB_CANCEL_DOWNLOAD' });
    await send({ type: 'AVADUB_STOP' });
    return;
  }

  const { quick } = getTranslations(settings.uiLanguage);
  if (currentTab?.id === undefined) {
    showProblem(quick.noTab);
    return;
  }
  if (isProtectedPage(currentTab.url)) {
    showProblem(quick.protectedPage);
    return;
  }
  const res = await send<{ ok?: boolean; error?: string }>({
    type: 'AVADUB_START_TAB',
    tabId: currentTab.id,
    settings,
  });
  if (!res?.ok) showProblem(res?.error || quick.problem);
}

/** Speaks two sample lines with the current setup, without a video. */
async function playExample(): Promise<void> {
  isExamplePlaying = true;
  render();
  await run({ type: 'AVADUB_RUN_DEMO', settings: store.settings });
  isExamplePlaying = false;
  render();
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
  byId('open-models').addEventListener('click', () => openSettings('models'));
  byId('swap').addEventListener('click', swapLanguages);
  byId('report').addEventListener('click', reportProblem);
  byId('play-example').addEventListener('click', () => void playExample());
  // The popup opens with the parts that the person left open
  for (const id of ['options', 'live']) {
    const details = byId<HTMLDetailsElement>(id);
    const key = `avadub-popup-${id}`;
    details.open = localStorage.getItem(key) !== null;
    details.addEventListener('toggle', () => {
      if (details.open) localStorage.setItem(key, 'open');
      else localStorage.removeItem(key);
    });
  }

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
        showProblem(err instanceof Error ? err.message : String(err));
      })
      .then(() => {
        busy = false;
        return sync();
      });
  });
}

async function init(): Promise<void> {
  bindEvents();
  bindBanners();
  bindLive();
  [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await connect(render, renderSoundLevel);
  await send({
    type: store.state?.hardware ? 'AVADUB_INSPECT_STORAGE' : 'AVADUB_DETECT_HARDWARE',
  });
  await sync();
  await loadBanners();
}

void init();
