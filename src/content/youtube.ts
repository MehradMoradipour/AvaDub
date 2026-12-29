import {
  extractVideoGlossary,
  mergeIntoFullSentences,
  parseYoutubeJson3,
} from '../shared/captions/transcript';
import {
  bindPrimaryVideoSync,
  emitVideoSync,
  getCurrentVideoId,
  getPrimaryVideo,
  isSessionActiveOnTab,
  safeSendMessage,
} from './video';

const YT_HIDE_NATIVE_CC_STYLE_ID = 'avadub-hide-yt-cc';

let preferredSourceLang = 'en';
let lastVideoIdSent = '';

export function setSourceLang(lang: string | undefined): void {
  preferredSourceLang = lang || 'en';
}

/** Only a change to another video counts as the next one. */
export function rememberVideo(): void {
  lastVideoIdSent = getCurrentVideoId();
}

export function setNativeYouTubeCaptionsHidden(hidden: boolean): void {
  if (!location.hostname.includes('youtube.com')) return;
  let styleEl = document.getElementById(YT_HIDE_NATIVE_CC_STYLE_ID);
  if (hidden) {
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = YT_HIDE_NATIVE_CC_STYLE_ID;
      styleEl.textContent =
        '.ytp-caption-window-container { opacity: 0 !important; pointer-events: none !important; }';
      document.head?.appendChild(styleEl);
    }
  } else {
    styleEl?.remove();
  }
}

export function requestYouTubeTranscript(): void {
  if (!location.hostname.includes('youtube.com')) return;
  setNativeYouTubeCaptionsHidden(true);
  window.postMessage(
    { source: 'avadub-content', type: 'REQUEST_TRANSCRIPT', lang: preferredSourceLang },
    '*'
  );
}

export function startYouTubeBridgeListeners(): void {
  if (!location.hostname.includes('youtube.com')) return;

  window.addEventListener('message', (event: MessageEvent) => {
    if (
      event.source !== window ||
      !event.data ||
      event.data.source !== 'avadub-yt-bridge' ||
      event.data.type !== 'TIMEDTEXT_CAPTURED'
    ) {
      return;
    }

    const activeVid = getCurrentVideoId();
    const capturedVid = String(event.data.videoId || '');
    // Ignore pre-roll ad captions whose videoId doesn't match the current watch URL!
    if (activeVid && capturedVid && capturedVid !== activeVid) return;

    const lang = String(event.data.lang || 'en').toLowerCase();
    // Ignore wrong regional track (e.g. 'de' on an English video) while yt-bridge switches to 'en'
    if (preferredSourceLang !== 'auto' && !lang.startsWith(preferredSourceLang.toLowerCase())) {
      return;
    }

    const rawEvents = parseYoutubeJson3(String(event.data.rawJson || ''));
    const cues = mergeIntoFullSentences(rawEvents);
    if (cues.length === 0) return;

    const title = String(event.data.title || document.title).trim();
    const glossary = extractVideoGlossary(title, cues);

    safeSendMessage({
      type: 'CONTENT_VIDEO_TRANSCRIPT',
      pack: {
        videoId: activeVid || capturedVid,
        title,
        lang,
        glossary,
        cues,
      },
    });
  });

  // Handle YouTube Single-Page-App navigation to the next video cleanly
  window.addEventListener('yt-navigate-finish', () => {
    const nextVid = getCurrentVideoId();
    if (nextVid && nextVid !== lastVideoIdSent) {
      lastVideoIdSent = nextVid;
      if (isSessionActiveOnTab) {
        const video = getPrimaryVideo();
        if (video) emitVideoSync(video, 'navigate');
        window.setTimeout(() => {
          bindPrimaryVideoSync();
          requestYouTubeTranscript();
        }, 700);
      }
    }
  });
}
