import type { RuntimeMessage } from '../shared/messages';
import { isOwnPage } from '../shared/own-page';
import type { AutoResult } from '../shared/types';
import { stopDubbing } from './dub-session';
import { syncStateFromOffscreen } from './engine-page';
import { AUTO_RESULT_KEY, handleMessage } from './messages';
import { restoreSubtitles, sessionSubtitles } from './save-logs';
import { loadSettings, restrictLocalStorage } from './settings';
import { captureGeneration, startingTabId, state, updateState } from './state';
import { registerUpdateNotifications } from './update-notifications';
import { isVideoMessage } from './video-messages';

// Restrict content-script access on wake. Settings writes and new injections require success.
void restrictLocalStorage();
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

// A paused video sends no more time updates, and there may be no open extension page.
chrome.tabCapture.onStatusChanged.addListener(({ tabId, status }) => {
  if (status !== 'stopped' && status !== 'error') return;
  const generation = captureGeneration;
  void whenRestored().then(() => {
    if (generation !== captureGeneration || startingTabId !== null) return;
    const coldWake = generation === 0 && state.activeTabId === null;
    if (!coldWake && state.activeTabId !== tabId) return;
    return syncStateFromOffscreen(tabId);
  });
});

chrome.tabs.onRemoved.addListener((closedTabId) => {
  void whenRestored().then(() => {
    if ((startingTabId ?? state.activeTabId) === closedTabId) {
      void stopDubbing();
    }
  });
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  if (typeof message?.type !== 'string') return false;
  const fromVideo = !isOwnPage(sender);
  if (fromVideo && !isVideoMessage(message, sender)) return false;
  void whenRestored().then(() => {
    // A previous tab can still have the overlay after a new session starts.
    if (fromVideo && sender.tab?.id !== (startingTabId ?? state.activeTabId)) {
      sendResponse({ ok: false });
      return;
    }
    handleMessage(message, sender, sendResponse);
  });
  // Only these senders wait for an answer
  return (
    message.type.startsWith('AVADUB_') ||
    message.type === 'OFFSCREEN_AUTO_DONE' ||
    message.type === 'CONTENT_REQUEST_STOP' ||
    message.type === 'CONTENT_UPDATE_SETTING_PATCH'
  );
});
