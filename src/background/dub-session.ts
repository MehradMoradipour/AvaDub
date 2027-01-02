import { readDeviceMemory } from '../shared/device-memory';
import type { RuntimeMessage } from '../shared/messages';
import { pickPageSettings } from '../shared/page-settings';
import type { AvaDubSettings } from '../shared/settings';
import { ensureOffscreenDocument, hasOffscreenDocument } from './engine-page';
import { storeSubtitles } from './save-logs';
import { currentSettings, loadSettings, saveSettings } from './settings';
import {
  beginGeneration,
  captureGeneration,
  endStart,
  startingTabId,
  state,
  updateBadge,
  updateState,
} from './state';
import { getTabStreamId, isYouTubeTab, notifyContentTab, requestCaptions } from './video-tab';

async function acquireCleanStreamId(tabId: number, generation: number): Promise<string | null> {
  const previousTab = state.activeTabId;
  // Always stop any stale capture first so Chrome never throws "active stream"
  if (await hasOffscreenDocument()) {
    if (generation !== captureGeneration) return null;
    try {
      await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_STOP_CAPTURE',
      } satisfies RuntimeMessage);
    } catch {
      // Ignore
    }
  }

  // Starting on another tab can replace the old stream without an explicit Stop.
  if (previousTab !== null && previousTab !== tabId && generation === captureGeneration) {
    await notifyContentTab(previousTab, { type: 'CONTENT_CLEAR_SUBTITLE' });
  }
  if (generation !== captureGeneration) return null;
  try {
    return await getTabStreamId(tabId);
  } catch (err) {
    if (generation !== captureGeneration) return null;
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.toLowerCase().includes('active stream')) {
      throw err;
    }

    // Force-close offscreen document to guarantee Chrome releases the tabCapture lock, then retry
    if (await hasOffscreenDocument()) {
      if (generation !== captureGeneration) return null;
      await chrome.offscreen.closeDocument();
      await new Promise((r) => setTimeout(r, 150));
    }
    if (generation !== captureGeneration) return null;
    await ensureOffscreenDocument();
    if (generation !== captureGeneration) return null;
    return await getTabStreamId(tabId);
  }
}

async function startTabDubbing(
  tabId: number,
  settings: AvaDubSettings,
  generation: number
): Promise<void> {
  await saveSettings(settings);
  if (generation !== captureGeneration) return;
  await ensureOffscreenDocument();

  const streamId = await acquireCleanStreamId(tabId, generation);
  if (!streamId || generation !== captureGeneration) return;
  const captionsPossible = await isYouTubeTab(tabId);
  if (generation !== captureGeneration) return;
  storeSubtitles([]);

  updateState({
    isRunning: true,
    activeTabId: tabId,
    status: 'starting',
    statusDetail: '',
    lastError: null,
    recentSubtitles: [],
  });
  updateBadge(true, false);

  // The buttons on the video show and change these settings
  await notifyContentTab(tabId, {
    type: 'CONTENT_UPDATE_SETTINGS',
    settings: pickPageSettings(currentSettings),
  });
  if (generation !== captureGeneration) return;
  await notifyContentTab(tabId, {
    type: 'CONTENT_SHOW_STATUS',
    status: 'starting',
    detail: '',
    isRunning: true,
  });

  // Returns immediately once capture starts; model loading streams progress via OFFSCREEN_STATE_EVENT
  const memory = await readDeviceMemory();
  if (generation !== captureGeneration) return;
  const response: { ok?: boolean; error?: string } | undefined = await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_CAPTURE',
    streamId,
    tabId,
    settings: currentSettings,
    captionsPossible,
    memory,
  } satisfies RuntimeMessage).catch((err: unknown) => ({
    ok: false,
    error: err instanceof Error ? err.message : String(err),
  }));

  if (generation !== captureGeneration) return;
  if (!response?.ok) {
    const error = response?.error || 'Failed to start local AI pipeline';
    updateState({
      isRunning: false,
      activeTabId: null,
      status: 'error',
      statusDetail: '',
      audioLevel: 0,
      lastError: error,
    });
    updateBadge(false, state.isDownloading);
    await notifyContentTab(tabId, { type: 'CONTENT_CLEAR_SUBTITLE' });
    throw new Error(error);
  }

  await requestCaptions(tabId);
}

export async function startDubbing(tabId: number, settings: AvaDubSettings): Promise<void> {
  const generation = beginGeneration(tabId);
  try {
    await startTabDubbing(tabId, settings, generation);
  } catch (err) {
    // A newer start can close the hidden page under this one. Nobody waits for this one any more.
    if (generation === captureGeneration) throw err;
  } finally {
    endStart(generation);
  }
}

export async function stopDubbing(): Promise<void> {
  const prevTab = startingTabId ?? state.activeTabId;
  const generation = beginGeneration(null);
  updateState({
    isRunning: false,
    activeTabId: null,
    status: 'idle',
    statusDetail: '',
    audioLevel: 0,
  });
  updateBadge(false, state.isDownloading);

  if ((await hasOffscreenDocument()) && generation === captureGeneration) {
    try {
      await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_STOP_CAPTURE',
      } satisfies RuntimeMessage);
    } catch {
      // Ignore
    }
  }

  if (prevTab !== null && prevTab !== (startingTabId ?? state.activeTabId)) {
    await notifyContentTab(prevTab, { type: 'CONTENT_CLEAR_SUBTITLE' });
  }
  await resetSpeakerCount();
}

/** Saves changed settings and tells the running dub and the page about them. */
export async function applySettings(patch: Partial<AvaDubSettings>): Promise<void> {
  const previous = await loadSettings();
  await saveSettings(patch);
  if (await hasOffscreenDocument()) {
    try {
      await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_UPDATE_SETTINGS',
        settings: currentSettings,
      } satisfies RuntimeMessage);
    } catch {
      // Ignore
    }
  }
  if (state.activeTabId === null) return;
  await notifyContentTab(state.activeTabId, {
    type: 'CONTENT_UPDATE_SETTINGS',
    settings: pickPageSettings(currentSettings),
  });
  const { sourceLang, translationSourceMode } = currentSettings;
  if (
    sourceLang !== previous.sourceLang ||
    translationSourceMode !== previous.translationSourceMode
  ) {
    await requestCaptions(state.activeTabId);
  }
}

/** The number of speakers belongs to one video, so the next video starts with 'auto'. */
export async function resetSpeakerCount(): Promise<void> {
  if (currentSettings.speakerCount === 'auto') return;
  // Stopping capture and navigating must still work if storage is unavailable.
  try {
    await applySettings({ speakerCount: 'auto' });
  } catch {
    console.warn('[AvaDub] Could not reset the speaker count');
  }
}
