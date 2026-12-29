import type { RuntimeMessage } from '../shared/messages';
import { type ExtensionStateSnapshot, mergeAuto } from '../shared/types';
import { loadSettings } from './settings';
import { state, updateBadge, updateState } from './state';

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

/**
 * Syncs authoritative live state from the persistent Offscreen Document
 * in case the MV3 Service Worker woke up from idle sleep.
 */
export async function syncStateFromOffscreen(): Promise<void> {
  if (!(await hasOffscreenDocument())) {
    if (state.isRunning || state.isDownloading) {
      updateState({
        isRunning: false,
        isDownloading: false,
        activeTabId: null,
        status: 'idle',
        statusDetail: '',
      });
      updateBadge(false, false);
    }
    return;
  }

  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_GET_STATE',
    } satisfies RuntimeMessage)) as {
      ok?: boolean;
      state?: Partial<ExtensionStateSnapshot>;
    };
    if (res?.ok && res.state) {
      updateState({
        ...res.state,
        auto: mergeAuto(state.auto, res.state.auto),
        models: res.state.models ? { ...state.models, ...res.state.models } : state.models,
      });
      updateBadge(state.isRunning, state.isDownloading);
    }
  } catch {
    // Ignore transient wakeup race
  }
}
