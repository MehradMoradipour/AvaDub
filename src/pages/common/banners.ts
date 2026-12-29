/** Messages at the top of the popup and of the settings page: first setup and updates. */
import type { Translations } from '../../shared/i18n';
import { getMissingModels } from '../../shared/models/model-needs';
import {
  acknowledgeCurrentVersion,
  checkJustUpdated,
  checkLatestGitHubRelease,
  GITHUB_RELEASE_TAG_BASE,
  LAST_ALERT_KEY,
  type ReleaseUpdateInfo,
  triggerExtensionUpdate,
} from '../../shared/update-checker';
import { getAppVersion } from '../../shared/version';
import { run } from './page';
import { redraw, store } from './store';
import { byId, formatSize, isKeyMissing } from './ui';

const SETUP_CLOSED_KEY = 'avadub-setup-closed';
const UPDATE_CLOSED_KEY = 'avadub-update-closed';

let release: ReleaseUpdateInfo | null = null;
let wasUpdated = false;
let isUpdateDownloaded = false;

export function getRelease(): ReleaseUpdateInfo | null {
  return release;
}

export async function loadRelease(isForced = false): Promise<ReleaseUpdateInfo | null> {
  release = await checkLatestGitHubRelease(getAppVersion(), isForced);
  redraw();
  return release;
}

/** Starts the download of the new version and then shows what to do with the file. */
export async function installUpdate(): Promise<void> {
  if (!release) return;
  // Someone who closed the message before still needs to see the next step
  localStorage.removeItem(UPDATE_CLOSED_KEY);
  isUpdateDownloaded = (await triggerExtensionUpdate(release)) === 'zip-download';
  redraw();
}

function getSetupSize(needsListening: boolean): number {
  const { settings, state } = store;
  if (!state?.storage || state.isRunning || state.isDownloading) return 0;
  if (localStorage.getItem(SETUP_CLOSED_KEY) || isKeyMissing(needsListening)) return 0;
  return getMissingModels(settings, state.storage, needsListening, state.hardware).missingMB;
}

/** True while the setup message is there, so the page does not say the same again. */
export function isSetupShown(needsListening = true): boolean {
  return getSetupSize(needsListening) > 0;
}

export function renderBanners({ banners, settings: t }: Translations, needsListening = true): void {
  const setupMB = getSetupSize(needsListening);
  byId('setup-banner').hidden = setupMB === 0;
  byId('setup-text').textContent = banners.setupText.replace(
    '{size}',
    formatSize(setupMB * 1e6, store.settings.uiLanguage)
  );

  const version = getAppVersion();
  const latest = release?.updateAvailable ? release.latestVersion : null;
  const isOffered = latest !== null && localStorage.getItem(UPDATE_CLOSED_KEY) !== latest;
  byId('update-banner').hidden = !isOffered && !wasUpdated;
  byId('update-text').textContent = !isOffered
    ? banners.updated.replace('{version}', version)
    : isUpdateDownloaded
      ? t.updateSteps
      : banners.update.replace('{version}', latest);
  byId('update-now').hidden = !isOffered || isUpdateDownloaded;
  byId('update-extensions').hidden = !isOffered || !isUpdateDownloaded;
  byId<HTMLAnchorElement>('update-notes').href =
    `${GITHUB_RELEASE_TAG_BASE}${isOffered ? latest : version}`;
}

export function bindBanners(): void {
  const onClick = (id: string, action: () => unknown) =>
    byId(id).addEventListener('click', () => void action());

  onClick('setup-start', () => run({ type: 'AVADUB_PRELOAD_MODELS', settings: store.settings }));
  onClick('setup-close', () => {
    localStorage.setItem(SETUP_CLOSED_KEY, 'yes');
    redraw();
  });
  onClick('update-now', installUpdate);
  onClick('update-extensions', () => chrome.tabs.create({ url: 'chrome://extensions' }));
  onClick('update-close', () => {
    if (release?.updateAvailable) {
      localStorage.setItem(UPDATE_CLOSED_KEY, release.latestVersion);
      void chrome.storage.local.set({ [LAST_ALERT_KEY]: release.latestVersion }).catch(() => {});
    }
    wasUpdated = false;
    redraw();
  });
}

/** Looks for a new version, and tells once when this one is new. */
export async function loadBanners(): Promise<void> {
  const version = getAppVersion();
  wasUpdated = Boolean(await checkJustUpdated(version));
  if (wasUpdated) void acknowledgeCurrentVersion(version);
  await loadRelease();
}
