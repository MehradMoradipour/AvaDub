import { readDeviceMemory } from '../shared/device-memory';
import { checkPageChange, pickPageSettings } from '../shared/page-settings';
import { TRANSLATION_LOG_STORAGE_KEY, type TranslationLog } from '../shared/translation-log';
import type { RuntimeMessage, SubtitlePayload } from '../shared/types';
import { mergeAuto, pickSetup } from '../shared/types';
import { applySettings, resetSpeakerCount, startDubbing, stopDubbing } from './dub-session';
import {
  ensureOffscreenDocument,
  hasOffscreenDocument,
  syncStateFromOffscreen,
} from './engine-page';
import {
  saveSessionRecord,
  saveTranslationLog,
  sessionSubtitles,
  storeSubtitles,
} from './save-logs';
import { currentSettings, loadSettings, saveSettings } from './settings';
import { startingTabId, state, updateBadge, updateState } from './state';
import { notifyContentTab } from './video-tab';

/** Last result of Auto, kept over a restart of the browser. */
export const AUTO_RESULT_KEY = 'avadub_auto_result_v2';

/** What the video page may ask for. All other messages come from the pages of the extension. */
export const PAGE_MESSAGES = new Set<RuntimeMessage['type']>([
  'AVADUB_EXPORT_SUBTITLES',
  'CONTENT_REQUEST_STOP',
  'CONTENT_UPDATE_SETTING_PATCH',
  'CONTENT_VIDEO_SYNC',
  'CONTENT_VIDEO_TRANSCRIPT',
  'CONTENT_YT_CAPTION',
]);

/** The settings page opens in a tab, as a website does. Only the origin tells them apart. */
export function isOwnPage({ origin }: chrome.runtime.MessageSender): boolean {
  return origin === `chrome-extension://${chrome.runtime.id}`;
}

export function handleMessage(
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
          updateState({ hardware: res.hardware });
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
          updateState({ storage: res.storage });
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
          updateState({ storage: res.storage });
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
        await saveSettings(message.settings);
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
        updateState({
          isDownloading: false,
          status: state.isRunning ? state.status : 'idle',
          statusDetail: '',
        });
        sendResponse({ ok: true, state });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'AVADUB_START_TAB': {
      void startDubbing(message.tabId, message.settings)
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
        await saveSettings(message.settings);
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
        updateState({ logs: [] });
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
          updateState({ storage: res.storage });
        }
        sendResponse({ ok: true, storage: state.storage });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return;
    }
    case 'OFFSCREEN_STATE_EVENT': {
      updateState({
        ...message.state,
        auto: mergeAuto(state.auto, message.state.auto),
        models: message.state.models ? { ...state.models, ...message.state.models } : state.models,
      });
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
      const nextSubtitles: SubtitlePayload[] = [message.subtitle, ...state.recentSubtitles].slice(
        0,
        8
      );
      updateState({ recentSubtitles: nextSubtitles });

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
      if (state.isRunning && senderTabId !== undefined && senderTabId === state.activeTabId) {
        void chrome.runtime.sendMessage({
          type: 'OFFSCREEN_VIDEO_TRANSCRIPT',
          pack: message.pack,
        } satisfies RuntimeMessage);
      }
      return;
    }
    case 'CONTENT_VIDEO_SYNC': {
      const senderTabId = sender.tab?.id;
      if (state.isRunning && senderTabId !== undefined && senderTabId === state.activeTabId) {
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
