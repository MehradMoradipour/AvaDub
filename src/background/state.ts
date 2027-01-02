import { NO_COMPARISON } from '../shared/logs/translation-log';
import type { ExtensionStateSnapshot } from '../shared/types';

/** What the pages show about the dub. */
export let state: ExtensionStateSnapshot = {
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

export function updateState(change: Partial<ExtensionStateSnapshot>): void {
  state = { ...state, ...change };
}

// A start can outlive a stop or even a second start on the same tab.
export let captureGeneration = 0;
export let startingTabId: number | null = null;

/** Every start and every stop gets a new number, so the older one knows that it is over. */
export function beginGeneration(tabId: number | null): number {
  startingTabId = tabId;
  return ++captureGeneration;
}

export function endStart(generation: number): void {
  if (generation === captureGeneration) startingTabId = null;
}

/** A cold worker discovers the owner. After a local Start or Stop, it already knows it. */
export function isStaleCapture(snapshot: Partial<ExtensionStateSnapshot>): boolean {
  if (captureGeneration === 0 || !snapshot.isRunning) return false;
  return snapshot.activeTabId !== (startingTabId ?? state.activeTabId);
}

let lastBadgeKey = '';

export function updateBadge(isRunning: boolean, isDownloading = false): void {
  const text = isRunning ? 'LIVE' : isDownloading ? 'DL' : '';
  const color = isRunning ? '#10b981' : isDownloading ? '#0ea5e9' : '#64748b';
  const key = `${text}|${color}`;
  if (key === lastBadgeKey) return;
  lastBadgeKey = key;
  void chrome.action.setBadgeText({ text });
  void chrome.action.setBadgeBackgroundColor({ color });
}
