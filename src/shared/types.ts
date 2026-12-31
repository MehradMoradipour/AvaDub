import type { LogEntry } from './logs/logger';
import type { ComparisonState } from './logs/translation-log';
import type { ComputeDevice } from './models/model-option';
import type { Setup, UiLanguage } from './settings';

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
}

export interface HardwareCapabilities {
  hasWebGPU: boolean;
  deviceMemoryGB: number;
  hardwareConcurrency: number;
  /** Half-precision numbers on the graphics card. Most ready-made models need them. */
  hasShaderF16: boolean;
}

/** Main memory of the computer, measured by the browser. */
export interface DeviceMemory {
  totalMB: number;
  freeMB: number;
}

export type AutoPhase = 'idle' | 'checking' | 'downloading' | 'testing' | 'done' | 'error';

export interface AutoChoice {
  presetId: string;
  /** Why this choice fits the computer, ready to show. */
  reason: Record<UiLanguage, string>;
  downloadMB: number;
}

export interface AutoResult extends AutoChoice {
  /** Seconds of work per second of speech. Below 1 keeps up with the video. */
  workPerSpeechSecond: number | null;
  /** A better choice that needs a large download first. */
  upgrade: AutoChoice | null;
  /** What the person can do now, ready to show. */
  nextStep: Record<UiLanguage, string>;
  computer: {
    cores: number;
    memory: DeviceMemory | null;
    /** Gigabytes per second the graphics card can read. Null without a graphics card. */
    graphicsSpeed: number | null;
  };
  before: Setup;
  after: Setup;
  testedAt: number;
}

export interface AutoState {
  phase: AutoPhase;
  result: AutoResult | null;
}

/** A running or cancelled test keeps the last result until there is a new one. */
export function mergeAuto(current: AutoState, next: AutoState | undefined): AutoState {
  return next ? { ...next, result: next.result ?? current.result } : current;
}

export interface ModelProgress {
  stage: PipelineStage;
  modelId: string;
  /** Backend selected by the local engine when ready, including any fallback. */
  device?: ComputeDevice;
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
}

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
  auto: AutoState;
  comparison: ComparisonState;
  /** Auto left the large translator out of this video, because too little memory was free. */
  isMemoryLow: boolean;
  apiUsage?: ApiUsageStats;
  audioLevel: number;
}
