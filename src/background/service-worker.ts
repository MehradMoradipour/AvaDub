import type { RuntimeMessage } from '../shared/messages';
import { isOwnPage } from '../shared/own-page';
import type { AutoResult } from '../shared/types';
import { stopDubbing } from './dub-session';
import { syncStateFromOffscreen } from './engine-page';
import { AUTO_RESULT_KEY, handleMessage, PAGE_MESSAGES } from './messages';
import { restoreSubtitles, sessionSubtitles } from './save-logs';
import { loadSettings } from './settings';
import { startingTabId, state, updateState } from './state';
import { registerUpdateNotifications } from './update-notifications';

registerUpdateNotifications();

let restorePromise: Promise<void> | null = null;

/**
 * The browser stops this worker after about 30 seconds without events and starts it
 * again for the next one, with empty variables. Every event waits for this restore first,
 * so a running dub keeps its tab, settings and subtitles.
 */
function whenRestored(): Promise<void> {
  restorePromise ??= (async () => {
    await loadSettings();
    await restoreSubtitles();
    const local = await chrome.storage.local.get(AUTO_RESULT_KEY);
    const result = (local[AUTO_RESULT_KEY] as AutoResult | undefined) ?? null;
    updateState({
      recentSubtitles: sessionSubtitles.slice(-8).reverse(),
      auto: { phase: result ? 'done' : 'idle', result },
    });
    await syncStateFromOffscreen();
  })().catch((err) => {
    console.warn('[AvaDub] Could not restore the session state', err);
  });
  return restorePromise;
}

chrome.tabs.onRemoved.addListener((closedTabId) => {
  void whenRestored().then(() => {
    if ((startingTabId ?? state.activeTabId) === closedTabId) {
      void stopDubbing();
    }
  });
});

// The API keys are in this storage. The browser lets the video page read it unless told otherwise
void chrome.storage.local
  .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  .catch((err) => console.warn('[AvaDub] Could not close the storage to web pages', err));

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  if (!isOwnPage(sender) && !PAGE_MESSAGES.has(message.type)) return false;
  void whenRestored().then(() => handleMessage(message, sender, sendResponse));
  // Only these senders wait for an answer
  return (
    message.type.startsWith('AVADUB_') ||
    message.type === 'OFFSCREEN_AUTO_DONE' ||
    message.type === 'CONTENT_REQUEST_STOP' ||
    message.type === 'CONTENT_UPDATE_SETTING_PATCH'
  );
});
