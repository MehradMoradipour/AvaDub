import { getTranslations } from '../shared/i18n';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../shared/settings';
import {
  checkLatestGitHubRelease,
  compareSemver,
  LAST_ALERT_KEY,
  updateAlertsEnabled,
} from '../shared/update-checker';
import { getAppVersion } from '../shared/version';

const UPDATE_ID = 'avadub-release';

async function notifyIfNewer(): Promise<void> {
  if (!chrome.notifications || !(await updateAlertsEnabled())) return;
  const allowed = await new Promise<boolean>((resolve) => {
    chrome.notifications.getPermissionLevel((level) => resolve(!chrome.runtime.lastError && level === 'granted'));
  });
  if (!allowed) return;
  // A startup check must see releases published after the last popup check.
  const release = await checkLatestGitHubRelease(getAppVersion(), true);
  if (!release?.updateAvailable) return;
  const { latestVersion } = release;
  const saved = await chrome.storage.local.get([LAST_ALERT_KEY, SETTINGS_STORAGE_KEY]);
  const last = saved[LAST_ALERT_KEY];
  if (typeof last === 'string' && compareSemver(latestVersion, last) <= 0) return;
  if (!(await updateAlertsEnabled())) return; // the user may have opted out during fetch

  const lang = saved[SETTINGS_STORAGE_KEY]?.uiLanguage ?? DEFAULT_SETTINGS.uiLanguage;
  const t = getTranslations(lang);
  const shown = await new Promise<boolean>((resolve) => chrome.notifications.create(UPDATE_ID, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title: t.appName,
    message: t.settings.openUpdate.replace('{version}', latestVersion),
    silent: true,
  }, (id) => resolve(!chrome.runtime.lastError && id === UPDATE_ID)));
  if (shown) await chrome.storage.local.set({ [LAST_ALERT_KEY]: latestVersion });
}

/** Register synchronously so Chrome can wake a stopped MV3 worker for a click. */
export function registerUpdateNotifications(): void {
  chrome.runtime.onStartup?.addListener(() =>
    notifyIfNewer().catch(() => {
      // Permission revocation, storage failures and OS restrictions must not interrupt startup.
    })
  );
  chrome.notifications?.onClicked.addListener((id) => {
    if (id !== UPDATE_ID) return;
    chrome.notifications.clear(id, () => void chrome.runtime.lastError);
    const url = chrome.runtime.getURL('popup.html?page=settings#help');
    void chrome.tabs.create({ url }).catch(() => {});
  });
}
