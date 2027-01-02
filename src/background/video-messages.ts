import { isYouTubeUrl } from '../shared/captions/transcript';
import type { RuntimeMessage } from '../shared/messages';

const text = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit;

/** Only the top frame of the video tab may send these messages. Validate serialized data
 * here too, since the sender's TypeScript types do not travel with a Chrome message. */
export function isVideoMessage(message: RuntimeMessage, sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || sender.tab?.id === undefined) return false;

  switch (message.type) {
    case 'AVADUB_EXPORT_SUBTITLES':
    case 'CONTENT_REQUEST_STOP':
      return true;
    case 'CONTENT_UPDATE_SETTING_PATCH':
      // checkPageChange filters individual fields before storage.
      return !!message.settings && typeof message.settings === 'object' && !Array.isArray(message.settings);
    case 'CONTENT_YT_CAPTION':
      return isYouTubeUrl(sender.url) && text(message.text, 4096);
    case 'CONTENT_VIDEO_SYNC': {
      const sync = message.sync;
      return !!sync && text(sync.videoId, 8192) &&
        Number.isFinite(sync.currentTimeMs) && sync.currentTimeMs >= 0 &&
        typeof sync.paused === 'boolean' &&
        Number.isFinite(sync.playbackRate) && sync.playbackRate > 0 && sync.playbackRate <= 16 &&
        ['timeupdate', 'pause', 'play', 'seeked', 'ratechange', 'navigate'].includes(sync.event);
    }
    case 'CONTENT_VIDEO_TRANSCRIPT': {
      const pack = message.pack;
      return isYouTubeUrl(sender.url) && !!pack && text(pack.videoId, 256) && !!pack.videoId &&
        text(pack.title, 4096) && text(pack.lang, 64) &&
        Array.isArray(pack.glossary) && pack.glossary.length <= 12 &&
        pack.glossary.every(term => text(term, 64)) &&
        Array.isArray(pack.cues) && pack.cues.length > 0 && pack.cues.length <= 20000 &&
        pack.cues.every((cue, i) => cue?.index === i && text(cue.text, 4096) && !!cue.text.trim() &&
          Number.isFinite(cue.startMs) && cue.startMs >= 0 &&
          Number.isFinite(cue.endMs) && cue.endMs > cue.startMs &&
          (cue.newSpeaker === undefined || typeof cue.newSpeaker === 'boolean'));
    }
    default:
      return false;
  }
}
