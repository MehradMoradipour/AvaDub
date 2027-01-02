import type { RuntimeMessage, VideoControlAction } from '../../shared/messages';
import type { Engine } from '../engine';

/** Where the video is and how fast it plays. Also lets it wait and go on. */
export class WatchedVideo {
  currentVideoTimeMs = 0;
  /** Clock time at which the video was at `currentVideoTimeMs`. */
  videoTimeSeenAt = 0;
  currentPlaybackRate = 1.0;
  videoPausedByUser = false;
  pausedVideoForSync = false;

  constructor(private readonly engine: Engine) {}

  controlVideo(action: VideoControlAction): void {
    if (this.engine.activeTabId === null) return;
    if (action === 'pause' && this.pausedVideoForSync) return;
    if (action !== 'pause' && !this.pausedVideoForSync) return;
    this.pausedVideoForSync = action === 'pause';
    this.engine.report.log('info', 'video', `Video auto-${action}`);
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_VIDEO_CONTROL',
      tabId: this.engine.activeTabId,
      action,
    } satisfies RuntimeMessage);
  }
}
