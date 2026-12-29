import {
  extractVideoGlossary,
  isYouTubeUrl,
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
let transcriptNonce: string | null = null;

export function setSourceLang(lang: string | undefined): void {
  preferredSourceLang = lang || 'en';
}

/** Only a change to another video counts as the next one. */
export function rememberVideo(): void {
  lastVideoIdSent = getCurrentVideoId();
}

export function setNativeYouTubeCaptionsHidden(hidden: boolean): void {
  if (!hidden) transcriptNonce = null;
  if (!isYouTubeUrl(location.href)) return;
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
  if (!isSessionActiveOnTab || !isYouTubeUrl(location.href)) return;
  // Correlate a single response. MAIN-world data remains untrusted.
  transcriptNonce = crypto.randomUUID();
  setNativeYouTubeCaptionsHidden(true);
  window.postMessage(
    { source: 'avadub-content', type: 'REQUEST_TRANSCRIPT', lang: preferredSourceLang, nonce: transcriptNonce },
    location.origin
  );
}

export function startYouTubeBridgeListeners(): void {
  if (!isYouTubeUrl(location.href)) return;

  window.addEventListener('message', (event: MessageEvent) => {
    if (
      !isSessionActiveOnTab || !transcriptNonce ||
      event.source !== window || event.origin !== location.origin ||
      !event.data ||
      event.data.nonce !== transcriptNonce ||
      event.data.source !== 'avadub-yt-bridge' ||
      event.data.type !== 'TIMEDTEXT_CAPTURED'
    ) {
      return;
    }

    const activeVid = getCurrentVideoId();
    const { videoId, rawJson, title: rawTitle, lang: rawLang } = event.data;
    if (videoId !== activeVid || typeof rawJson !== 'string' || rawJson.length > 8_000_000 ||
        typeof rawTitle !== 'string' || rawTitle.length > 4096 ||
        typeof rawLang !== 'string' || rawLang.length > 64 || !/^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(rawLang)) return;
    const lang = rawLang.toLowerCase();
    const preferred = preferredSourceLang === 'prs' ? 'fa' : preferredSourceLang;
    if (preferred !== 'auto' && lang.split('-')[0] !== preferred) return;
    const rawEvents = parseYoutubeJson3(rawJson);
    const cues = mergeIntoFullSentences(rawEvents);
    if (cues.length === 0) return;

    transcriptNonce = null;
    const title = (rawTitle || document.title).trim();
    const glossary = extractVideoGlossary(title, cues);

    safeSendMessage({
      type: 'CONTENT_VIDEO_TRANSCRIPT',
      pack: {
        videoId: activeVid,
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
      transcriptNonce = null;
      lastVideoIdSent = nextVid;
      if (isSessionActiveOnTab) {
        const video = getPrimaryVideo();
        if (video) emitVideoSync(video, 'navigate');
        window.setTimeout(() => {
          if (!isSessionActiveOnTab || getCurrentVideoId() !== nextVid) return;
          bindPrimaryVideoSync();
          requestYouTubeTranscript();
        }, 700);
      }
    }
  });
}
