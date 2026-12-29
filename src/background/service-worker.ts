import { readDeviceMemory } from '../shared/device-memory';
import { checkPageChange, pickPageSettings } from '../shared/page-settings';
import {
  SESSION_LOG_STORAGE_KEY,
  type SessionRecord,
  upsertSession,
} from '../shared/session-log';
import {
  findModelOption,
  GEMINI_TEXT_MODEL_OPTIONS,
  GEMINI_TTS_MODEL_OPTIONS,
  getVoiceForLanguage,
  NLLB_MODEL_ID,
  OLD_MANA_VOICE,
  setCustomModels,
} from '../shared/tiers';
import { isYouTubeUrl } from '../shared/transcript';
import {
  getLogFileName,
  NO_COMPARISON,
  TRANSLATION_LOG_STORAGE_KEY,
  type TranslationLog,
} from '../shared/translation-log';
import type {
  AutoResult,
  AvaDubSettings,
  ExtensionStateSnapshot,
  RuntimeMessage,
  SubtitlePayload,
} from '../shared/types';
import { DEFAULT_SETTINGS, mergeAuto, pickSetup, SETTINGS_STORAGE_KEY } from '../shared/types';

/** Last result of Auto, kept over a restart of the browser. */
const AUTO_RESULT_KEY = 'avadub_auto_result_v2';
const SUBTITLES_KEY = 'avadub_session_subtitles_v1';
const OFFSCREEN_PATH = 'offscreen.html';
const OLD_DEFAULT_MT_MODEL_ID = NLLB_MODEL_ID;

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
  auto: { phase: 'idle', result: null },
  comparison: NO_COMPARISON,
  isMemoryLow: false,
  audioLevel: 0,
};

/** Settings from an older version can name models that are gone. */
function migrateSettings(stored: Partial<AvaDubSettings>): Partial<AvaDubSettings> {
  const migrated = { ...stored };
  // Before Auto existed, everyone had chosen the models by hand or kept the default
  if (stored.autoMode === undefined) {
    const keptDefaults =
      stored.mtModelId === OLD_DEFAULT_MT_MODEL_ID &&
      stored.asrModelId === DEFAULT_SETTINGS.asrModelId;
    migrated.autoMode = keptDefaults;
    if (keptDefaults) migrated.mtModelId = DEFAULT_SETTINGS.mtModelId;
  }
  setCustomModels(migrated.customModels ?? []);
  // Better Persian voices took the place of the first Mana voice, which was the standard then.
  // Who picks it again since Auto exists wants it.
  if (stored.autoMode === undefined) {
    if (stored.ttsModelId === OLD_MANA_VOICE) migrated.ttsModelId = DEFAULT_SETTINGS.ttsModelId;
    if (stored.femaleVoiceId === OLD_MANA_VOICE && stored.maleVoiceId === 'fa_IR-ganji-medium') {
      migrated.femaleVoiceId = DEFAULT_SETTINGS.femaleVoiceId;
      migrated.maleVoiceId = DEFAULT_SETTINGS.maleVoiceId;
    }
  }
  // Models that are no longer offered give way to the standard ones
  for (const name of ['asrModelId', 'mtModelId', 'maleVoiceId', 'femaleVoiceId'] as const) {
    if (!findModelOption(migrated[name] ?? '')) delete migrated[name];
  }
  if (migrated.ttsModelId && !findModelOption(migrated.ttsModelId)) {
    migrated.ttsModelId = getVoiceForLanguage(
      migrated.ttsModelId,
      migrated.targetLang ?? DEFAULT_SETTINGS.targetLang
    );
  }
  for (const [name, options] of [
    ['geminiModelId', GEMINI_TEXT_MODEL_OPTIONS],
    ['geminiTtsModelId', GEMINI_TTS_MODEL_OPTIONS],
  ] as const) {
    if (!options.some(({ id }) => id === migrated[name])) delete migrated[name];
  }
  // Google opens the old standard model only to accounts that used it before
  if (!stored.geminiApiKey?.trim() && stored.geminiModelId === 'gemini-2.5-flash-lite') {
    delete migrated.geminiModelId;
  }
  return migrated;
}

async function loadSettings(): Promise<AvaDubSettings> {
  if (settingsLoaded) return currentSettings;
  const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  const raw = stored[SETTINGS_STORAGE_KEY] as Partial<AvaDubSettings> | undefined;
  currentSettings = { ...DEFAULT_SETTINGS, ...(raw && migrateSettings(raw)) };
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
  await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: currentSettings });
  return currentSettings;
}

/** Saves changed settings and tells the running dub and the page about them. */
async function applySettings(patch: Partial<AvaDubSettings>): Promise<void> {
  const previous = await loadSettings();
  currentSettings = await saveSettings(patch);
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
async function resetSpeakerCount(): Promise<void> {
  if (currentSettings.speakerCount !== 'auto') await applySettings({ speakerCount: 'auto' });
}

async function hasOffscreenDocument(): Promise<boolean> {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  return existingContexts.length > 0;
}

let offscreenCreation: Promise<void> | null = null;

/** Several messages can need the document at once, and it only answers after it has loaded. */
function ensureOffscreenDocument(): Promise<void> {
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
    reasons: [
      chrome.offscreen.Reason.USER_MEDIA,
      chrome.offscreen.Reason.AUDIO_PLAYBACK,
    ],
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
        auto: mergeAuto(state.auto, res.state.auto),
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
    const local = await chrome.storage.local.get(AUTO_RESULT_KEY);
    const result = (local[AUTO_RESULT_KEY] as AutoResult | undefined) ?? null;
    state = {
      ...state,
      recentSubtitles: sessionSubtitles.slice(-8).reverse(),
      auto: { phase: result ? 'done' : 'idle', result },
    };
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

/** Keeps the last log for the model comparison and writes it to the download folder. */
async function saveTranslationLog(log: TranslationLog): Promise<void> {
  await chrome.storage.local.set({ [TRANSLATION_LOG_STORAGE_KEY]: log });
  // The settings page asks for this permission when developer mode is switched on
  if (!(await chrome.permissions.contains({ permissions: ['downloads'] }))) return;
  await chrome.downloads.download({
    url: `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(log, null, 2))}`,
    filename: getLogFileName(log),
    conflictAction: 'uniquify',
    saveAs: false,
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

  // The buttons on the video show and change these settings
  await notifyContentTab(tabId, {
    type: 'CONTENT_UPDATE_SETTINGS',
    settings: pickPageSettings(currentSettings),
  });
  await notifyContentTab(tabId, {
    type: 'CONTENT_SHOW_STATUS',
    status: 'starting',
    detail: '',
    isRunning: true,
  });

  // Returns immediately once capture starts; model loading streams progress via OFFSCREEN_STATE_EVENT
  const memory = await readDeviceMemory();
  if (generation !== captureGeneration) return;
  const response = (await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_CAPTURE',
    streamId,
    tabId,
    settings: currentSettings,
    captionsPossible,
    memory,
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

  await requestCaptions(tabId);
}

/** Asks the video page for its captions, unless the person wants the app to listen. */
async function requestCaptions(tabId: number): Promise<void> {
  if (currentSettings.translationSourceMode === 'live-audio') return;
  const generation = captureGeneration;
  if (await isYouTubeTab(tabId)) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['yt-bridge.js'],
        world: 'MAIN',
      });
    } catch {
      // Ignore restricted tabs
    }
  }
  if (generation !== captureGeneration) return;
  await notifyContentTab(tabId, {
    type: 'CONTENT_REQUEST_TRANSCRIPT',
    sourceLang: currentSettings.sourceLang,
  });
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
  await resetSpeakerCount();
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

/** What the video page may ask for. All other messages come from the pages of the extension. */
const PAGE_MESSAGES = new Set<RuntimeMessage['type']>([
  'AVADUB_EXPORT_SUBTITLES',
  'CONTENT_REQUEST_STOP',
  'CONTENT_UPDATE_SETTING_PATCH',
  'CONTENT_VIDEO_SYNC',
  'CONTENT_VIDEO_TRANSCRIPT',
  'CONTENT_YT_CAPTION',
]);

/** The settings page opens in a tab, as a website does. Only the origin tells them apart. */
function isOwnPage({ origin }: chrome.runtime.MessageSender): boolean {
  return origin === `chrome-extension://${chrome.runtime.id}`;
}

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
    case 'AVADUB_CHECK_MODEL_LINK': {
      void (async () => {
        await ensureOffscreenDocument();
        sendResponse(
          await chrome.runtime.sendMessage({
            type: 'OFFSCREEN_CHECK_MODEL_LINK',
            link: message.link,
          } satisfies RuntimeMessage)
        );
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'AVADUB_COMPARE_MODELS': {
      void (async () => {
        if (state.isRunning) throw new Error('Stop the dub before the comparison');
        const stored = await chrome.storage.local.get(TRANSLATION_LOG_STORAGE_KEY);
        const log = stored[TRANSLATION_LOG_STORAGE_KEY] as TranslationLog | undefined;
        if (!log) throw new Error('There is no translation log yet');
        await ensureOffscreenDocument();
        await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_COMPARE_MODELS',
          settings: currentSettings,
          log,
          modelIds: message.modelIds,
        } satisfies RuntimeMessage);
        sendResponse({ ok: true });
      })().catch((err) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
      );
      return;
    }
    case 'OFFSCREEN_TRANSLATION_LOG': {
      void saveTranslationLog(message.log).catch((err) => {
        console.warn('[AvaDub] Could not save the translation log', err);
      });
      return;
    }
    case 'AVADUB_RUN_AUTO': {
      void (async () => {
        if (state.isRunning) throw new Error('Stop the dub before the test');
        await ensureOffscreenDocument();
        await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_RUN_AUTO',
          settings: currentSettings,
          before: message.before ?? pickSetup(currentSettings),
          memory: await readDeviceMemory(),
          allowLargeDownload: Boolean(message.allowLargeDownload),
        } satisfies RuntimeMessage);
        sendResponse({ ok: true });
      })().catch((err) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
      );
      return;
    }
    case 'OFFSCREEN_AUTO_DONE': {
      void (async () => {
        await saveSettings(message.settings);
        await chrome.storage.local.set({ [AUTO_RESULT_KEY]: message.result });
        sendResponse({ ok: true });
      })();
      return;
    }
    case 'AVADUB_PRELOAD_MODELS': {
      void (async () => {
        currentSettings = await saveSettings(message.settings);
        await ensureOffscreenDocument();
        const res = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_PRELOAD_MODELS',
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
    case 'AVADUB_MERGE_SPEAKERS': {
      void (async () => {
        if (await hasOffscreenDocument()) {
          await chrome.runtime.sendMessage({
            type: 'OFFSCREEN_MERGE_SPEAKERS',
            speakers: message.speakers,
          } satisfies RuntimeMessage);
        }
        sendResponse({ ok: true });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'AVADUB_EXPORT_SUBTITLES': {
      sendResponse({ ok: true, subtitles: sessionSubtitles });
      return;
    }
    case 'CONTENT_UPDATE_SETTING_PATCH': {
      void applySettings(checkPageChange(message.settings)).then(() => sendResponse({ ok: true }));
      return;
    }
    case 'AVADUB_UPDATE_SETTINGS': {
      void (async () => {
        await applySettings(message.settings);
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
        auto: mergeAuto(state.auto, message.state.auto),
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

      // Without subtitles on the video, the lines still belong to the export and the recent lines
      if (currentSettings.enableSubtitles && currentSettings.outputMode !== 'dub-only') {
        void notifyContentTab(message.tabId, {
          type: 'CONTENT_SHOW_SUBTITLE',
          subtitle: message.subtitle,
          settings: pickPageSettings(currentSettings),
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
        void (async () => {
          const memory = message.sync.event === 'navigate' ? await readDeviceMemory() : undefined;
          await chrome.runtime.sendMessage({
            type: 'OFFSCREEN_VIDEO_SYNC',
            sync: message.sync,
            memory,
          } satisfies RuntimeMessage);
        })();
        if (message.sync.event === 'navigate') void resetSpeakerCount();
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
