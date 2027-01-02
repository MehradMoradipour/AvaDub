import type { RuntimeMessage } from '../shared/messages';
import { SubtitleOverlay } from './subtitle-box';
import {
  bindPrimaryVideoSync,
  controlActiveVideo,
  emitVideoSync,
  getPrimaryVideo,
  setSessionActive,
  startVideoSyncPoller,
  stopVideoSyncPoller,
} from './video';
import {
  rememberVideo,
  requestYouTubeTranscript,
  setNativeYouTubeCaptionsHidden,
  setSourceLang,
  startYouTubeBridgeListeners,
} from './youtube';

// A burst of messages can request another injection before the first one finishes.
const context = globalThis as typeof globalThis & { __avadubOverlayInstalled?: boolean };
if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage && !context.__avadubOverlayInstalled) {
  context.__avadubOverlayInstalled = true;
  const overlay = new SubtitleOverlay();
  chrome.runtime.onMessage.addListener((message: RuntimeMessage) => {
    if (message.type === 'CONTENT_SHOW_SUBTITLE') {
      overlay.show(message.subtitle, message.settings);
    } else if (message.type === 'CONTENT_SHOW_STATUS') {
      setSessionActive(message.isRunning);
      if (message.isRunning) {
        bindPrimaryVideoSync();
        startVideoSyncPoller();
      } else {
        stopVideoSyncPoller();
        setNativeYouTubeCaptionsHidden(false);
      }
      overlay.showStatus(message.status, message.detail, message.isRunning);
    } else if (message.type === 'CONTENT_REQUEST_TRANSCRIPT') {
      setSessionActive(true);
      setSourceLang(message.sourceLang);
      rememberVideo();
      bindPrimaryVideoSync();
      startVideoSyncPoller();
      const v = getPrimaryVideo();
      if (v) emitVideoSync(v, 'timeupdate');
      requestYouTubeTranscript();
    } else if (message.type === 'CONTENT_VIDEO_CONTROL') {
      controlActiveVideo(message.action);
    } else if (message.type === 'CONTENT_UPDATE_SETTINGS') {
      setSourceLang(message.settings.sourceLang);
      overlay.updateSettings(message.settings);
    } else if (message.type === 'CONTENT_CLEAR_SUBTITLE') {
      setSessionActive(false);
      stopVideoSyncPoller();
      setNativeYouTubeCaptionsHidden(false);
      controlActiveVideo('resume');
      overlay.clear();
    }
  });
  startYouTubeBridgeListeners();
}
