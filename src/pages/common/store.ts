import { readDeviceMemory } from '../../shared/device-memory';
import type { RuntimeMessage } from '../../shared/messages';
import { type AvaDubSettings, DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../../shared/settings';
import { type DeviceMemory, type ExtensionStateSnapshot, mergeAuto } from '../../shared/types';
import {
  isPersianLanguage,
  TARGET_LANGUAGE_LIST,
  type TargetLanguageCode,
} from '../../shared/languages';
import { getVoiceForLanguage, setCustomModels } from '../../shared/models/find-model';

const FALLBACK_SYNC_MS = 1500;
const RECENT_LINES = 8;

/** Settings and engine state as the popup and the settings page see them. */
export const store: {
  settings: AvaDubSettings;
  state: ExtensionStateSnapshot | null;
  memory: DeviceMemory | null;
} = {
  settings: { ...DEFAULT_SETTINGS },
  state: null,
  memory: null,
};

/** Settings that Auto decides. A choice by hand switches it off. */
const AUTO_FIELDS: Array<keyof AvaDubSettings> = [
  'asrProvider',
  'mtProvider',
  'ttsProvider',
  'asrModelId',
  'mtModelId',
];

let onChange: () => void = () => {};
let unsaved: Partial<AvaDubSettings> = {};
let saveTimer: number | undefined;

export function send<T>(message: RuntimeMessage): Promise<T | undefined> {
  return chrome.runtime.sendMessage(message) as Promise<T | undefined>;
}

export function redraw(): void {
  onChange();
}

export function isAutoRunning(): boolean {
  return ['checking', 'downloading', 'testing'].includes(store.state?.auto?.phase ?? 'idle');
}

/** What the person just typed wins over saved settings that are a moment older. */
function takeOver(saved: Partial<AvaDubSettings>): void {
  store.settings = { ...DEFAULT_SETTINGS, ...saved, ...unsaved };
  setCustomModels(store.settings.customModels);
}

export async function sync(): Promise<void> {
  const [res, memory] = await Promise.all([
    send<{ state?: ExtensionStateSnapshot; settings?: AvaDubSettings }>({
      type: 'AVADUB_GET_STATE',
    }),
    readDeviceMemory(),
  ]);
  store.memory = memory;
  if (res?.settings) takeOver(res.settings);
  if (res?.state) store.state = res.state;
  onChange();
}

/** Adds the settings that must change together with the given ones. */
export function completePatch(
  patch: Partial<AvaDubSettings>,
  current: AvaDubSettings
): Partial<AvaDubSettings> {
  const full = { ...patch };
  if (patch.outputMode) {
    full.enableDubbing = patch.outputMode !== 'subtitles';
    full.enableSubtitles = patch.outputMode !== 'dub-only';
  }
  if (patch.targetLang) {
    const ttsModelId = getVoiceForLanguage(current.ttsModelId, patch.targetLang);
    if (ttsModelId !== current.ttsModelId) full.ttsModelId = ttsModelId;
  }
  if (patch.autoMode === undefined && AUTO_FIELDS.some((field) => field in patch)) {
    full.autoMode = false;
  }
  if (patch.uiFontSize) {
    full.subtitleFontSize = { compact: 17, normal: 20, large: 26 }[patch.uiFontSize];
  }
  return full;
}

/** Shows a change at once and saves it, after a short delay while a control still moves. */
export function save(patch: Partial<AvaDubSettings>, delayMs = 0): void {
  const full = completePatch(patch, store.settings);
  store.settings = { ...store.settings, ...full };
  setCustomModels(store.settings.customModels);
  unsaved = { ...unsaved, ...full };
  window.clearTimeout(saveTimer);
  if (delayMs > 0) saveTimer = window.setTimeout(flush, delayMs);
  else flush();
  onChange();
}

/** Exchanges both languages. The dub speaks only a few, so the other side can need another one. */
export function swapLanguages(): void {
  const { sourceLang, targetLang } = store.settings;
  let newTarget: TargetLanguageCode =
    TARGET_LANGUAGE_LIST.find((language) => language === sourceLang) ?? 'en';
  if (newTarget === targetLang) newTarget = isPersianLanguage(targetLang) ? 'en' : 'fa';
  save({ sourceLang: targetLang, targetLang: newTarget });
}

function flush(): void {
  const sent = unsaved;
  void send<{ ok: boolean }>({ type: 'AVADUB_UPDATE_SETTINGS', settings: sent })
    .then((response) => {
      if (unsaved !== sent) return;
      unsaved = {};
      if (response?.ok === false) return sync();
    })
    .catch(() => {
      // The worker may have restarted. Keep any pending edit for the next save.
    });
}

/** Loads the state, then calls `render` after every change. */
export async function connect(render: () => void, renderSoundLevel?: () => void): Promise<void> {
  onChange = render;

  chrome.runtime.onMessage.addListener((message: RuntimeMessage) => {
    const { state } = store;
    if (!state) return;
    if (message.type === 'OFFSCREEN_STATE_EVENT') {
      store.state = {
        ...state,
        ...message.state,
        models: { ...state.models, ...message.state.models },
        auto: mergeAuto(state.auto, message.state.auto),
      };
      // The sound level changes several times a second, so it does not redraw the page
      const levelOnly = Object.keys(message.state).every((key) => key === 'audioLevel');
      if (levelOnly) renderSoundLevel?.();
      // Auto has just saved the models it chose
      else if (message.state.auto?.phase === 'done') void sync();
      else render();
    } else if (message.type === 'OFFSCREEN_SUBTITLE_EVENT') {
      const recentSubtitles = [message.subtitle, ...state.recentSubtitles].slice(0, RECENT_LINES);
      store.state = { ...state, recentSubtitles };
      render();
    }
  });

  // The buttons on the video and the other page change the same settings
  chrome.storage.onChanged.addListener((changes, area) => {
    const saved = changes[SETTINGS_STORAGE_KEY]?.newValue as AvaDubSettings | undefined;
    if (area !== 'local' || !saved) return;
    takeOver(saved);
    onChange();
  });

  // The browser can drop a pushed update, so ask again now and then while something runs
  window.setInterval(() => {
    const { state } = store;
    const isBusy = state?.isRunning || state?.isDownloading || state?.comparison?.phase === 'running';
    if (isBusy || isAutoRunning()) void sync();
  }, FALLBACK_SYNC_MS);

  await sync();
}
