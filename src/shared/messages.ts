import type { VideoContextPack } from './captions/transcript';
import type { LanguageCode, TargetLanguageCode } from './languages';
import type { SessionRecord } from './logs/session-log';
import type { TranslationLog } from './logs/translation-log';
import type { PageSettings } from './page-settings';
import type { AvaDubSettings, Setup } from './settings';
import type {
  AutoResult,
  DeviceMemory,
  ExtensionStateSnapshot,
  SessionStatus,
  SubtitlePayload,
} from './types';

export interface VideoSyncPayload {
  videoId: string;
  currentTimeMs: number;
  paused: boolean;
  playbackRate: number;
  event: 'timeupdate' | 'pause' | 'play' | 'seeked' | 'ratechange' | 'navigate';
}

export type VideoControlAction = 'pause' | 'play' | 'resume';

export type RuntimeMessage =
  | { type: 'AVADUB_GET_STATE' }
  | { type: 'AVADUB_START_TAB'; tabId: number; settings: AvaDubSettings }
  | { type: 'AVADUB_STOP' }
  | { type: 'AVADUB_UPDATE_SETTINGS'; settings: Partial<AvaDubSettings> }
  | { type: 'AVADUB_PRELOAD_MODELS'; settings: AvaDubSettings }
  /**
   * Answers at once. The progress and the result arrive in the state under `auto`.
   * The result names what changed against the setup in `before`.
   */
  | { type: 'AVADUB_RUN_AUTO'; allowLargeDownload?: boolean; before?: Setup }
  /** Answers with a ModelLinkResult from src/engines/files/model-link.ts. */
  | { type: 'AVADUB_CHECK_MODEL_LINK'; link: string }
  /** Runs the lines of the last video through these models. Progress is in `comparison`. */
  | { type: 'AVADUB_COMPARE_MODELS'; modelIds: string[] }
  | { type: 'AVADUB_CANCEL_DOWNLOAD' }
  | { type: 'AVADUB_CLEAR_CACHE' }
  | { type: 'AVADUB_CLEAR_LOGS' }
  | { type: 'AVADUB_DELETE_MODEL'; modelId: string }
  | { type: 'AVADUB_INSPECT_STORAGE' }
  | { type: 'AVADUB_DETECT_HARDWARE' }
  | {
      type: 'AVADUB_PREVIEW_VOICE';
      voiceId: string;
      targetLang: TargetLanguageCode;
      rate: number;
      volume: number;
    }
  | { type: 'AVADUB_EXPORT_SUBTITLES' }
  | { type: 'AVADUB_MERGE_SPEAKERS'; speakers: [number, number] }
  | { type: 'AVADUB_RUN_DEMO'; settings: AvaDubSettings }
  | {
      type: 'OFFSCREEN_START_CAPTURE';
      streamId: string;
      tabId: number;
      settings: AvaDubSettings;
      /** False on pages that never deliver captions, so the app listens right away. */
      captionsPossible: boolean;
      memory: DeviceMemory | null;
    }
  | { type: 'OFFSCREEN_SESSION_RECORD'; record: SessionRecord }
  | { type: 'OFFSCREEN_GET_STATE' }
  | { type: 'OFFSCREEN_STOP_CAPTURE' }
  | { type: 'OFFSCREEN_UPDATE_SETTINGS'; settings: AvaDubSettings }
  | { type: 'OFFSCREEN_PRELOAD_MODELS'; settings: AvaDubSettings }
  | {
      type: 'OFFSCREEN_RUN_AUTO';
      settings: AvaDubSettings;
      before: Setup;
      memory: DeviceMemory | null;
      allowLargeDownload: boolean;
    }
  | { type: 'OFFSCREEN_CHECK_MODEL_LINK'; link: string }
  | {
      type: 'OFFSCREEN_COMPARE_MODELS';
      settings: AvaDubSettings;
      log: TranslationLog;
      modelIds: string[];
    }
  | { type: 'OFFSCREEN_TRANSLATION_LOG'; log: TranslationLog }
  | { type: 'OFFSCREEN_AUTO_DONE'; settings: Partial<AvaDubSettings>; result: AutoResult }
  | { type: 'OFFSCREEN_CANCEL_DOWNLOAD' }
  | { type: 'OFFSCREEN_CLEAR_CACHE' }
  | { type: 'OFFSCREEN_CLEAR_LOGS' }
  | { type: 'OFFSCREEN_DELETE_MODEL'; modelId: string }
  | { type: 'OFFSCREEN_INSPECT_STORAGE' }
  | { type: 'OFFSCREEN_DETECT_HARDWARE' }
  | {
      type: 'OFFSCREEN_PREVIEW_VOICE';
      voiceId: string;
      targetLang: TargetLanguageCode;
      rate: number;
      volume: number;
    }
  | { type: 'OFFSCREEN_MERGE_SPEAKERS'; speakers: [number, number] }
  | { type: 'OFFSCREEN_RUN_DEMO'; settings: AvaDubSettings }
  | { type: 'OFFSCREEN_STATE_EVENT'; state: Partial<ExtensionStateSnapshot> }
  | { type: 'OFFSCREEN_SUBTITLE_EVENT'; tabId: number; subtitle: SubtitlePayload }
  | { type: 'OFFSCREEN_VIDEO_CONTROL'; tabId: number; action: VideoControlAction }
  | { type: 'CONTENT_SHOW_SUBTITLE'; subtitle: SubtitlePayload; settings: PageSettings }
  | { type: 'CONTENT_SHOW_STATUS'; status: SessionStatus; detail: string; isRunning: boolean }
  | { type: 'CONTENT_VIDEO_CONTROL'; action: VideoControlAction }
  | { type: 'CONTENT_UPDATE_SETTINGS'; settings: PageSettings }
  | { type: 'CONTENT_CLEAR_SUBTITLE' }
  | { type: 'CONTENT_REQUEST_STOP' }
  | { type: 'CONTENT_UPDATE_SETTING_PATCH'; settings: Partial<PageSettings> }
  | { type: 'CONTENT_REQUEST_TRANSCRIPT'; sourceLang?: LanguageCode }
  | { type: 'CONTENT_VIDEO_TRANSCRIPT'; pack: VideoContextPack }
  | { type: 'CONTENT_VIDEO_SYNC'; sync: VideoSyncPayload }
  | { type: 'OFFSCREEN_VIDEO_TRANSCRIPT'; pack: VideoContextPack }
  /** The memory comes with the start of the next video. */
  | { type: 'OFFSCREEN_VIDEO_SYNC'; sync: VideoSyncPayload; memory?: DeviceMemory | null }
  | { type: 'CONTENT_YT_CAPTION'; text: string }
  | { type: 'OFFSCREEN_YT_CAPTION'; text: string };
