import type { PageSettings } from '../shared/page-settings';
import { detectTextDirection, isRtlLanguage } from '../shared/persian';
import { exportSubtitlesToSrt } from '../shared/subtitles-export';
import {
  extractVideoGlossary,
  mergeIntoFullSentences,
  parseYoutubeJson3,
} from '../shared/transcript';
import type {
  OutputMode,
  RuntimeMessage,
  SessionStatus,
  SubtitlePayload,
  VideoControlAction,
  VideoSyncPayload,
} from '../shared/types';

const HOST_ID = 'avadub-subtitle-overlay-host';
const POS_STORAGE_KEY = 'avadub_overlay_pos_v1';
const AUTO_HIDE_MS = 10000;

const OVERLAY_FONT_STACKS: Record<string, string> = {
  system: '"Vazirmatn", "Vazir", "Segoe UI", Tahoma, system-ui, sans-serif',
  vazirmatn: '"Vazirmatn", "Vazir", "Tahoma", system-ui, sans-serif',
  tahoma: 'Tahoma, "Segoe UI", Arial, sans-serif',
  inter: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

const OVERLAY_SIZE_PRESETS: Record<
  'compact' | 'normal' | 'large',
  { translatedPx: number; sourcePx: number; pillPx: number }
> = {
  compact: { translatedPx: 17, sourcePx: 11.5, pillPx: 11 },
  normal: { translatedPx: 20, sourcePx: 13, pillPx: 12 },
  large: { translatedPx: 26, sourcePx: 16, pillPx: 14 },
};

const STATUS_BADGE_TEXT: Record<SessionStatus, string> = {
  idle: '',
  starting: 'AvaDub • Starting...',
  downloading: 'AvaDub • Downloading...',
  listening: 'AvaDub • Listening',
  processing: 'AvaDub • Translating...',
  speaking: 'AvaDub • Dubbing',
  error: 'AvaDub • Error',
};

function triggerSrtDownload(subtitles: SubtitlePayload[], includeSource: boolean): void {
  const srt = exportSubtitlesToSrt(subtitles, includeSource);
  if (!srt) return;
  const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `avadub-subtitles-${new Date().toISOString().slice(0, 10)}.srt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

class SubtitleOverlay {
  private host: HTMLElement | null = null;
  private statusPill: HTMLDivElement | null = null;
  private statusDot: HTMLSpanElement | null = null;
  private statusText: HTMLSpanElement | null = null;
  private muteBtn: HTMLButtonElement | null = null;
  private ccBtn: HTMLButtonElement | null = null;
  private box: HTMLDivElement | null = null;
  private translatedEl: HTMLDivElement | null = null;
  private sourceEl: HTMLDivElement | null = null;
  private hideTimer: number | null = null;
  private currentSettings: Partial<PageSettings> = {
    enableDubbing: true,
    showSourceSubtitle: true,
    subtitleFontSize: 20,
  };
  private localSubtitles: SubtitlePayload[] = [];
  /** What the mute button brings back. */
  private modeBeforeMute: OutputMode = 'dub-and-subtitles';

  private sendSettingPatch(patch: Partial<PageSettings>): void {
    this.currentSettings = { ...this.currentSettings, ...patch };
    this.syncToolbarButtons();
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      void chrome.runtime.sendMessage({
        type: 'CONTENT_UPDATE_SETTING_PATCH',
        settings: patch,
      } satisfies RuntimeMessage);
    }
  }

  private syncToolbarButtons(): void {
    if (this.muteBtn) {
      const dubOn = this.currentSettings.enableDubbing !== false;
      this.muteBtn.textContent = dubOn ? '🔊' : '🔇';
      this.muteBtn.title = dubOn ? 'Mute dub voice' : 'Unmute dub voice';
      this.muteBtn.classList.toggle('off', !dubOn);
    }
    if (this.ccBtn) {
      const showSrc = this.currentSettings.showSourceSubtitle !== false;
      this.ccBtn.classList.toggle('off', !showSrc);
      this.ccBtn.title = showSrc ? 'Hide original text' : 'Show original text';
    }
    const sizePreset =
      OVERLAY_SIZE_PRESETS[this.currentSettings.uiFontSize || 'normal'] ||
      OVERLAY_SIZE_PRESETS.normal;
    const translatedPx = this.currentSettings.subtitleFontSize || sizePreset.translatedPx;
    if (this.translatedEl) {
      this.translatedEl.style.fontSize = `${translatedPx}px`;
    }
    if (this.sourceEl) {
      const scaledSource = Math.max(11, Math.round(translatedPx * 0.65));
      this.sourceEl.style.fontSize = `${scaledSource}px`;
    }
    if (this.statusPill) {
      this.statusPill.style.fontSize = `${sizePreset.pillPx}px`;
    }
    const fontStack =
      OVERLAY_FONT_STACKS[this.currentSettings.uiFontFamily || 'system'] ||
      OVERLAY_FONT_STACKS.system;
    if (this.box) this.box.style.fontFamily = fontStack;
    if (this.statusPill) this.statusPill.style.fontFamily = fontStack;
  }

  private restoreSavedPosition(host: HTMLElement): void {
    try {
      const raw = window.localStorage?.getItem(POS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { left?: number; top?: number };
      if (
        typeof parsed.left === 'number' &&
        typeof parsed.top === 'number' &&
        Number.isFinite(parsed.left) &&
        Number.isFinite(parsed.top)
      ) {
        const clampedLeft = Math.max(8, Math.min(window.innerWidth - 120, parsed.left));
        const clampedTop = Math.max(8, Math.min(window.innerHeight - 70, parsed.top));
        host.style.left = `${clampedLeft}px`;
        host.style.top = `${clampedTop}px`;
        host.style.bottom = 'auto';
        host.style.transform = 'none';
      }
    } catch {
      // Ignore storage restrictions
    }
  }

  private ensureMounted(): void {
    if (this.host && document.contains(this.host)) return;

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.position = 'fixed';
    host.style.left = '50%';
    host.style.bottom = '54px';
    host.style.transform = 'translateX(-50%)';
    host.style.zIndex = '2147483646';
    host.style.pointerEvents = 'none';
    host.style.display = 'flex';
    host.style.flexDirection = 'column';
    host.style.alignItems = 'center';
    host.style.gap = '8px';
    host.style.maxWidth = '84vw';
    this.restoreSavedPosition(host);

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .avadub-pill {
        display: none;
        align-items: center;
        gap: 6px;
        padding: 5px 10px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.86);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(148, 163, 184, 0.25);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
        color: #e2e8f0;
        font-family: "Vazirmatn", "Segoe UI", Tahoma, system-ui, sans-serif;
        font-size: 12px;
        font-weight: 600;
        pointer-events: auto;
        opacity: 0.78;
        transition: opacity 0.18s ease;
      }
      .avadub-pill:hover {
        opacity: 1;
      }
      .avadub-pill.visible {
        display: inline-flex;
      }
      .avadub-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #10b981;
        flex-shrink: 0;
      }
      .avadub-dot.downloading,
      .avadub-dot.starting,
      .avadub-dot.processing {
        background: #38bdf8;
      }
      .avadub-dot.error {
        background: #ef4444;
      }
      .avadub-status-text {
        margin-right: 2px;
      }
      .avadub-sep {
        width: 1px;
        height: 13px;
        background: rgba(148, 163, 184, 0.28);
      }
      .avadub-ctrl {
        border: none;
        background: rgba(255, 255, 255, 0.1);
        color: #f8fafc;
        border-radius: 999px;
        padding: 2px 7px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        font-family: inherit;
        transition: background 0.15s ease;
      }
      .avadub-ctrl:hover {
        background: rgba(255, 255, 255, 0.24);
      }
      .avadub-ctrl.off {
        opacity: 0.5;
      }
      .avadub-stop {
        border: none;
        background: rgba(239, 68, 68, 0.24);
        color: #fecaca;
        border-radius: 999px;
        padding: 2px 8px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        font-family: inherit;
      }
      .avadub-stop:hover {
        background: rgba(239, 68, 68, 0.48);
      }
      .avadub-box {
        display: none;
        flex-direction: column;
        gap: 4px;
        padding: 12px 20px;
        border-radius: 14px;
        background: rgba(15, 23, 42, 0.88);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(148, 163, 184, 0.28);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
        color: #f8fafc;
        cursor: grab;
        pointer-events: auto;
        touch-action: none;
        user-select: text;
        font-family: "Vazirmatn", "Vazir", "Segoe UI", Tahoma, system-ui, sans-serif;
      }
      @media (max-width: 600px) {
        .avadub-pill {
          flex-wrap: wrap;
          justify-content: center;
          max-width: 94vw;
          padding: 5px 8px;
        }
        .avadub-box {
          padding: 9px 13px;
          max-width: 94vw;
        }
      }
      .avadub-box.visible {
        display: flex;
      }
      .avadub-translated {
        font-size: 20px;
        font-weight: 600;
        line-height: 1.55;
        color: #ffffff;
        text-shadow: 0 1px 3px rgba(0, 0, 0, 0.55);
      }
      .avadub-source {
        font-size: 13px;
        line-height: 1.4;
        color: #cbd5e1;
        opacity: 0.9;
      }
    `;

    const statusPill = document.createElement('div');
    statusPill.className = 'avadub-pill';
    const statusDot = document.createElement('span');
    statusDot.className = 'avadub-dot';
    const statusText = document.createElement('span');
    statusText.className = 'avadub-status-text';

    const sep = document.createElement('span');
    sep.className = 'avadub-sep';

    const muteBtn = document.createElement('button');
    muteBtn.className = 'avadub-ctrl';
    muteBtn.type = 'button';
    muteBtn.textContent = '🔊';
    muteBtn.addEventListener('click', () => {
      const { enableDubbing, outputMode } = this.currentSettings;
      const isMuted = enableDubbing === false;
      if (!isMuted && outputMode) this.modeBeforeMute = outputMode;
      const nextMode = isMuted ? this.modeBeforeMute : 'subtitles';
      this.sendSettingPatch({
        enableDubbing: isMuted,
        enableSubtitles: nextMode !== 'dub-only',
        outputMode: nextMode,
      });
    });

    const fontDownBtn = document.createElement('button');
    fontDownBtn.className = 'avadub-ctrl';
    fontDownBtn.type = 'button';
    fontDownBtn.textContent = 'A-';
    fontDownBtn.title = 'Smaller subtitles';
    fontDownBtn.addEventListener('click', () => {
      const nextSize = Math.max(14, (this.currentSettings.subtitleFontSize ?? 20) - 2);
      this.sendSettingPatch({ subtitleFontSize: nextSize });
    });

    const fontUpBtn = document.createElement('button');
    fontUpBtn.className = 'avadub-ctrl';
    fontUpBtn.type = 'button';
    fontUpBtn.textContent = 'A+';
    fontUpBtn.title = 'Larger subtitles';
    fontUpBtn.addEventListener('click', () => {
      const nextSize = Math.min(32, (this.currentSettings.subtitleFontSize ?? 20) + 2);
      this.sendSettingPatch({ subtitleFontSize: nextSize });
    });

    const ccBtn = document.createElement('button');
    ccBtn.className = 'avadub-ctrl';
    ccBtn.type = 'button';
    ccBtn.textContent = 'CC';
    ccBtn.addEventListener('click', () => {
      const nextShow = this.currentSettings.showSourceSubtitle === false;
      this.sendSettingPatch({ showSourceSubtitle: nextShow });
      if (this.sourceEl) {
        this.sourceEl.style.display = nextShow ? 'block' : 'none';
      }
    });

    const srtBtn = document.createElement('button');
    srtBtn.className = 'avadub-ctrl';
    srtBtn.type = 'button';
    srtBtn.textContent = 'SRT';
    srtBtn.title = 'Download Persian subtitles (.srt)';
    srtBtn.addEventListener('click', () => {
      const includeSource = this.currentSettings.showSourceSubtitle !== false;
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        void chrome.runtime
          .sendMessage({ type: 'AVADUB_EXPORT_SUBTITLES' } satisfies RuntimeMessage)
          .then((res: { ok?: boolean; subtitles?: SubtitlePayload[] }) => {
            const list =
              res?.subtitles && res.subtitles.length > 0
                ? res.subtitles
                : this.localSubtitles;
            triggerSrtDownload(list, includeSource);
          })
          .catch(() => triggerSrtDownload(this.localSubtitles, includeSource));
      } else {
        triggerSrtDownload(this.localSubtitles, includeSource);
      }
    });

    const stopBtn = document.createElement('button');
    stopBtn.className = 'avadub-stop';
    stopBtn.type = 'button';
    stopBtn.textContent = '■ Stop';
    stopBtn.addEventListener('click', () => {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        void chrome.runtime.sendMessage({
          type: 'CONTENT_REQUEST_STOP',
        } satisfies RuntimeMessage);
      }
      this.clear();
    });

    statusPill.appendChild(statusDot);
    statusPill.appendChild(statusText);
    statusPill.appendChild(sep);
    statusPill.appendChild(muteBtn);
    statusPill.appendChild(fontDownBtn);
    statusPill.appendChild(fontUpBtn);
    statusPill.appendChild(ccBtn);
    statusPill.appendChild(srtBtn);
    statusPill.appendChild(stopBtn);

    const box = document.createElement('div');
    box.className = 'avadub-box';

    const translatedEl = document.createElement('div');
    translatedEl.className = 'avadub-translated';

    const sourceEl = document.createElement('div');
    sourceEl.className = 'avadub-source';

    box.appendChild(translatedEl);
    box.appendChild(sourceEl);

    shadow.appendChild(style);
    shadow.appendChild(box);
    shadow.appendChild(statusPill);

    this.enableDrag(host, box);
    document.documentElement.appendChild(host);

    this.host = host;
    this.statusPill = statusPill;
    this.statusDot = statusDot;
    this.statusText = statusText;
    this.muteBtn = muteBtn;
    this.ccBtn = ccBtn;
    this.box = box;
    this.translatedEl = translatedEl;
    this.sourceEl = sourceEl;
    this.syncToolbarButtons();
  }

  private enableDrag(host: HTMLElement, handle: HTMLElement): void {
    let dragging = false;
    let activePointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    const beginDrag = (clientX: number, clientY: number) => {
      dragging = true;
      const rect = host.getBoundingClientRect();
      host.style.left = `${rect.left}px`;
      host.style.top = `${rect.top}px`;
      host.style.bottom = 'auto';
      host.style.transform = 'none';
      startX = clientX;
      startY = clientY;
      origLeft = rect.left;
      origTop = rect.top;
      handle.style.cursor = 'grabbing';
    };

    const moveDrag = (clientX: number, clientY: number) => {
      if (!dragging) return;
      const dx = clientX - startX;
      const dy = clientY - startY;
      const nextLeft = Math.max(8, Math.min(window.innerWidth - 80, origLeft + dx));
      const nextTop = Math.max(8, Math.min(window.innerHeight - 50, origTop + dy));
      host.style.left = `${nextLeft}px`;
      host.style.top = `${nextTop}px`;
    };

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      activePointerId = null;
      handle.style.cursor = 'grab';
      try {
        const rect = host.getBoundingClientRect();
        window.localStorage?.setItem(
          POS_STORAGE_KEY,
          JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) })
        );
      } catch {
        // Ignore storage errors
      }
    };

    // Unified Pointer Events support desktop mouse, Windows pen, and Android/iOS touchscreens
    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      activePointerId = e.pointerId;
      try {
        handle.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore in jsdom
      }
      beginDrag(e.clientX, e.clientY);
    });

    window.addEventListener('pointermove', (e: PointerEvent) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      moveDrag(e.clientX, e.clientY);
    });

    window.addEventListener('pointerup', (e: PointerEvent) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endDrag();
    });

    window.addEventListener('pointercancel', endDrag);
  }

  showStatus(status: SessionStatus, detail: string, isRunning: boolean): void {
    if (!isRunning && status === 'idle') {
      this.statusPill?.classList.remove('visible');
      return;
    }
    this.ensureMounted();
    if (!this.statusPill || !this.statusDot || !this.statusText) return;
    this.statusDot.className = `avadub-dot ${status}`;
    this.statusText.textContent = detail
      ? `AvaDub • ${detail}`
      : STATUS_BADGE_TEXT[status] || 'AvaDub';
    this.statusPill.classList.add('visible');
  }

  show(subtitle: SubtitlePayload, settings: PageSettings): void {
    this.currentSettings = { ...settings };
    this.localSubtitles.push(subtitle);
    if (this.localSubtitles.length > 300) {
      this.localSubtitles.splice(0, this.localSubtitles.length - 300);
    }

    if (!settings.enableSubtitles) {
      this.box?.classList.remove('visible');
      return;
    }

    this.ensureMounted();
    if (!this.box || !this.translatedEl || !this.sourceEl) return;

    this.syncToolbarButtons();

    const targetDir = isRtlLanguage(subtitle.targetLang)
      ? 'rtl'
      : detectTextDirection(subtitle.translatedText);
    const sourceDir = isRtlLanguage(subtitle.sourceLang)
      ? 'rtl'
      : detectTextDirection(subtitle.sourceText);

    this.translatedEl.dir = targetDir;
    this.translatedEl.style.textAlign = targetDir === 'rtl' ? 'right' : 'left';
    this.translatedEl.style.fontSize = `${settings.subtitleFontSize ?? 20}px`;
    this.translatedEl.textContent = subtitle.translatedText;

    // Also filled while hidden, because it can be switched on during the line
    this.sourceEl.dir = sourceDir;
    this.sourceEl.style.textAlign = sourceDir === 'rtl' ? 'right' : 'left';
    this.sourceEl.textContent = subtitle.sourceText;
    this.sourceEl.style.display =
      settings.showSourceSubtitle && subtitle.sourceText ? 'block' : 'none';

    this.box.classList.add('visible');

    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
    }
    this.hideTimer = window.setTimeout(() => {
      this.box?.classList.remove('visible');
    }, AUTO_HIDE_MS);
  }

  updateSettings(settings: PageSettings): void {
    this.currentSettings = { ...settings };
    this.syncToolbarButtons();
    if (!settings.enableSubtitles) {
      this.box?.classList.remove('visible');
    } else if (this.sourceEl) {
      this.sourceEl.style.display = settings.showSourceSubtitle ? 'block' : 'none';
    }
  }

  clear(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.box?.classList.remove('visible');
    this.statusPill?.classList.remove('visible');
  }
}

const overlay = new SubtitleOverlay();
const YT_HIDE_NATIVE_CC_STYLE_ID = 'avadub-hide-yt-cc';

let isSessionActiveOnTab = false;
let preferredSourceLang = 'en';
let boundVideoEl: HTMLVideoElement | null = null;
let lastVideoIdSent = '';
let lastSyncEmitAt = 0;
let syncPollerId: number | null = null;

function safeSendMessage(msg: RuntimeMessage): void {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime?.id || !chrome.runtime?.sendMessage) {
      if (syncPollerId !== null) {
        window.clearInterval(syncPollerId);
        syncPollerId = null;
      }
      isSessionActiveOnTab = false;
      return;
    }
    void chrome.runtime.sendMessage(msg).catch(() => {});
  } catch {
    // Extension was reloaded ("Extension context invalidated") — stop stale content timers cleanly
    if (syncPollerId !== null) {
      window.clearInterval(syncPollerId);
      syncPollerId = null;
    }
    isSessionActiveOnTab = false;
  }
}

function getCurrentVideoId(): string {
  try {
    const v = new URLSearchParams(location.search).get('v');
    if (v) return v;
  } catch {
    // Ignore
  }
  return location.pathname + location.search;
}

function getPrimaryVideo(): HTMLVideoElement | null {
  const videos = Array.from(document.querySelectorAll('video'));
  if (!videos.length) return null;
  return (
    videos.sort(
      (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight
    )[0] ?? null
  );
}

function setNativeYouTubeCaptionsHidden(hidden: boolean): void {
  if (!location.hostname.includes('youtube.com')) return;
  let styleEl = document.getElementById(YT_HIDE_NATIVE_CC_STYLE_ID);
  if (hidden) {
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = YT_HIDE_NATIVE_CC_STYLE_ID;
      styleEl.textContent = '.ytp-caption-window-container { opacity: 0 !important; pointer-events: none !important; }';
      document.head?.appendChild(styleEl);
    }
  } else {
    styleEl?.remove();
  }
}

function emitVideoSync(
  video: HTMLVideoElement,
  event: VideoSyncPayload['event']
): void {
  if (!isSessionActiveOnTab) return;
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
  const now = Date.now();
  if (event === 'timeupdate' && now - lastSyncEmitAt < 200) return;
  lastSyncEmitAt = now;

  const isAutoPaused = video.dataset.avadubPaused === '1';
  safeSendMessage({
    type: 'CONTENT_VIDEO_SYNC',
    sync: {
      videoId: getCurrentVideoId(),
      currentTimeMs: Math.round((video.currentTime || 0) * 1000),
      paused: video.paused && !isAutoPaused,
      playbackRate: video.playbackRate || 1.0,
      event,
    },
  });
}

function bindPrimaryVideoSync(): void {
  const video = getPrimaryVideo();
  if (!video || video === boundVideoEl) return;
  boundVideoEl = video;

  video.addEventListener('timeupdate', () => emitVideoSync(video, 'timeupdate'));
  video.addEventListener('pause', () => {
    if (video.dataset.avadubPaused !== '1') {
      emitVideoSync(video, 'pause');
    }
  });
  video.addEventListener('play', () => {
    delete video.dataset.avadubPaused;
    emitVideoSync(video, 'play');
  });
  video.addEventListener('seeked', () => emitVideoSync(video, 'seeked'));
  video.addEventListener('ratechange', () => emitVideoSync(video, 'ratechange'));
}

function requestYouTubeTranscript(lang = preferredSourceLang): void {
  if (!location.hostname.includes('youtube.com')) return;
  setNativeYouTubeCaptionsHidden(true);
  window.postMessage(
    { source: 'avadub-content', type: 'REQUEST_TRANSCRIPT', lang },
    '*'
  );
}

function startYouTubeBridgeListeners(): void {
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
    if (
      preferredSourceLang !== 'auto' &&
      !lang.startsWith(preferredSourceLang.toLowerCase())
    ) {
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

function stopVideoSyncPoller(): void {
  if (syncPollerId !== null) {
    window.clearInterval(syncPollerId);
    syncPollerId = null;
  }
}

function startVideoSyncPoller(): void {
  if (syncPollerId !== null) return;
  syncPollerId = window.setInterval(() => {
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime?.id || !isSessionActiveOnTab) {
        stopVideoSyncPoller();
        return;
      }
      bindPrimaryVideoSync();
      const v = getPrimaryVideo();
      if (v && !v.paused) {
        emitVideoSync(v, 'timeupdate');
      }
    } catch {
      stopVideoSyncPoller();
    }
  }, 300);
}

/**
 * 'play' always starts the video (the dub is ready). 'resume' only starts it again
 * if AvaDub paused it, so stopping never starts a video the user paused.
 */
export function controlActiveVideo(action: VideoControlAction): void {
  const primary = getPrimaryVideo();
  if (!primary) return;

  if (action === 'pause') {
    if (!primary.paused) {
      primary.dataset.avadubPaused = '1';
      primary.pause();
    }
  } else {
    const pausedByApp = primary.dataset.avadubPaused === '1';
    if (pausedByApp || (action === 'play' && primary.paused)) {
      delete primary.dataset.avadubPaused;
      void primary.play().catch(() => {});
    }
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message: RuntimeMessage) => {
    if (message.type === 'CONTENT_SHOW_SUBTITLE') {
      overlay.show(message.subtitle, message.settings);
    } else if (message.type === 'CONTENT_SHOW_STATUS') {
      isSessionActiveOnTab = message.isRunning;
      if (message.isRunning) {
        bindPrimaryVideoSync();
        startVideoSyncPoller();
      } else {
        stopVideoSyncPoller();
        setNativeYouTubeCaptionsHidden(false);
      }
      overlay.showStatus(message.status, message.detail, message.isRunning);
    } else if (message.type === 'CONTENT_REQUEST_TRANSCRIPT') {
      isSessionActiveOnTab = true;
      preferredSourceLang = message.sourceLang || 'en';
      lastVideoIdSent = getCurrentVideoId();
      bindPrimaryVideoSync();
      startVideoSyncPoller();
      const v = getPrimaryVideo();
      if (v) emitVideoSync(v, 'timeupdate');
      requestYouTubeTranscript(preferredSourceLang);
    } else if (message.type === 'CONTENT_VIDEO_CONTROL') {
      controlActiveVideo(message.action);
    } else if (message.type === 'CONTENT_UPDATE_SETTINGS') {
      preferredSourceLang = message.settings.sourceLang || 'en';
      overlay.updateSettings(message.settings);
    } else if (message.type === 'CONTENT_CLEAR_SUBTITLE') {
      isSessionActiveOnTab = false;
      stopVideoSyncPoller();
      setNativeYouTubeCaptionsHidden(false);
      controlActiveVideo('resume');
      overlay.clear();
    }
  });
  startYouTubeBridgeListeners();
}

export { SubtitleOverlay };
