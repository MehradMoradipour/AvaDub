import {
  DEFAULT_SETTINGS,
  type AvaDubSettings,
  type ExtensionStateSnapshot,
  type RuntimeMessage,
} from '../shared/types';
import { getVoiceForLanguage, setCustomModels } from '../shared/tiers';

const FALLBACK_SYNC_MS = 1500;
const RECENT_LINES = 8;

/** Settings and engine state as the popup and the settings page see them. */
export const store: { settings: AvaDubSettings; state: ExtensionStateSnapshot | null } = {
  settings: { ...DEFAULT_SETTINGS },
  state: null,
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

export async function sync(): Promise<void> {
  const res = await send<{ state?: ExtensionStateSnapshot; settings?: AvaDubSettings }>({
    type: 'AVADUB_GET_STATE',
  });
  // What the person just typed wins over an answer that is a moment older
  if (res?.settings) {
    store.settings = { ...DEFAULT_SETTINGS, ...res.settings, ...unsaved };
    setCustomModels(store.settings.customModels);
  }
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

function flush(): void {
  const sent = unsaved;
  void send({ type: 'AVADUB_UPDATE_SETTINGS', settings: sent }).then(() => {
    if (unsaved === sent) unsaved = {};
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

  // The browser can drop a pushed update, so ask again now and then while something runs
  window.setInterval(() => {
    const { state } = store;
    const isBusy = state?.isRunning || state?.isDownloading || state?.comparison?.phase === 'running';
    if (isBusy || isAutoRunning()) void sync();
  }, FALLBACK_SYNC_MS);

  await sync();
}
