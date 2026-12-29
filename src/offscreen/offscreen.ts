import type { RuntimeMessage } from '../shared/messages';
import { isOwnPage } from '../shared/own-page';
import { Engine } from './engine';

const engine = new Engine();

// The tests reach the engine through this name
(globalThis as unknown as { __avadubEngine?: Engine }).__avadubEngine = engine;

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  // The video page has no business here, the background script passes on what it may ask
  if (!isOwnPage(sender)) return false;
  switch (message.type) {
    case 'OFFSCREEN_GET_STATE': {
      sendResponse({ ok: true, state: engine.report.getStateSnapshot() });
      return false;
    }
    case 'OFFSCREEN_DETECT_HARDWARE': {
      void engine.modelMemory
        .detectHardware()
        .then((hw) => sendResponse({ ok: true, hardware: hw }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_INSPECT_STORAGE': {
      void engine.modelMemory
        .inspectStorage()
        .then((storage) => sendResponse({ ok: true, storage }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_DELETE_MODEL': {
      void engine.modelMemory
        .deleteModel(message.modelId)
        .then((storage) => sendResponse({ ok: true, storage }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_PRELOAD_MODELS': {
      sendResponse({ ok: true, started: true });
      void engine.loader.downloadModels(message.settings).catch(() => {});
      return false;
    }
    case 'OFFSCREEN_CHECK_MODEL_LINK': {
      void engine.loader
        .checkModelLink(message.link)
        .then(sendResponse)
        .catch((err) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
        );
      return true;
    }
    case 'OFFSCREEN_COMPARE_MODELS': {
      sendResponse({ ok: true, started: true });
      void engine.modelComparison.compareModels(message.settings, message.log, message.modelIds);
      return false;
    }
    case 'OFFSCREEN_RUN_AUTO': {
      sendResponse({ ok: true, started: true });
      void engine.autoTest.runAuto(
        message.settings,
        message.before,
        message.memory,
        message.allowLargeDownload
      );
      return false;
    }
    case 'OFFSCREEN_START_CAPTURE': {
      void engine.session
        .startCapture(
          message.streamId,
          message.tabId,
          message.settings,
          message.captionsPossible,
          message.memory
        )
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }
    case 'OFFSCREEN_STOP_CAPTURE': {
      void engine.session
        .stopCapture()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_UPDATE_SETTINGS': {
      engine.session.updateSettings(message.settings);
      sendResponse({ ok: true });
      return false;
    }
    case 'OFFSCREEN_CLEAR_CACHE': {
      void engine.modelMemory
        .clearModelCache()
        .then((storage) => sendResponse({ ok: true, storage }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_CANCEL_DOWNLOAD': {
      void engine.loader
        .cancelDownload()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_CLEAR_LOGS': {
      engine.report.clearLogs();
      sendResponse({ ok: true });
      return false;
    }
    case 'OFFSCREEN_RUN_DEMO': {
      void engine.samples
        .runBuiltInDemo(message.settings)
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }
    case 'OFFSCREEN_PREVIEW_VOICE': {
      void engine.samples
        .previewVoice(message.voiceId, message.targetLang, message.rate, message.volume)
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }
    case 'OFFSCREEN_MERGE_SPEAKERS': {
      engine.voices.mergeSpeakers(message.speakers);
      sendResponse({ ok: true });
      return false;
    }
    case 'OFFSCREEN_VIDEO_TRANSCRIPT': {
      engine.player.handleVideoTranscript(message.pack);
      return false;
    }
    case 'OFFSCREEN_VIDEO_SYNC': {
      engine.player.handleVideoSync(message.sync, message.memory);
      return false;
    }
    case 'OFFSCREEN_YT_CAPTION': {
      void engine.liveDub.handleYoutubeCaption(message.text);
      return false;
    }
    default:
      return false;
  }
});
