import type { LogEntry } from './logger';
import type { SessionRecord } from './session-log';
import type { VideoContextPack } from './transcript';

export interface VideoSyncPayload {
  videoId: string;
  currentTimeMs: number;
  paused: boolean;
  playbackRate: number;
  event: 'timeupdate' | 'pause' | 'play' | 'seeked' | 'ratechange' | 'navigate';
}

export type UiLanguage = 'fa' | 'en';
export type UiFontFamily = 'system' | 'vazirmatn' | 'tahoma' | 'inter' | 'mono';
export type UiFontSize = 'compact' | 'normal' | 'large';

export type LanguageCode =
  | 'auto'
  | 'en'
  | 'de'
  | 'fr'
  | 'es'
  | 'ar'
  | 'tr'
  | 'ru'
  | 'zh'
  | 'ja'
  | 'ko'
  | 'it'
  | 'pt'
  | 'hi'
  | 'fa'
  | 'prs';

export type TargetLanguageCode = 'fa' | 'prs' | 'en';

export function isPersianLanguage(lang: string): boolean {
  const norm = lang.toLowerCase();
  return norm === 'fa' || norm === 'prs' || norm.startsWith('fa-');
}

export type HardwareTierId =
  | 'ultra-light'
  | 'balanced'
  | 'high-quality'
  | 'max-quality';

export type OutputMode = 'subtitles' | 'dub-and-subtitles' | 'dub-only';

export type EngineMode = 'local' | 'byok';
export type AsrProvider = 'local' | 'gemini' | 'openai';
export type MtProvider = 'local' | 'gemini' | 'openai';
export type TtsProvider = 'local' | 'azure' | 'gemini' | 'openai' | 'elevenlabs';
export type StageProvider = 'local' | 'azure' | 'gemini' | 'openai' | 'elevenlabs';
export type TranslationSourceMode = 'srt-lookahead' | 'live-audio';

export type AudioSourceMode = 'tab' | 'mic';

export type PipelineStage = 'asr' | 'mt' | 'tts';

export type ModelStatus = 'idle' | 'downloading' | 'loading' | 'ready' | 'error';

export type SessionStatus =
  | 'idle'
  | 'starting'
  | 'downloading'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'error';

export type LiveStep =
  | 'idle'
  | 'downloading'
  | 'loading-cache'
  | 'hearing'
  | 'transcribing'
  | 'translating'
  | 'speaking'
  | 'error';

export type ModelsMemoryState =
  | 'unloaded'
  | 'downloading'
  | 'loading-cache'
  | 'warm-ram';

export type SpeakerGender = 'unknown' | 'female' | 'male';

/** How many people speak in the video. 'auto' finds up to three. */
export type SpeakerCount = 'auto' | '1' | '2' | '3';

export interface SpeakerInfo {
  id: number;
  isSpeaking: boolean;
}

export interface ApiUsageStats {
  provider: string;
  model: string;
  requestsSession: number;
  requestsLastMin: number;
  dailyLimitHit: boolean;
  cooldownUntilMs: number;
  rateLimitMessage: string;
  autoFallbackActive: boolean;
}

export interface LiveTelemetry {
  step: LiveStep;
  heardText: string;
  translatedText: string;
  lastAsrMs: number;
  lastMtMs: number;
  lastTtsMs: number;
  modelsMemoryState: ModelsMemoryState;
  detectedGender?: SpeakerGender;
  speakers?: SpeakerInfo[];
  memoryUsedMB?: number;
  memoryLimitMB?: number;
}

export interface HardwareCapabilities {
  hasWebGPU: boolean;
  deviceMemoryGB: number;
  hardwareConcurrency: number;
  supportsChromeTranslator: boolean;
  recommendedTier: HardwareTierId;
}

export interface ModelProgress {
  stage: PipelineStage;
  modelId: string;
  status: ModelStatus;
  progress: number; // 0 to 100
  loadedBytes?: number;
  totalBytes?: number;
  file?: string;
  error?: string;
}

export interface CachedModelInfo {
  modelId: string;
  cached: boolean;
  bytes: number;
  fileCount: number;
  store: 'cache-api' | 'opfs' | 'built-in';
}

export interface StorageInventory {
  totalCachedBytes: number;
  browserUsageBytes: number;
  quotaBytes: number;
  models: Record<string, CachedModelInfo>;
}

export interface SubtitlePayload {
  id: string;
  timestamp: number;
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  latencyMs: number;
  tier: HardwareTierId;
}

export interface AvaDubSettings {
  uiLanguage: UiLanguage;
  uiFontFamily: UiFontFamily;
  uiFontSize: UiFontSize;
  sourceLang: LanguageCode;
  targetLang: TargetLanguageCode;
  outputMode: OutputMode;
  tier: HardwareTierId;
  asrModelId: string;
  mtModelId: string;
  ttsModelId: string;
  engineMode: EngineMode;
  translationSourceMode: TranslationSourceMode;
  asrProvider: AsrProvider;
  mtProvider: MtProvider;
  ttsProvider: TtsProvider;
  geminiApiKey: string;
  geminiModelId: string;
  geminiTtsModelId: string;
  geminiVoiceName: string;
  openaiApiKey: string;
  openaiVoiceName: string;
  elevenlabsApiKey: string;
  elevenlabsVoiceId: string;
  elevenlabsCustomVoiceId: string;
  azureSpeechKey: string;
  azureSpeechRegion: string;
  azureVoiceName: string;
  autoGenderVoice: boolean;
  maleVoiceId: string;
  femaleVoiceId: string;
  customGlossaryText: string;
  audioSource: AudioSourceMode;
  enableDubbing: boolean;
  enableSubtitles: boolean;
  showSourceSubtitle: boolean;
  useYoutubeCaptions: boolean;
  autoPauseVideo: boolean;
  smartSyncPause: boolean;
  originalVolume: number; // 0..1 (ducking level during dubbing)
  dubVolume: number; // 0..1
  dubRate: number; // 0.75..1.5
  vadThreshold: number;
  maxChunkSeconds: number;
  minSilenceMs: number;
  persianVoiceId: string;
  englishVoiceId: string;
  preferChromeTranslator: boolean;
  subtitleFontSize: number; // 14..32 px
  /** Belongs to the current video, so the next one starts with 'auto' again. */
  speakerCount: SpeakerCount;
}

export const DEFAULT_SETTINGS: AvaDubSettings = {
  uiLanguage: 'fa',
  uiFontFamily: 'system',
  uiFontSize: 'normal',
  sourceLang: 'en',
  targetLang: 'fa',
  outputMode: 'dub-and-subtitles',
  tier: 'balanced',
  asrModelId: 'onnx-community/whisper-base',
  mtModelId: 'Xenova/nllb-200-distilled-600M',
  ttsModelId: 'fa_IR-mana-medium',
  engineMode: 'local',
  translationSourceMode: 'srt-lookahead',
  asrProvider: 'local',
  mtProvider: 'local',
  ttsProvider: 'local',
  geminiApiKey: '',
  geminiModelId: 'gemini-2.5-flash-lite',
  geminiTtsModelId: 'gemini-2.5-flash-preview-tts',
  geminiVoiceName: 'Aoede',
  openaiApiKey: '',
  openaiVoiceName: 'nova',
  elevenlabsApiKey: '',
  elevenlabsVoiceId: '21m00Tcm4TlvDq8ikWAM',
  elevenlabsCustomVoiceId: '',
  azureSpeechKey: '',
  azureSpeechRegion: 'eastus',
  azureVoiceName: 'fa-IR-DilaraNeural',
  autoGenderVoice: false,
  maleVoiceId: 'fa_IR-ganji-medium',
  femaleVoiceId: 'fa_IR-mana-medium',
  customGlossaryText: '',
  audioSource: 'tab',
  enableDubbing: true,
  enableSubtitles: true,
  showSourceSubtitle: true,
  useYoutubeCaptions: false,
  autoPauseVideo: true,
  smartSyncPause: true,
  originalVolume: 0.15,
  dubVolume: 1.0,
  dubRate: 1.0,
  vadThreshold: 0.015,
  maxChunkSeconds: 4.8,
  minSilenceMs: 520,
  persianVoiceId: 'fa_IR-mana-medium',
  englishVoiceId: 'en_US-hfc_female-medium',
  preferChromeTranslator: false,
  subtitleFontSize: 20,
  speakerCount: 'auto',
};

export interface ExtensionStateSnapshot {
  isRunning: boolean;
  isDownloading: boolean;
  activeTabId: number | null;
  status: SessionStatus;
  statusDetail: string;
  lastError: string | null;
  hardware: HardwareCapabilities | null;
  storage: StorageInventory | null;
  models: Record<PipelineStage, ModelProgress>;
  recentSubtitles: SubtitlePayload[];
  logs: LogEntry[];
  telemetry: LiveTelemetry;
  apiUsage?: ApiUsageStats;
  audioLevel: number;
}

export type VideoControlAction = 'pause' | 'play' | 'resume';

export type RuntimeMessage =
  | { type: 'AVADUB_GET_STATE' }
  | { type: 'AVADUB_START_TAB'; tabId: number; settings: AvaDubSettings }
  | { type: 'AVADUB_STOP' }
  | { type: 'AVADUB_UPDATE_SETTINGS'; settings: Partial<AvaDubSettings> }
  | { type: 'AVADUB_PRELOAD_TIER'; tier: HardwareTierId; settings: AvaDubSettings }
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
    }
  | { type: 'OFFSCREEN_SESSION_RECORD'; record: SessionRecord }
  | { type: 'OFFSCREEN_GET_STATE' }
  | { type: 'OFFSCREEN_STOP_CAPTURE' }
  | { type: 'OFFSCREEN_UPDATE_SETTINGS'; settings: AvaDubSettings }
  | { type: 'OFFSCREEN_PRELOAD_TIER'; tier: HardwareTierId; settings: AvaDubSettings }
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
  | { type: 'CONTENT_SHOW_SUBTITLE'; subtitle: SubtitlePayload; settings: AvaDubSettings }
  | { type: 'CONTENT_SHOW_STATUS'; status: SessionStatus; detail: string; isRunning: boolean }
  | { type: 'CONTENT_VIDEO_CONTROL'; action: VideoControlAction }
  | { type: 'CONTENT_UPDATE_SETTINGS'; settings: AvaDubSettings }
  | { type: 'CONTENT_CLEAR_SUBTITLE' }
  | { type: 'CONTENT_REQUEST_STOP' }
  | { type: 'CONTENT_UPDATE_SETTING_PATCH'; settings: Partial<AvaDubSettings> }
  | { type: 'CONTENT_REQUEST_TRANSCRIPT'; sourceLang?: LanguageCode }
  | { type: 'CONTENT_VIDEO_TRANSCRIPT'; pack: VideoContextPack }
  | { type: 'CONTENT_VIDEO_SYNC'; sync: VideoSyncPayload }
  | { type: 'OFFSCREEN_VIDEO_TRANSCRIPT'; pack: VideoContextPack }
  | { type: 'OFFSCREEN_VIDEO_SYNC'; sync: VideoSyncPayload }
  | { type: 'CONTENT_YT_CAPTION'; text: string }
  | { type: 'OFFSCREEN_YT_CAPTION'; text: string };
