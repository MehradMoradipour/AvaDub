import {
  SESSION_LOG_STORAGE_KEY,
  type SessionRecord,
  upsertSession,
} from '../shared/session-log';
import { isYouTubeUrl } from '../shared/transcript';
import type {
  AvaDubSettings,
  ExtensionStateSnapshot,
  RuntimeMessage,
  SubtitlePayload,
} from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';

const STORAGE_KEY = 'avadub_settings_v1';
const SUBTITLES_KEY = 'avadub_session_subtitles_v1';
const OFFSCREEN_PATH = 'offscreen.html';

let currentSettings: AvaDubSettings = { ...DEFAULT_SETTINGS };
let settingsLoaded = false;
let lastBadgeKey = '';
let sessionSubtitles: SubtitlePayload[] = [];
// A start can outlive a stop or even a second start on the same tab.
let captureGeneration = 0;
let startingTabId: number | null = null;

let state: ExtensionStateSnapshot = {
  isRunning: false,
  isDownloading: false,
  activeTabId: null,
  status: 'idle',
  statusDetail: '',
  lastError: null,
  hardware: null,
  storage: null,
  models: {
    asr: { stage: 'asr', modelId: '', status: 'idle', progress: 0 },
    mt: { stage: 'mt', modelId: '', status: 'idle', progress: 0 },
    tts: { stage: 'tts', modelId: '', status: 'idle', progress: 0 },
  },
  recentSubtitles: [],
  logs: [],
  telemetry: {
    step: 'idle',
    heardText: '',
    translatedText: '',
    lastAsrMs: 0,
    lastMtMs: 0,
    lastTtsMs: 0,
    modelsMemoryState: 'unloaded',
  },
  audioLevel: 0,
};

async function loadSettings(): Promise<AvaDubSettings> {
  if (settingsLoaded) return currentSettings;
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const raw = stored[STORAGE_KEY] as Partial<AvaDubSettings> | undefined;
  currentSettings = { ...DEFAULT_SETTINGS, ...(raw ?? {}) };
  // Migrate removed/experimental legacy non-MLC models back to verified local translators
  // (Preserve verified sharded WebLLM models such as Qwen2.5-*-Instruct-*-MLC!)
  const mtId = currentSettings.mtModelId;
  const isLegacyRemovedMt =
    mtId.startsWith('onnx-community/Qwen') ||
    mtId.startsWith('onnx-community/gemma') ||
    mtId.startsWith('ollama:') ||
    (mtId.startsWith('Qwen2.5-') && !mtId.includes('-MLC'));
  if (isLegacyRemovedMt) {
    currentSettings.mtModelId = 'Xenova/nllb-200-distilled-600M';
  }
  // Disable obsolete legacy DOM CC scraper (replaced by 45s Look-Ahead Transcript Engine)
  currentSettings.useYoutubeCaptions = false;
  settingsLoaded = true;
  return currentSettings;
}

async function saveSettings(patch: Partial<AvaDubSettings>): Promise<AvaDubSettings> {
  if (!settingsLoaded) await loadSettings();
  currentSettings = { ...currentSettings, ...patch };
  // Disable obsolete legacy DOM CC scraper (replaced by 45s Look-Ahead Transcript Engine)
  currentSettings.useYoutubeCaptions = false;
  await chrome.storage.local.set({ [STORAGE_KEY]: currentSettings });
  return currentSettings;
}

async function hasOffscreenDocument(): Promise<boolean> {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  return existingContexts.length > 0;
}

async function ensureOffscreenDocument(): Promise<void> {
  if (await hasOffscreenDocument()) {
    return;
  }

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [
      chrome.offscreen.Reason.USER_MEDIA,
      chrome.offscreen.Reason.AUDIO_PLAYBACK,
    ],
    justification:
      'Capture tab audio, run local WebGPU/WASM AI speech-to-text, translation, and neural dubbing.',
  });
}

/**
 * Syncs authoritative live state from the persistent Offscreen Document
 * in case the MV3 Service Worker woke up from idle sleep.
 */
async function syncStateFromOffscreen(): Promise<void> {
  if (!(await hasOffscreenDocument())) {
    if (state.isRunning || state.isDownloading) {
      state = {
        ...state,
        isRunning: false,
        isDownloading: false,
        activeTabId: null,
        status: 'idle',
        statusDetail: '',
      };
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
      state = {
        ...state,
        ...res.state,
        models: res.state.models
          ? { ...state.models, ...res.state.models }
          : state.models,
      };
      updateBadge(state.isRunning, state.isDownloading);
    }
  } catch {
    // Ignore transient wakeup race
  }
}

let restorePromise: Promise<void> | null = null;

/**
 * The browser stops this worker after about 30 seconds without events and starts it
 * again for the next one, with empty variables. Every event waits for this restore first,
 * so a running dub keeps its tab, settings and subtitles.
 */
function whenRestored(): Promise<void> {
  restorePromise ??= (async () => {
    await loadSettings();
    const stored = await chrome.storage.session.get(SUBTITLES_KEY);
    sessionSubtitles = (stored[SUBTITLES_KEY] as SubtitlePayload[] | undefined) ?? [];
    state = { ...state, recentSubtitles: sessionSubtitles.slice(-8).reverse() };
    await syncStateFromOffscreen();
  })().catch((err) => {
    console.warn('[AvaDub] Could not restore the session state', err);
  });
  return restorePromise;
}

function storeSubtitles(subtitles: SubtitlePayload[]): void {
  sessionSubtitles = subtitles;
  void chrome.storage.session.set({ [SUBTITLES_KEY]: subtitles });
}

let sessionLogWrite: Promise<void> = Promise.resolve();

function saveSessionRecord(record: SessionRecord): void {
  sessionLogWrite = sessionLogWrite
    .then(async () => {
      const stored = await chrome.storage.local.get(SESSION_LOG_STORAGE_KEY);
      const list = (stored[SESSION_LOG_STORAGE_KEY] as SessionRecord[] | undefined) ?? [];
      await chrome.storage.local.set({
        [SESSION_LOG_STORAGE_KEY]: upsertSession(list, record),
      });
    })
    .catch((err) => {
      console.warn('[AvaDub] Could not save the session record', err);
    });
}

async function notifyContentTab(tabId: number, msg: RuntimeMessage): Promise<void> {
  const generation = captureGeneration;
  try {
    await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    if (generation !== captureGeneration) return;
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      if (generation !== captureGeneration) return;
      await chrome.tabs.sendMessage(tabId, msg);
    } catch {
      // Ignore protected tabs
    }
  }
}

function updateBadge(isRunning: boolean, isDownloading = false): void {
  const text = isRunning ? 'LIVE' : isDownloading ? 'DL' : '';
  const color = isRunning ? '#10b981' : isDownloading ? '#0ea5e9' : '#64748b';
  const key = `${text}|${color}`;
  if (key === lastBadgeKey) return;
  lastBadgeKey = key;
  void chrome.action.setBadgeText({ text });
  void chrome.action.setBadgeBackgroundColor({ color });
}

function getTabStreamId(tabId: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError || !id) {
        reject(new Error(chrome.runtime.lastError?.message || 'Failed to capture tab audio'));
      } else {
        resolve(id);
      }
    });
  });
}

async function acquireCleanStreamId(tabId: number, generation: number): Promise<string | null> {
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

async function isYouTubeTab(tabId: number): Promise<boolean> {
  try {
    return isYouTubeUrl((await chrome.tabs.get(tabId)).url);
  } catch {
    return false;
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

  state = {
    ...state,
    isRunning: true,
    activeTabId: tabId,
    status: 'starting',
    statusDetail: '',
    lastError: null,
    recentSubtitles: [],
  };
  updateBadge(true, false);

  await notifyContentTab(tabId, {
    type: 'CONTENT_SHOW_STATUS',
    status: 'starting',
    detail: '',
    isRunning: true,
  });

  // Returns immediately once capture starts; model loading streams progress via OFFSCREEN_STATE_EVENT
  if (generation !== captureGeneration) return;
  const response = (await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_CAPTURE',
    streamId,
    tabId,
    settings: currentSettings,
    captionsPossible,
  } satisfies RuntimeMessage)) as { ok?: boolean; error?: string };

  if (generation !== captureGeneration) return;
  if (!response?.ok) {
    state = {
      ...state,
      isRunning: false,
      activeTabId: null,
      status: 'error',
      lastError: response?.error || 'Failed to start local AI pipeline',
    };
    updateBadge(false, false);
    await notifyContentTab(tabId, { type: 'CONTENT_CLEAR_SUBTITLE' });
    throw new Error(state.lastError ?? 'Start failed');
  }

  // Request YouTube transcript ONLY when user selected 'srt-lookahead' mode!
  if (currentSettings.translationSourceMode !== 'live-audio') {
    try {
      if (captionsPossible) {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['yt-bridge.js'],
          world: 'MAIN',
        });
      }
    } catch {
      // Ignore on non-YouTube or restricted tabs
    }

    if (generation !== captureGeneration) return;
    await notifyContentTab(tabId, {
      type: 'CONTENT_REQUEST_TRANSCRIPT',
      sourceLang: currentSettings.sourceLang,
    });
  }
}

async function stopDubbing(): Promise<void> {
  const generation = ++captureGeneration;
  const prevTab = startingTabId ?? state.activeTabId;
  startingTabId = null;
  state = {
    ...state,
    isRunning: false,
    activeTabId: null,
    status: 'idle',
    statusDetail: '',
    audioLevel: 0,
  };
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
}

chrome.tabs.onRemoved.addListener((closedTabId) => {
  void whenRestored().then(() => {
    if ((startingTabId ?? state.activeTabId) === closedTabId) {
      void stopDubbing();
    }
  });
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  void whenRestored().then(() => handleMessage(message, sender, sendResponse));
  // Only these senders wait for an answer
  return (
    message.type.startsWith('AVADUB_') ||
    message.type === 'CONTENT_REQUEST_STOP' ||
    message.type === 'CONTENT_UPDATE_SETTING_PATCH'
  );
});

function handleMessage(
  message: RuntimeMessage,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void
): void {
  switch (message.type) {
    case 'AVADUB_GET_STATE': {
      void (async () => {
        const settings = await loadSettings();
        await syncStateFromOffscreen();
        sendResponse({ ok: true, state, settings });
      })();
      return;
    }
    case 'AVADUB_DETECT_HARDWARE': {
      void (async () => {
        await ensureOffscreenDocument();
        const res = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_DETECT_HARDWARE',
        } satisfies RuntimeMessage);
        if (res?.hardware) {
          state = { ...state, hardware: res.hardware };
        }
        sendResponse({ ok: true, hardware: state.hardware });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'AVADUB_INSPECT_STORAGE': {
      void (async () => {
        await ensureOffscreenDocument();
        const res = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_INSPECT_STORAGE',
        } satisfies RuntimeMessage);
        if (res?.storage) {
          state = { ...state, storage: res.storage };
        }
        sendResponse({ ok: true, storage: state.storage });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'AVADUB_DELETE_MODEL': {
      void (async () => {
        await ensureOffscreenDocument();
        const res = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_DELETE_MODEL',
          modelId: message.modelId,
        } satisfies RuntimeMessage);
        if (res?.storage) {
          state = { ...state, storage: res.storage };
        }
        sendResponse({ ok: true, storage: state.storage });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'AVADUB_PRELOAD_TIER': {
      void (async () => {
        currentSettings = await saveSettings(message.settings);
        await ensureOffscreenDocument();
        const res = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_PRELOAD_TIER',
          tier: message.tier,
          settings: currentSettings,
        } satisfies RuntimeMessage);
        sendResponse(res ?? { ok: true });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'AVADUB_CANCEL_DOWNLOAD': {
      void (async () => {
        if (await hasOffscreenDocument()) {
          await chrome.runtime.sendMessage({
            type: 'OFFSCREEN_CANCEL_DOWNLOAD',
          } satisfies RuntimeMessage);
        }
        state = {
          ...state,
          isDownloading: false,
          status: state.isRunning ? state.status : 'idle',
          statusDetail: '',
        };
        sendResponse({ ok: true, state });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'AVADUB_START_TAB': {
      const generation = ++captureGeneration;
      startingTabId = message.tabId;
      void startTabDubbing(message.tabId, message.settings, generation)
        .finally(() => {
          if (generation === captureGeneration) startingTabId = null;
        })
        .then(() => sendResponse({ ok: true, state }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return;
    }
    case 'AVADUB_STOP':
    case 'CONTENT_REQUEST_STOP': {
      if (
        message.type === 'CONTENT_REQUEST_STOP' &&
        sender.tab?.id !== (startingTabId ?? state.activeTabId)
      ) {
        sendResponse({ ok: true, state });
        return;
      }
      void stopDubbing()
        .then(() => sendResponse({ ok: true, state }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'AVADUB_RUN_DEMO': {
      void (async () => {
        currentSettings = await saveSettings(message.settings);
        await ensureOffscreenDocument();
        const res = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_RUN_DEMO',
          settings: currentSettings,
        } satisfies RuntimeMessage);
        sendResponse(res ?? { ok: true });
      })().catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return;
    }
    case 'AVADUB_PREVIEW_VOICE': {
      void (async () => {
        await ensureOffscreenDocument();
        const res = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_PREVIEW_VOICE',
          voiceId: message.voiceId,
          targetLang: message.targetLang,
          rate: message.rate,
          volume: message.volume,
        } satisfies RuntimeMessage);
        sendResponse(res ?? { ok: true });
      })().catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return;
    }
    case 'AVADUB_EXPORT_SUBTITLES': {
      sendResponse({ ok: true, subtitles: sessionSubtitles });
      return;
    }
    case 'CONTENT_UPDATE_SETTING_PATCH':
    case 'AVADUB_UPDATE_SETTINGS': {
      void (async () => {
        currentSettings = await saveSettings(message.settings);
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
        if (state.activeTabId !== null) {
          await notifyContentTab(state.activeTabId, {
            type: 'CONTENT_UPDATE_SETTINGS',
            settings: currentSettings,
          });
        }
        sendResponse({ ok: true, settings: currentSettings });
      })();
      return;
    }
    case 'AVADUB_CLEAR_LOGS': {
      void (async () => {
        state = { ...state, logs: [] };
        if (await hasOffscreenDocument()) {
          await chrome.runtime.sendMessage({
            type: 'OFFSCREEN_CLEAR_LOGS',
          } satisfies RuntimeMessage);
        }
        sendResponse({ ok: true });
      })();
      return;
    }
    case 'AVADUB_CLEAR_CACHE': {
      void (async () => {
        await ensureOffscreenDocument();
        const res = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_CLEAR_CACHE',
        } satisfies RuntimeMessage);
        if (res?.storage) {
          state = { ...state, storage: res.storage };
        }
        sendResponse({ ok: true, storage: state.storage });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'OFFSCREEN_STATE_EVENT': {
      state = {
        ...state,
        ...message.state,
        models: message.state.models
          ? { ...state.models, ...message.state.models }
          : state.models,
      };
      updateBadge(state.isRunning, state.isDownloading);

      if (
        state.activeTabId !== null &&
        (message.state.status !== undefined || message.state.statusDetail !== undefined)
      ) {
        void notifyContentTab(state.activeTabId, {
          type: 'CONTENT_SHOW_STATUS',
          status: state.status,
          detail: state.statusDetail,
          isRunning: state.isRunning,
        });
      }
      return;
    }
    case 'OFFSCREEN_SESSION_RECORD': {
      saveSessionRecord(message.record);
      return;
    }
    case 'OFFSCREEN_VIDEO_CONTROL': {
      void notifyContentTab(message.tabId, {
        type: 'CONTENT_VIDEO_CONTROL',
        action: message.action,
      });
      return;
    }
    case 'OFFSCREEN_SUBTITLE_EVENT': {
      if (message.tabId !== (startingTabId ?? state.activeTabId)) return;
      storeSubtitles([...sessionSubtitles, message.subtitle].slice(-500));
      const nextSubtitles: SubtitlePayload[] = [
        message.subtitle,
        ...state.recentSubtitles,
      ].slice(0, 8);
      state = { ...state, recentSubtitles: nextSubtitles };

      if (currentSettings.enableSubtitles) {
        void notifyContentTab(message.tabId, {
          type: 'CONTENT_SHOW_SUBTITLE',
          subtitle: message.subtitle,
          settings: currentSettings,
        });
      }
      return;
    }
    case 'CONTENT_VIDEO_TRANSCRIPT': {
      const senderTabId = sender.tab?.id;
      if (
        state.isRunning &&
        senderTabId !== undefined &&
        senderTabId === state.activeTabId
      ) {
        void chrome.runtime.sendMessage({
          type: 'OFFSCREEN_VIDEO_TRANSCRIPT',
          pack: message.pack,
        } satisfies RuntimeMessage);
      }
      return;
    }
    case 'CONTENT_VIDEO_SYNC': {
      const senderTabId = sender.tab?.id;
      if (
        state.isRunning &&
        senderTabId !== undefined &&
        senderTabId === state.activeTabId
      ) {
        void chrome.runtime.sendMessage({
          type: 'OFFSCREEN_VIDEO_SYNC',
          sync: message.sync,
        } satisfies RuntimeMessage);
      }
      return;
    }
    case 'CONTENT_YT_CAPTION': {
      const senderTabId = sender.tab?.id;
      if (
        state.isRunning &&
        currentSettings.useYoutubeCaptions &&
        senderTabId !== undefined &&
        senderTabId === state.activeTabId
      ) {
        void chrome.runtime.sendMessage({
          type: 'OFFSCREEN_YT_CAPTION',
          text: message.text,
        } satisfies RuntimeMessage);
      }
      return;
    }
    default:
      return;
  }
}
