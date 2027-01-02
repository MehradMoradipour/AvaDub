import type { RuntimeMessage } from '../shared/messages';
import { type ExtensionStateSnapshot, mergeAuto } from '../shared/types';
import { loadSettings } from './settings';
import {
  beginGeneration,
  captureGeneration,
  isStaleCapture,
  startingTabId,
  state,
  updateBadge,
  updateState,
} from './state';
import { notifyContentTab } from './video-tab';

const OFFSCREEN_PATH = 'offscreen.html';

export async function hasOffscreenDocument(): Promise<boolean> {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  return existingContexts.length > 0;
}

let offscreenCreation: Promise<void> | null = null;

/** Several messages can need the document at once, and it only answers after it has loaded. */
export function ensureOffscreenDocument(): Promise<void> {
  offscreenCreation ??= createOffscreenDocument().finally(() => {
    offscreenCreation = null;
  });
  return offscreenCreation;
}

async function createOffscreenDocument(): Promise<void> {
  if (await hasOffscreenDocument()) {
    return;
  }

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [chrome.offscreen.Reason.USER_MEDIA, chrome.offscreen.Reason.AUDIO_PLAYBACK],
    justification:
      'Capture tab audio, run local WebGPU/WASM AI speech-to-text, translation, and neural dubbing.',
  });
  // It cannot read the storage itself, and it needs the added models from the start
  await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_UPDATE_SETTINGS',
    settings: await loadSettings(),
  } satisfies RuntimeMessage);
}

/** Either a snapshot or an event may be first to report an engine-side stop. */
export function applyEngineState(snapshot: Partial<ExtensionStateSnapshot>): boolean {
  if (isStaleCapture(snapshot)) return false;
  const previous = state.activeTabId;
  updateState({
    ...snapshot,
    auto: mergeAuto(state.auto, snapshot.auto),
    models: snapshot.models ? { ...state.models, ...snapshot.models } : state.models,
  });
  updateBadge(state.isRunning, state.isDownloading);
  if (previous !== null && startingTabId === null && !state.isRunning && state.activeTabId === null) {
    // Invalidate outstanding polls before clearing the old page, as an explicit Stop does.
    beginGeneration(null);
    void notifyContentTab(previous, { type: 'CONTENT_CLEAR_SUBTITLE' });
  }
  return true;
}

/**
 * Syncs authoritative live state from the persistent Offscreen Document
 * in case the MV3 Service Worker woke up from idle sleep.
 */
export async function syncStateFromOffscreen(endedTabId?: number): Promise<void> {
  const generation = captureGeneration;
  // Start owns the state while it replaces the previous stream and possibly the document.
  if (startingTabId !== null) return;
  try {
    const exists = await hasOffscreenDocument();
    if (generation !== captureGeneration) return;
    if (!exists) {
      // On a cold wake only the capture event still knows which tab has the overlay.
      const tabId = state.activeTabId ?? endedTabId;
      if (state.isRunning || state.isDownloading || tabId !== undefined) {
        beginGeneration(null);
        updateState({
          isRunning: false,
          isDownloading: false,
          activeTabId: null,
          status: 'idle',
          statusDetail: '',
          audioLevel: 0,
          telemetry: { ...state.telemetry, step: 'idle', modelsMemoryState: 'unloaded' },
        });
      }
      updateBadge(false, false);
      if (tabId !== undefined) await notifyContentTab(tabId, { type: 'CONTENT_CLEAR_SUBTITLE' });
      return;
    }

    const res = (await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_GET_STATE',
    } satisfies RuntimeMessage)) as {
      ok?: boolean;
      state?: Partial<ExtensionStateSnapshot>;
    };
    if (generation !== captureGeneration) return;
    if (res?.ok && res.state) applyEngineState(res.state);
  } catch {
    // Ignore transient wakeup race
  }
}
