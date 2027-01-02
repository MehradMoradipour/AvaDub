import type { RuntimeMessage, VideoControlAction, VideoSyncPayload } from '../shared/messages';

/** Whether AvaDub dubs the video of this page. */
export let isSessionActiveOnTab = false;

export function setSessionActive(isActive: boolean): void {
  isSessionActiveOnTab = isActive;
}

let boundVideoEl: HTMLVideoElement | null = null;
let videoListeners: AbortController | null = null;
let lastSyncEmitAt = 0;
let syncPollerId: number | null = null;

export function safeSendMessage(msg: RuntimeMessage): void {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime?.id || !chrome.runtime?.sendMessage) {
      stopVideoSyncPoller();
      isSessionActiveOnTab = false;
      return;
    }
    void chrome.runtime.sendMessage(msg).catch(() => {});
  } catch {
    // Extension was reloaded ("Extension context invalidated") — stop stale content timers cleanly
    stopVideoSyncPoller();
    isSessionActiveOnTab = false;
  }
}

export function getCurrentVideoId(): string {
  try {
    const v = new URLSearchParams(location.search).get('v');
    if (v) return v;
  } catch {
    // Ignore
  }
  return location.pathname + location.search;
}

export function getPrimaryVideo(): HTMLVideoElement | null {
  const videos = Array.from(document.querySelectorAll('video'));
  if (!videos.length) return null;
  return (
    videos.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ??
    null
  );
}

export function emitVideoSync(video: HTMLVideoElement, event: VideoSyncPayload['event']): void {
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

function unbindVideo(): void {
  videoListeners?.abort();
  videoListeners = null;
  boundVideoEl = null;
}

export function bindPrimaryVideoSync(): void {
  const video = getPrimaryVideo();
  if (video === boundVideoEl) return;
  unbindVideo();
  if (!video) return;
  boundVideoEl = video;
  videoListeners = new AbortController();
  const { signal } = videoListeners;

  video.addEventListener('timeupdate', () => emitVideoSync(video, 'timeupdate'), { signal });
  video.addEventListener('pause', () => {
    if (video.dataset.avadubPaused !== '1') {
      emitVideoSync(video, 'pause');
    }
  }, { signal });
  video.addEventListener('play', () => {
    delete video.dataset.avadubPaused;
    emitVideoSync(video, 'play');
  }, { signal });
  video.addEventListener('seeked', () => emitVideoSync(video, 'seeked'), { signal });
  video.addEventListener('ratechange', () => emitVideoSync(video, 'ratechange'), { signal });
}

export function stopVideoSyncPoller(): void {
  unbindVideo();
  lastSyncEmitAt = 0;
  if (syncPollerId !== null) {
    window.clearInterval(syncPollerId);
    syncPollerId = null;
  }
}

export function startVideoSyncPoller(): void {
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
