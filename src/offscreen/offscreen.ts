import { DubPlaybackQueue } from '../audio/playback-queue';
import { SILERO_FRAME_SAMPLES, SileroVadEngine } from '../audio/silero-vad';
import {
  computeAutoFitRate,
  computeRms,
  downsampleTo16k,
  VadSpeechChunker,
} from '../audio/vad-chunker';
import { detectSpeakerGender } from '../audio/voice-gender';
import {
  azureSynthesizeSpeech,
  elevenlabsSynthesizeSpeech,
  openaiSynthesizeSpeech,
  openaiTranscribeAudio,
  openaiTranslateText,
} from '../engines/cloud-providers';
import {
  geminiSynthesizeSpeech,
  geminiTranscribeAudio,
  geminiTranslateBatch,
  geminiTranslateText,
  parseGeminiRateLimit,
} from '../engines/gemini-engine';
import {
  clearAllCachedModels,
  deleteSingleCachedModel,
  inspectModelCache,
} from '../engines/model-cache';
import { formatBytes } from '../shared/format';
import {
  applyGlossaryPronunciation,
  mergeGlossaryTerms,
} from '../shared/glossary';
import { RingLogger } from '../shared/logger';
import { preparePersianForTts } from '../shared/persian';
import { stripPersianDiacritics } from '../shared/persian-g2p';
import { describeBrowser, SessionRecorder } from '../shared/session-log';
import { STATUS_DETAIL } from '../shared/status-text';
import {
  DEFAULT_ENGLISH_VOICE,
  DEFAULT_PERSIAN_VOICE,
  FIREFOX_MODEL_ID,
  setCustomModels,
} from '../shared/tiers';
import type { TimedSentenceCue, VideoContextPack } from '../shared/transcript';
import {
  addTranslation,
  type ComparisonState,
  NO_COMPARISON,
  pickLinesToCompare,
  type TranslationLog,
} from '../shared/translation-log';
import type {
  ApiUsageStats,
  AutoPhase,
  AutoResult,
  AutoState,
  AvaDubSettings,
  CustomModel,
  DeviceMemory,
  ExtensionStateSnapshot,
  HardwareCapabilities,
  LanguageCode,
  LiveTelemetry,
  ModelProgress,
  PipelineStage,
  RuntimeMessage,
  SessionStatus,
  SpeakerGender,
  StorageInventory,
  SubtitlePayload,
  TargetLanguageCode,
  VideoControlAction,
  VideoSyncPayload,
} from '../shared/types';
import { DEFAULT_SETTINGS, isPersianLanguage } from '../shared/types';
import { getAppVersion } from '../shared/version';

/** How long YouTube gets to deliver its captions before the listening model is loaded. */
const CAPTION_WAIT_MS = 6000;
/** Unused models leave the memory after this time. */
const RELEASE_AFTER_MS = 5 * 60000;
/** Average speed of a speaker, to turn the test lines into seconds. */
const SPOKEN_WORDS_PER_SECOND = 2.5;
/** Lines for the speed test of Auto. The first one only warms the models up. */
const TEST_LINES = {
  en: [
    'Hello everyone, and welcome back to the channel.',
    'Today I want to show you how a small team can build something great.',
    'We started with a simple idea, and after three months it was ready.',
    "If you have any questions, write them in the comments and I'll answer.",
    'The most important part is that you never stop learning.',
  ],
  fa: [
    'سلام به همه، به کانال ما خوش آمدید.',
    'امروز می‌خواهم نشان بدهم که یک تیم کوچک چطور می‌تواند کار بزرگی بکند.',
    'ما با یک ایده ساده شروع کردیم و بعد از سه ماه آماده شد.',
    'اگر سؤالی دارید، در نظرها بنویسید تا جواب بدهم.',
    'مهم‌ترین نکته این است که هیچ وقت یادگیری را متوقف نکنید.',
  ],
};
/** Saves the running session now and then, so a crash does not lose its numbers. */
const SESSION_CHECKPOINT_MS = 60000;

function resolveCaptionLang(rawLang?: string): Exclude<LanguageCode, 'auto'> {
  const norm = (rawLang || '').toLowerCase();
  if (norm === 'fa-af' || norm.startsWith('prs')) return 'prs';
  if (norm.startsWith('fa')) return 'fa';
  const prefix = norm.split('-')[0];
  const supported: Array<Exclude<LanguageCode, 'auto'>> = [
    'en', 'de', 'fr', 'es', 'ar', 'tr', 'ru', 'zh', 'ja', 'ko', 'it', 'pt', 'hi', 'fa', 'prs',
  ];
  return supported.find((c) => c === prefix) ?? 'en';
}

function guessScriptLang(text: string): Exclude<LanguageCode, 'auto'> {
  if (/[\u3040-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(text)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0600-\u06FF]/.test(text)) {
    return /[پچژگ]/.test(text) ? 'fa' : 'ar';
  }
  return 'en';
}
import type { WorkerRequest, WorkerResponse } from './ai-worker';
import { chooseSetup, hasRoomForModel } from './auto-setup';
import { measureGraphicsSpeed } from './graphics-speed';
import {
  LookAheadScheduler,
  type RenderedLookAheadCue,
} from './lookahead-scheduler';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type WorkerPayload = DistributiveOmit<WorkerRequest, 'id'>;

type CreatePiperPhonemizeFn = (moduleArg: {
  print: (line: string) => void;
  printErr: (line: string) => void;
  locateFile: (file: string) => string;
  getPreloadedPackage?: (name: string, size: number) => ArrayBuffer | null;
  instantiateWasm?: (
    imports: WebAssembly.Imports,
    successCallback: (instance: WebAssembly.Instance) => void
  ) => Record<string, never>;
}) => Promise<{ callMain: (args: string[]) => void }>;

class WorkerChannel {
  private worker: Worker | null = null;
  private ready = false;
  private nextReqId = 1;
  private customModels: CustomModel[] = [];
  private pending = new Map<
    number,
    { resolve: (data: unknown) => void; reject: (err: Error) => void }
  >();

  constructor(
    private name: string,
    private onProgress: (p: ModelProgress) => void,
    private onLog: (level: 'info' | 'warn' | 'error', scope: string, msg: string) => void
  ) {}

  async ensure(): Promise<void> {
    if (this.worker && this.ready) return;

    if (!this.worker) {
      this.worker = new Worker(chrome.runtime.getURL('ai-worker.js'), {
        type: 'module',
      });
      this.worker.onmessage = (evt: MessageEvent<WorkerResponse>) => {
        const msg = evt.data;
        if (msg.type === 'PROGRESS') {
          this.onProgress(msg.progress);
          return;
        }
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error));
      };
      this.worker.onerror = (err) => {
        const text = err.message || `${this.name} crashed`;
        this.onLog('error', this.name, text);
        for (const p of this.pending.values()) {
          p.reject(new Error(text));
        }
        this.pending.clear();
      };
    }

    if (!this.ready) {
      await this.call({
        type: 'INIT_ENV',
        wasmBaseUrl: chrome.runtime.getURL('wasm/'),
      });
      this.ready = true;
      this.setCustomModels(this.customModels);
      this.onLog('info', this.name, `${this.name} initialized (isolated heap)`);
    }
  }

  setCustomModels(models: CustomModel[]): void {
    this.customModels = models;
    if (this.isReady) void this.call({ type: 'SET_CUSTOM_MODELS', models });
  }

  get isReady(): boolean {
    return Boolean(this.worker && this.ready);
  }

  /**
   * Terminates the worker completely so the browser OS immediately frees all
   * fragmented WASM/WebGPU buffers (critical when switching 2B-4B LLMs or recovering from Aborted()).
   */
  reset(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore terminate errors
      }
      this.worker = null;
    }
    this.ready = false;
    for (const p of this.pending.values()) {
      p.reject(new Error(`${this.name} reset`));
    }
    this.pending.clear();
  }

  call<T>(payload: WorkerPayload, transfer?: Transferable[]): Promise<T> {
    const id = this.nextReqId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (data: unknown) => void,
        reject,
      });
      const req = { ...payload, id } as WorkerRequest;
      if (transfer && transfer.length > 0) {
        this.worker!.postMessage(req, transfer);
      } else {
        this.worker!.postMessage(req);
      }
    });
  }
}

class OffscreenPipelineController {
  private asrWorker: WorkerChannel;
  private mtWorker: WorkerChannel;

  private chunker = new VadSpeechChunker();
  private sileroVad = new SileroVadEngine();
  private pcmScratch = new Float32Array(8192);
  private pcmScratchLen = 0;
  private vadFrameQueue: Float32Array[] = [];
  private isRunningVad = false;
  private piperAssetsPromise: Promise<{
    wasmModule: WebAssembly.Module;
    dataBuf: ArrayBuffer;
  }> | null = null;
  private logsEmitTimer: number | null = null;
  private lastEmittedAudioLevel = -1;
  private lastProgressEmitKey = '';
  private lastProgressEmitAt = 0;
  private vadMode: 'silero-v5' | 'energy-rms' = 'energy-rms';
  private avgPhonemesPerSec = 13.5;
  private playbackQueue: DubPlaybackQueue;
  private scheduler = new LookAheadScheduler({ lookAheadMs: 45000, maxCachedClips: 60 });
  private currentVideoTimeMs = 0;
  private currentPlaybackRate = 1.0;
  private videoPausedByUser = false;
  private isLookAheadBusy = false;
  private waitingForInitialBuffer = false;
  /** True while captions may still arrive, so the listening model is not needed yet. */
  private captionsPending = false;
  private sourceToken = 0;
  private recorder: SessionRecorder | null = null;
  private checkpointTimer: ReturnType<typeof setInterval> | null = null;
  private batchShareMs = 0;
  private memory: DeviceMemory | null = null;
  private auto: AutoState | null = null;
  private comparison: ComparisonState = NO_COMPARISON;
  private translationLog: TranslationLog | null = null;
  private releaseTimer: ReturnType<typeof setTimeout> | null = null;
  private logger = new RingLogger();

  private currentSettings: AvaDubSettings = { ...DEFAULT_SETTINGS };
  private hardware: HardwareCapabilities | null = null;
  private storage: StorageInventory | null = null;
  private isRunning = false;
  private isDownloading = false;
  private modelsReadyForRun = false;
  private espeakVoice = 'fa';
  private useWebSpeech = false;
  private activeTabId: number | null = null;
  private status: SessionStatus = 'idle';
  private statusDetail = '';
  private lastError: string | null = null;
  private audioLevel = 0;
  private telemetry: LiveTelemetry = {
    step: 'idle',
    heardText: '',
    translatedText: '',
    lastAsrMs: 0,
    lastMtMs: 0,
    lastTtsMs: 0,
    modelsMemoryState: 'unloaded',
  };

  private models: Record<PipelineStage, ModelProgress> = {
    asr: { stage: 'asr', modelId: '', status: 'idle', progress: 0 },
    mt: { stage: 'mt', modelId: '', status: 'idle', progress: 0 },
    tts: { stage: 'tts', modelId: '', status: 'idle', progress: 0 },
  };

  private mediaStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private passThroughGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private isSpeakingDub = false;
  private pausedVideoForSync = false;

  private pendingAudioSegments: Array<{ pcm16k: Float32Array; durationMs: number }> = [];
  private pendingTranslations: Array<{
    text: string;
    sourceDurationMs: number;
    startedAt: number;
    asrMs: number;
  }> = [];
  private isAsrBusy = false;
  private isMtBusy = false;
  private lastLevelEmit = 0;
  private lastYtCaptionAt = 0;
  private activeSessionToken = 0;
  private recentSpoken: Array<{ text: string; ts: number }> = [];

  // Live API Usage, Rate-Limit Circuit Breaker & Batch Cache
  private apiCallTimestamps: number[] = [];
  private apiUsage: ApiUsageStats = {
    provider: 'local',
    model: '',
    requestsSession: 0,
    requestsLastMin: 0,
    dailyLimitHit: false,
    cooldownUntilMs: 0,
    rateLimitMessage: '',
    autoFallbackActive: false,
  };
  private geminiTextCooldownUntil = 0;
  private geminiTtsDailyBlocked = false;
  private batchTranslations = new Map<number, string>();

  // Auto Speaker Gender Detection
  private detectedGender: SpeakerGender = 'unknown';
  private activeLocalVoiceId = '';

  private get settings(): AvaDubSettings {
    return this.currentSettings;
  }

  private set settings(settings: AvaDubSettings) {
    const { customModels } = settings;
    const changed = JSON.stringify(customModels) !== JSON.stringify(this.settings.customModels);
    this.currentSettings = settings;
    if (!changed) return;
    setCustomModels(customModels);
    this.asrWorker.setCustomModels(customModels);
    this.mtWorker.setCustomModels(customModels);
  }

  constructor() {
    this.asrWorker = new WorkerChannel(
      'asr-worker',
      (p) => this.handleModelProgress(p),
      (l, s, m) => this.log(l, s, m)
    );
    this.mtWorker = new WorkerChannel(
      'mt-worker',
      (p) => this.handleModelProgress(p),
      (l, s, m) => this.log(l, s, m)
    );
    this.playbackQueue = new DubPlaybackQueue({
      maxQueueSize: 2,
      onSpeakingChange: (speaking) => {
        this.isSpeakingDub = speaking;
        this.applyDuckingVolume();
        if (this.isRunning && this.modelsReadyForRun) {
          this.setStatus(speaking ? 'speaking' : 'listening');
          this.updateTelemetry({ step: speaking ? 'speaking' : 'hearing' });
          if (this.settings.smartSyncPause && this.shouldDub() && !this.scheduler.isActive) {
            const heavilyBackedUp =
              this.playbackQueue.pendingCount >= 2 || this.pendingTranslations.length >= 2;
            if (speaking && heavilyBackedUp) {
              this.controlVideo('pause');
            } else if (!speaking && !this.isMtBusy && this.pendingTranslations.length === 0) {
              this.controlVideo('play');
            }
          }
        }
      },
    });
  }

  private shouldDub(): boolean {
    return this.settings.outputMode !== 'subtitles' && this.settings.enableDubbing;
  }

  private shouldShowSubtitles(): boolean {
    return this.settings.outputMode !== 'dub-only' && this.settings.enableSubtitles;
  }

  private log(
    level: 'info' | 'warn' | 'error',
    scope: string,
    message: string,
    data?: Record<string, string | number | boolean | null | undefined>
  ): void {
    this.logger.push(level, scope, message, data);
    if (level === 'error') {
      this.recorder?.addError(`${scope}: ${message}`);
      if (this.logsEmitTimer !== null) {
        clearTimeout(this.logsEmitTimer);
        this.logsEmitTimer = null;
      }
      this.emitState({ logs: this.logger.getAll() });
      return;
    }
    if (this.logsEmitTimer === null) {
      this.logsEmitTimer = setTimeout(() => {
        this.logsEmitTimer = null;
        this.emitState({ logs: this.logger.getAll() });
      }, 250) as unknown as number;
    }
  }

  private controlVideo(action: VideoControlAction): void {
    if (this.activeTabId === null) return;
    if (action === 'pause' && this.pausedVideoForSync) return;
    if (action !== 'pause' && !this.pausedVideoForSync) return;
    this.pausedVideoForSync = action === 'pause';
    this.log('info', 'video', `Video auto-${action}`);
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_VIDEO_CONTROL',
      tabId: this.activeTabId,
      action,
    } satisfies RuntimeMessage);
  }

  private readHeapMemory(): { memoryUsedMB?: number; memoryLimitMB?: number } {
    const perf = performance as Performance & {
      memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number };
    };
    if (!perf.memory?.usedJSHeapSize) return {};
    return {
      memoryUsedMB: Math.round(perf.memory.usedJSHeapSize / (1024 * 1024)),
      memoryLimitMB: perf.memory.jsHeapSizeLimit
        ? Math.round(perf.memory.jsHeapSizeLimit / (1024 * 1024))
        : undefined,
    };
  }

  private updateTelemetry(patch: Partial<LiveTelemetry>): void {
    this.telemetry = { ...this.telemetry, ...this.readHeapMemory(), ...patch };
    this.emitState({ telemetry: { ...this.telemetry } });
  }

  private handleModelProgress(p: ModelProgress): void {
    const alreadyCached = Boolean(this.storage?.models[p.modelId]?.cached);
    const effectiveStatus =
      p.status === 'downloading' && alreadyCached ? 'loading' : p.status;
    const normalized: ModelProgress = { ...p, status: effectiveStatus };

    this.models[p.stage] = normalized;
    const bytesText =
      p.loadedBytes && p.totalBytes
        ? ` (${formatBytes(p.loadedBytes)} / ${formatBytes(p.totalBytes)})`
        : '';
    const shortName = p.modelId.split('/').pop() || p.modelId;
    const detail =
      effectiveStatus === 'loading'
        ? `Loading ${shortName} from cache (${p.progress}%)`
        : effectiveStatus === 'downloading'
          ? `Downloading ${shortName}: ${p.progress}%${bytesText}`
          : effectiveStatus === 'error'
            ? p.error || 'Error'
            : '';
    this.status =
      effectiveStatus === 'error'
        ? 'error'
        : effectiveStatus === 'loading'
          ? 'starting'
          : 'downloading';
    this.statusDetail = detail;
    this.telemetry = {
      ...this.telemetry,
      step:
        effectiveStatus === 'error'
          ? 'error'
          : effectiveStatus === 'loading'
            ? 'loading-cache'
            : 'downloading',
      modelsMemoryState:
        effectiveStatus === 'loading'
          ? 'loading-cache'
          : effectiveStatus === 'downloading'
            ? 'downloading'
            : this.telemetry.modelsMemoryState,
    };
    const progKey = `${p.stage}|${p.modelId}|${effectiveStatus}|${p.progress}`;
    const now = performance.now();
    const isTerminal = p.progress >= 100 || effectiveStatus === 'error';
    if (!isTerminal && progKey === this.lastProgressEmitKey && now - this.lastProgressEmitAt < 180) {
      return;
    }
    this.lastProgressEmitKey = progKey;
    this.lastProgressEmitAt = now;

    this.emitState({
      models: { ...this.models },
      status: this.status,
      statusDetail: this.statusDetail,
      telemetry: { ...this.telemetry },
    });
  }

  getStateSnapshot(): Partial<ExtensionStateSnapshot> {
    return {
      isRunning: this.isRunning,
      isDownloading: this.isDownloading,
      activeTabId: this.activeTabId,
      status: this.status,
      statusDetail: this.statusDetail,
      lastError: this.lastError,
      hardware: this.hardware,
      storage: this.storage,
      models: { ...this.models },
      logs: this.logger.getAll(),
      telemetry: { ...this.telemetry, ...this.readHeapMemory() },
      apiUsage: { ...this.apiUsage },
      audioLevel: this.audioLevel,
      ...(this.auto && { auto: this.auto }),
      comparison: this.comparison,
    };
  }

  private recordApiCall(provider: string, model: string): void {
    const now = Date.now();
    this.apiCallTimestamps.push(now);
    const cutoff = now - 60_000;
    while (this.apiCallTimestamps.length > 0 && this.apiCallTimestamps[0] < cutoff) {
      this.apiCallTimestamps.shift();
    }
    this.apiUsage = {
      ...this.apiUsage,
      provider,
      model,
      requestsSession: this.apiUsage.requestsSession + 1,
      requestsLastMin: this.apiCallTimestamps.length,
    };
    this.emitState({ apiUsage: { ...this.apiUsage } });
  }

  private handleGeminiFailure(stage: 'asr' | 'mt' | 'tts', rawMessage: string): boolean {
    const parsed = parseGeminiRateLimit(rawMessage);
    if (!parsed.isRateLimit) return false;

    if (stage === 'tts' && parsed.isDailyLimit) {
      this.geminiTtsDailyBlocked = true;
      this.apiUsage = {
        ...this.apiUsage,
        dailyLimitHit: true,
        autoFallbackActive: true,
        rateLimitMessage: `${parsed.shortReason} — switched to Local Mana voice`,
      };
      this.log('warn', 'api', this.apiUsage.rateLimitMessage);
      this.emitState({ apiUsage: { ...this.apiUsage } });
      return true;
    }

    const waitSec = Math.min(90, Math.max(5, parsed.retryAfterSec));
    this.geminiTextCooldownUntil = Date.now() + waitSec * 1000;
    this.apiUsage = {
      ...this.apiUsage,
      dailyLimitHit: parsed.isDailyLimit,
      cooldownUntilMs: this.geminiTextCooldownUntil,
      rateLimitMessage: parsed.shortReason,
    };
    this.log('warn', 'api', `Circuit breaker paused Gemini for ${waitSec}s: ${parsed.shortReason}`);
    this.emitState({ apiUsage: { ...this.apiUsage } });
    return true;
  }

  private updateSpeakerGenderFromPcm(pcm16k: Float32Array): void {
    if (!this.settings.autoGenderVoice) return;
    const res = detectSpeakerGender(pcm16k, 16000);
    if (res.gender !== 'unknown' && res.gender !== this.detectedGender) {
      this.detectedGender = res.gender;
      this.updateTelemetry({ detectedGender: res.gender });
      this.log('info', 'voice', `Detected speaker gender: ${res.gender} (${res.f0Hz} Hz)`);
    }
  }

  private resolveGenderAwareVoice(
    provider: 'local' | 'azure' | 'gemini' | 'openai' | 'elevenlabs',
    targetLang: TargetLanguageCode
  ): string {
    const g = this.settings.autoGenderVoice ? this.detectedGender : 'unknown';
    const isFa = isPersianLanguage(targetLang);
    if (provider === 'azure') {
      if (g === 'male') return isFa ? 'fa-IR-FaridNeural' : 'en-US-GuyNeural';
      if (g === 'female') return isFa ? 'fa-IR-DilaraNeural' : 'en-US-JennyNeural';
      return this.settings.azureVoiceName || (isFa ? 'fa-IR-DilaraNeural' : 'en-US-JennyNeural');
    }
    if (provider === 'gemini') {
      if (g === 'male') return 'Puck';
      if (g === 'female') return 'Aoede';
      return this.settings.geminiVoiceName || 'Aoede';
    }
    if (provider === 'openai') {
      if (g === 'male') return 'onyx';
      if (g === 'female') return 'nova';
      return this.settings.openaiVoiceName || 'nova';
    }
    if (provider === 'elevenlabs') {
      // Respect user's explicit custom Iranian voice ID unless auto-gender overrides with built-ins
      if (this.settings.elevenlabsVoiceId === 'custom' && this.settings.elevenlabsCustomVoiceId?.trim()) {
        return this.settings.elevenlabsCustomVoiceId.trim();
      }
      if (g === 'male') return 'pNInz6obpgDQGcFmaJgB'; // Adam
      if (g === 'female') return '21m00Tcm4TlvDq8ikWAM'; // Rachel
      return this.settings.elevenlabsVoiceId || '21m00Tcm4TlvDq8ikWAM';
    }
    // Local Piper voices (honors user's custom Male/Female voice profile selections!)
    if (g === 'male') {
      return isFa
        ? this.settings.maleVoiceId || 'fa_IR-ganji-medium'
        : 'en_US-lessac-medium';
    }
    if (g === 'female') {
      return isFa
        ? this.settings.femaleVoiceId || 'fa_IR-mana-medium'
        : 'en_US-hfc_female-medium';
    }
    return this.settings.ttsModelId;
  }

  clearLogs(): void {
    this.logger.clear();
    this.emitState({ logs: [] });
  }

  async detectHardware(): Promise<HardwareCapabilities> {
    let adapter: GPUAdapter | null = null;
    try {
      adapter = (await navigator.gpu?.requestAdapter()) ?? null;
    } catch {
      // No usable graphics card
    }
    // Some browsers imitate a graphics card on the processor, which is far too slow for models
    const hasWebGPU = adapter !== null && !adapter.info.isFallbackAdapter;
    this.hardware = {
      hasWebGPU,
      hasShaderF16: hasWebGPU && Boolean(adapter?.features.has('shader-f16')),
      deviceMemoryGB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8,
      hardwareConcurrency: navigator.hardwareConcurrency || 4,
    };

    this.storage = await inspectModelCache();
    this.log('info', 'system', 'Hardware & cache scanned', {
      webgpu: hasWebGPU,
      shaderF16: this.hardware.hasShaderF16,
      cores: this.hardware.hardwareConcurrency,
      cachedMB: Math.round(this.storage.totalCachedBytes / (1024 * 1024)),
    });
    this.emitState({ hardware: this.hardware, storage: this.storage });
    return this.hardware;
  }

  async inspectStorage(): Promise<StorageInventory> {
    this.storage = await inspectModelCache();
    this.emitState({ storage: this.storage });
    return this.storage;
  }

  async deleteModel(modelId: string): Promise<StorageInventory> {
    if (this.asrWorker.isReady && this.models.asr.modelId === modelId) {
      await this.asrWorker.call({ type: 'DISPOSE_STAGE', stage: 'asr' });
      this.models.asr = { stage: 'asr', modelId: '', status: 'idle', progress: 0 };
      this.modelsReadyForRun = false;
      this.loadedSignature = null;
    }
    if (this.mtWorker.isReady && this.models.mt.modelId === modelId) {
      await this.mtWorker.call({ type: 'DISPOSE_STAGE', stage: 'mt' });
      this.models.mt = { stage: 'mt', modelId: '', status: 'idle', progress: 0 };
      this.modelsReadyForRun = false;
      this.loadedSignature = null;
    }
    if (this.mtWorker.isReady && this.models.tts.modelId === modelId) {
      await this.mtWorker.call({ type: 'DISPOSE_STAGE', stage: 'tts' });
      this.models.tts = { stage: 'tts', modelId: '', status: 'idle', progress: 0 };
      this.modelsReadyForRun = false;
      this.loadedSignature = null;
    }

    this.storage = await deleteSingleCachedModel(modelId);
    this.log('info', 'storage', `Deleted cached model: ${modelId}`);
    this.emitState({ storage: this.storage, models: { ...this.models } });
    return this.storage;
  }

  private loadedSignature: string | null = null;
  private lastLoadedAsrId = '';
  private lastLoadedMtId = '';
  private downloadToken = 0;
  private cancelCount = 0;
  private activePreloadPromise: Promise<void> | null = null;

  async cancelDownload(): Promise<void> {
    this.cancelCount += 1;
    this.downloadToken += 1;
    this.isDownloading = false;
    this.activePreloadPromise = null;
    this.modelsReadyForRun = false;
    this.loadedSignature = null;
    this.lastLoadedAsrId = '';
    this.lastLoadedMtId = '';
    this.activeLocalVoiceId = '';

    // Terminating active workers immediately aborts all in-flight HF / WebLLM / Piper HTTP fetches
    this.asrWorker.reset();
    this.mtWorker.reset();

    for (const stage of ['asr', 'mt', 'tts'] as const) {
      if (this.models[stage].status === 'downloading' || this.models[stage].status === 'loading') {
        this.models[stage] = { stage, modelId: this.models[stage].modelId, status: 'idle', progress: 0 };
      }
    }
    this.storage = await inspectModelCache();
    this.lastError = null;
    this.log('info', 'models', 'Model download cancelled by user');
    this.updateTelemetry({
      step: this.isRunning ? this.telemetry.step : 'idle',
      modelsMemoryState: 'unloaded',
    });
    this.setStatus(this.isRunning ? this.status : 'idle', '');
    this.emitState({
      isDownloading: false,
      models: { ...this.models },
      storage: this.storage,
      lastError: null,
    });
  }

  private getModelSignature(settings: AvaDubSettings, skipLocalAsr = false): string {
    return [
      skipLocalAsr
        ? 'srt-no-asr'
        : settings.asrProvider === 'local'
          ? settings.asrModelId
          : `api-asr:${settings.asrProvider}`,
      settings.mtProvider === 'local' ? settings.mtModelId : `api-mt:${settings.mtProvider}`,
      this.shouldDub()
        ? settings.ttsProvider === 'local'
          ? settings.ttsModelId
          : `api-tts:${settings.ttsProvider}`
        : 'no-tts',
      settings.targetLang,
    ].join('|');
  }

  async preloadModels(settings: AvaDubSettings, withListening = true): Promise<void> {
    if (this.activePreloadPromise) {
      await this.activePreloadPromise;
    }
    this.cancelRelease();
    this.settings = { ...settings };
    // Captions need no speech recognition, so don't load it while they are used or expected
    const skipLocalAsr =
      !withListening ||
      (this.isRunning &&
        settings.translationSourceMode !== 'live-audio' &&
        (this.scheduler.isActive || this.captionsPending));
    const sig = this.getModelSignature(settings, skipLocalAsr);

    // Instant return if these exact models are already warm in ai-worker RAM!
    if (this.modelsReadyForRun && this.loadedSignature === sig) {
      this.log('info', 'models', 'Models already warm in RAM — instant start');
      return;
    }

    this.activePreloadPromise = this.runPreload(settings, sig, skipLocalAsr).finally(() => {
      this.activePreloadPromise = null;
      this.scheduleRelease();
    });
    return this.activePreloadPromise;
  }

  private async runPreload(
    settings: AvaDubSettings,
    sig: string,
    skipLocalAsr = false
  ): Promise<void> {
    this.isDownloading = true;
    this.lastError = null;
    const myDownloadToken = ++this.downloadToken;

    const hw = this.hardware ?? (await this.detectHardware());
    const needLocalAsr = !skipLocalAsr && settings.asrProvider === 'local';
    const needLocalMt = settings.mtProvider === 'local';
    const needLocalTts = this.shouldDub() && settings.ttsProvider === 'local';

    // Free old worker heaps cleanly when switching models or when SRT mode doesn't need Whisper!
    if (skipLocalAsr && this.asrWorker.isReady) {
      this.asrWorker.reset();
      this.lastLoadedAsrId = '';
      this.log('info', 'models', 'Freed ASR worker RAM (YouTube SRT mode active)');
    } else if (
      needLocalAsr &&
      this.lastLoadedAsrId &&
      this.lastLoadedAsrId !== settings.asrModelId
    ) {
      this.asrWorker.reset();
      this.lastLoadedAsrId = '';
    }

    if (
      needLocalMt &&
      this.lastLoadedMtId &&
      this.lastLoadedMtId !== settings.mtModelId
    ) {
      this.mtWorker.reset();
      this.lastLoadedMtId = '';
      this.activeLocalVoiceId = '';
      this.log('info', 'models', 'Respawned fresh translator worker to free previous LLM memory');
    }

    if (needLocalAsr) await this.asrWorker.ensure();
    if (needLocalMt || needLocalTts) await this.mtWorker.ensure();

    const localIdsToCheck = [
      ...(needLocalAsr ? [settings.asrModelId] : []),
      ...(needLocalMt ? [settings.mtModelId] : []),
      ...(needLocalTts ? [settings.ttsModelId] : []),
    ];
    const anyUncached = localIdsToCheck.some((id) => {
      const info = this.storage?.models[id];
      return info && !info.cached;
    });

    this.emitState({ isDownloading: true, lastError: null });
    this.setStatus(anyUncached ? 'downloading' : 'starting', '');
    const t0 = performance.now();
    this.log('info', 'models', 'Loading selected engines', {
      asr: needLocalAsr
        ? settings.asrModelId
        : skipLocalAsr
          ? 'skipped'
          : `${settings.asrProvider}-api`,
      mt: needLocalMt ? settings.mtModelId : `${settings.mtProvider}-api`,
      tts: !this.shouldDub()
        ? 'skipped'
        : needLocalTts
          ? settings.ttsModelId
          : `${settings.ttsProvider}-api`,
    });

    try {
      if (needLocalAsr) {
        await this.asrWorker.call({
          type: 'PRELOAD_ASR',
          hasWebGPU: hw.hasWebGPU,
          asrModelId: settings.asrModelId,
        });
        this.lastLoadedAsrId = settings.asrModelId;
      } else {
        this.models.asr = {
          stage: 'asr',
          modelId: skipLocalAsr ? 'youtube-srt' : `${settings.asrProvider}-api`,
          status: 'ready',
          progress: 100,
        };
      }

      if (needLocalMt || needLocalTts) {
        const info = await this.mtWorker.call<{
          espeakVoice: string;
          useWebSpeech: boolean;
          neuralEzafeReady?: boolean;
        }>({
          type: 'PRELOAD_MT_TTS',
          hasWebGPU: hw.hasWebGPU,
          mtModelId: settings.mtModelId,
          ttsModelId: settings.ttsModelId,
          sourceLang: settings.sourceLang,
          targetLang: settings.targetLang,
          needMt: needLocalMt,
          needTts: needLocalTts,
        });
        if (needLocalMt) {
          this.lastLoadedMtId = settings.mtModelId;
        }
        if (needLocalTts) {
          this.activeLocalVoiceId = settings.ttsModelId;
          this.espeakVoice = info.espeakVoice || 'fa';
          this.useWebSpeech = Boolean(info.useWebSpeech);
          if (info.neuralEzafeReady) {
            this.log('info', 'g2p', 'Neural Persian Ezafe ONNX (persian-ezafe-albert) active');
          }
        }
      }
      if (!needLocalMt) {
        this.models.mt = {
          stage: 'mt',
          modelId: `${settings.mtProvider}-api`,
          status: 'ready',
          progress: 100,
        };
      }
      if (!needLocalTts && this.shouldDub()) {
        this.models.tts = {
          stage: 'tts',
          modelId: `${settings.ttsProvider}-api`,
          status: 'ready',
          progress: 100,
        };
      }
      if (myDownloadToken !== this.downloadToken) {
        return;
      }
      this.storage = await inspectModelCache();
      this.modelsReadyForRun = true;
      this.loadedSignature = sig;
      this.lastError = null;
      this.updateTelemetry({
        modelsMemoryState: 'warm-ram',
        step: this.isRunning ? 'hearing' : 'idle',
      });
      this.recorder?.addModelLoad(performance.now() - t0);
      this.log('info', 'models', 'All local models ready', {
        loadMs: Math.round(performance.now() - t0),
        cachedMB: Math.round(this.storage.totalCachedBytes / (1024 * 1024)),
      });
      this.emitState({ storage: this.storage, lastError: null });
      if (!this.isRunning) {
        this.setStatus('idle', '');
      }
    } catch (err) {
      if (myDownloadToken !== this.downloadToken) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.modelsReadyForRun = false;
      this.storage = await inspectModelCache();
      this.log('error', 'models', msg);
      this.status = 'error';
      this.statusDetail = msg;
      this.emitState({
        storage: this.storage,
        lastError: msg,
        status: 'error',
        statusDetail: msg,
      });
      throw err;
    } finally {
      this.isDownloading = false;
      this.emitState({ isDownloading: false });
    }
  }

  async startCapture(
    streamId: string,
    tabId: number,
    settings: AvaDubSettings,
    captionsPossible: boolean,
    memory: DeviceMemory | null
  ): Promise<void> {
    await this.stopCapture();
    // The dub goes first: a running Auto test or model comparison ends here
    this.cancelCount += 1;
    const sessionToken = ++this.activeSessionToken;

    const apiKeyOrModelChanged =
      this.settings.geminiApiKey !== settings.geminiApiKey ||
      this.settings.geminiModelId !== settings.geminiModelId ||
      this.settings.geminiTtsModelId !== settings.geminiTtsModelId;

    this.memory = memory;
    this.settings = this.limitToMemory(settings);

    if (apiKeyOrModelChanged) {
      this.geminiTextCooldownUntil = 0;
      this.geminiTtsDailyBlocked = false;
      this.apiUsage = {
        ...this.apiUsage,
        dailyLimitHit: false,
        cooldownUntilMs: 0,
        rateLimitMessage: '',
        autoFallbackActive: false,
      };
      this.emitState({ apiUsage: { ...this.apiUsage } });
    }
    this.activeTabId = tabId;
    this.isRunning = true;
    this.lastError = null;
    this.recentSpoken = [];
    this.scheduler.clear();
    this.currentVideoTimeMs = 0;
    this.currentPlaybackRate = 1.0;
    this.videoPausedByUser = false;
    this.waitingForInitialBuffer = false;
    this.setStatus('starting', 'Connecting tab audio...');
    this.log('info', 'session', 'Starting tab capture', {
      tabId,
      mode: settings.outputMode,
      autoPause: settings.autoPauseVideo,
      smartSync: settings.smartSyncPause,
    });
    this.beginSessionRecord();

    if (settings.autoPauseVideo) {
      this.controlVideo('pause');
    }

    this.chunker.updateConfig({
      rmsThreshold: settings.vadThreshold,
      minSilenceMs: settings.minSilenceMs,
      maxChunkMs: Math.max(4000, Math.round(settings.maxChunkSeconds * 1000)),
    });
    this.pcmScratchLen = 0;
    this.vadFrameQueue = [];

    // Warm up lightweight 639 KB Silero neural VAD in background (energy RMS runs seamlessly until ready)
    void this.sileroVad
      .init(chrome.runtime.getURL('wasm/'))
      .then((ok) => {
        if (ok && sessionToken === this.activeSessionToken) {
          this.sileroVad.resetState();
          this.vadMode = 'silero-v5';
          this.log('info', 'vad', 'Silero neural VAD v5 active (filters music & noise)');
        }
      })
      .catch(() => {
        this.vadMode = 'energy-rms';
      });

    try {
      const constraints: MediaStreamConstraints = {
        audio: {
          mandatory: {
            chromeMediaSource: 'tab',
            chromeMediaSourceId: streamId,
          },
        } as unknown as MediaTrackConstraints,
        video: false,
      };
      this.mediaStream = await navigator.mediaDevices.getUserMedia(constraints);

      this.captureCtx = new AudioContext();
      if (this.captureCtx.state === 'suspended') {
        await this.captureCtx.resume();
      }
      this.playbackQueue.attachAudioContext(this.captureCtx);

      const source = this.captureCtx.createMediaStreamSource(this.mediaStream);
      this.passThroughGain = this.captureCtx.createGain();
      this.passThroughGain.gain.value = 1.0;
      source.connect(this.passThroughGain);
      this.passThroughGain.connect(this.captureCtx.destination);

      const processorUrl = chrome.runtime.getURL('audio-processor.js');
      await this.captureCtx.audioWorklet.addModule(processorUrl);
      this.workletNode = new AudioWorkletNode(
        this.captureCtx,
        'avadub-audio-processor'
      );

      const inputSampleRate = this.captureCtx.sampleRate;
      this.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (!this.isRunning || sessionToken !== this.activeSessionToken) return;
        const pcm16k = downsampleTo16k(event.data, inputSampleRate);
        this.handleIncomingPcm16k(pcm16k, sessionToken);
      };

      source.connect(this.workletNode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.log('error', 'capture', msg);
      this.setStatus('error', msg);
      await this.stopCapture();
      throw err;
    }

    this.captionsPending =
      captionsPossible && settings.translationSourceMode !== 'live-audio';
    void this.prepareSource(sessionToken).catch(async (err) => {
      if (sessionToken === this.activeSessionToken) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastError = msg;
        await this.stopCapture();
        this.setStatus('error', msg);
        this.emitState({ lastError: msg, isRunning: false });
      }
    });
  }

  /**
   * Loads translation and voice, then uses the captions of the video. Only a video
   * without captions gets the larger speech recognition model.
   */
  private async prepareSource(sessionToken: number, modelsLoaded = false): Promise<void> {
    const sourceToken = ++this.sourceToken;
    const isCurrent = () =>
      this.isRunning &&
      sessionToken === this.activeSessionToken &&
      sourceToken === this.sourceToken;
    const captionDeadline = Date.now() + CAPTION_WAIT_MS;

    if (!modelsLoaded) {
      await this.preloadModels(this.settings);
      if (!isCurrent()) return;
      if (!this.modelsReadyForRun) {
        // The download was cancelled, so there is nothing to run
        await this.stopCapture();
        return;
      }
    }
    this.chunker.reset();
    this.applyDuckingVolume();

    if (this.captionsPending && !this.scheduler.isActive) {
      this.setStatus('processing', STATUS_DETAIL.checkingCaptions);
      while (!this.scheduler.isActive && isCurrent() && Date.now() < captionDeadline) {
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!isCurrent()) return;
    }

    if (this.captionsPending && !this.scheduler.isActive) {
      this.captionsPending = false;
      this.log('info', 'session', 'No captions on this video, listening to the audio instead');
      this.setStatus('processing', STATUS_DETAIL.noCaptions);
      await this.preloadModels(this.settings);
      if (!isCurrent()) return;
    }
    this.captionsPending = false;

    // Captions can still arrive while the listening model loads
    if (this.scheduler.isActive) {
      this.startLookAhead();
      return;
    }

    this.recorder?.setSource('live-audio');
    this.log('info', 'session', 'Live audio active (speech detection and recognition)');
    this.setStatus('listening', '');
    if (this.settings.autoPauseVideo) {
      this.controlVideo('play');
    }
  }

  /** Renders the next captions, and holds the video until the first lines are ready. */
  private startLookAhead(): void {
    this.recorder?.setSource('captions');
    if (
      this.settings.autoPauseVideo &&
      !this.scheduler.hasInitialBufferReady(this.currentVideoTimeMs, 3)
    ) {
      this.waitingForInitialBuffer = true;
      this.controlVideo('pause');
      this.setStatus('processing', STATUS_DETAIL.preparing);
    }
    void this.lookAheadLoop(this.activeSessionToken);
  }

  /** Chooses captions or live audio again during a session, e.g. for the next video. */
  private prepareSourceInBackground(modelsLoaded = false): void {
    void this.prepareSource(this.activeSessionToken, modelsLoaded).catch(() => {
      // preloadModels already reported the error
    });
  }

  private beginSessionRecord(): void {
    const { settings } = this;
    const hw = this.hardware;
    this.recorder = new SessionRecorder({
      appVersion: getAppVersion(),
      preset: settings.autoMode ? 'auto' : 'manual',
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
      models: {
        hearing: settings.asrProvider === 'local' ? settings.asrModelId : settings.asrProvider,
        translation: settings.mtProvider === 'local' ? settings.mtModelId : settings.mtProvider,
        voice: !this.shouldDub()
          ? 'off'
          : settings.ttsProvider === 'local'
            ? settings.ttsModelId
            : settings.ttsProvider,
      },
      device: {
        browser: describeBrowser(navigator.userAgent, 'brave' in navigator),
        cores: navigator.hardwareConcurrency || 0,
        memoryGB: hw?.deviceMemoryGB ?? 0,
        webgpu: Boolean(hw?.hasWebGPU),
        shaderF16: Boolean(hw?.hasShaderF16),
      },
    });
    this.checkpointTimer = setInterval(
      () => this.sendSessionRecord(false),
      SESSION_CHECKPOINT_MS
    );
  }

  private finishSessionRecord(): void {
    if (this.checkpointTimer !== null) {
      clearInterval(this.checkpointTimer);
      this.checkpointTimer = null;
    }
    this.sendSessionRecord(true);
    this.recorder = null;
  }

  private sendSessionRecord(finished: boolean): void {
    if (!this.recorder) return;
    this.recorder.addLate(this.scheduler.takeMissedCount());
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_SESSION_RECORD',
      record: this.recorder.toRecord(finished),
    } satisfies RuntimeMessage);
  }

  updateSettings(chosen: AvaDubSettings): void {
    const settings = this.limitToMemory(chosen);
    const modelsChanged =
      this.settings.asrModelId !== settings.asrModelId ||
      this.settings.mtModelId !== settings.mtModelId ||
      this.settings.ttsModelId !== settings.ttsModelId ||
      this.settings.targetLang !== settings.targetLang ||
      this.settings.outputMode !== settings.outputMode ||
      this.settings.asrProvider !== settings.asrProvider ||
      this.settings.mtProvider !== settings.mtProvider ||
      this.settings.ttsProvider !== settings.ttsProvider;
    const sourceModeChanged =
      this.settings.translationSourceMode !== settings.translationSourceMode;

    const apiKeyOrModelChanged =
      this.settings.geminiApiKey !== settings.geminiApiKey ||
      this.settings.geminiModelId !== settings.geminiModelId ||
      this.settings.geminiTtsModelId !== settings.geminiTtsModelId;

    this.settings = settings;

    if (apiKeyOrModelChanged) {
      this.geminiTextCooldownUntil = 0;
      this.geminiTtsDailyBlocked = false;
      this.apiUsage = {
        ...this.apiUsage,
        dailyLimitHit: false,
        cooldownUntilMs: 0,
        rateLimitMessage: '',
        autoFallbackActive: false,
      };
      this.emitState({ apiUsage: { ...this.apiUsage } });
    }

    this.chunker.updateConfig({
      rmsThreshold: settings.vadThreshold,
      minSilenceMs: settings.minSilenceMs,
      maxChunkMs: Math.max(4000, Math.round(settings.maxChunkSeconds * 1000)),
    });

    this.playbackQueue.setVolume(settings.dubVolume);
    this.applyDuckingVolume();

    if (this.isRunning && sourceModeChanged && settings.translationSourceMode === 'live-audio') {
      this.playbackQueue.clear();
      this.scheduler.clear();
      this.waitingForInitialBuffer = false;
      this.captionsPending = false;
      this.modelsReadyForRun = false;
      this.prepareSourceInBackground();
    } else if (this.isRunning && modelsChanged) {
      this.modelsReadyForRun = false;
      const sessionToken = this.activeSessionToken;
      void this.preloadModels(this.settings)
        .then(() => {
          if (this.isRunning && sessionToken === this.activeSessionToken) {
            this.setStatus('listening');
          }
        })
        .catch(() => {
          // preloadModels already reported the error
        });
    }
  }

  async stopCapture(): Promise<void> {
    this.activeSessionToken++;
    this.sourceToken++;
    this.captionsPending = false;
    if (this.pausedVideoForSync) {
      this.controlVideo('resume');
    }
    this.finishSessionRecord();
    this.finishTranslationLog();

    this.isRunning = false;
    this.pendingAudioSegments = [];
    this.pendingTranslations = [];
    this.scheduler.clear();
    this.waitingForInitialBuffer = false;
    this.videoPausedByUser = false;
    this.pcmScratchLen = 0;
    this.vadFrameQueue = [];
    this.sileroVad.resetState();
    this.chunker.reset();
    this.playbackQueue.clear();
    if (typeof speechSynthesis !== 'undefined') {
      speechSynthesis.cancel();
    }

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }

    if (this.passThroughGain) {
      this.passThroughGain.disconnect();
      this.passThroughGain = null;
    }

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }

    if (this.captureCtx) {
      try {
        await this.captureCtx.close();
      } catch {
        // Ignore close errors
      }
      this.captureCtx = null;
    }

    this.activeTabId = null;
    this.isSpeakingDub = false;
    this.audioLevel = 0;
    if (!this.isDownloading) {
      this.setStatus('idle', '');
      this.updateTelemetry({ step: 'idle' });
    }
    this.emitState({ isRunning: false, activeTabId: null, audioLevel: 0 });
    this.scheduleRelease();
  }

  /** Auto takes the small translator for this video when a large model has no room. */
  private limitToMemory(settings: AvaDubSettings): AvaDubSettings {
    const isLoaded = this.lastLoadedMtId === settings.mtModelId;
    if (
      !settings.autoMode ||
      settings.mtProvider !== 'local' ||
      hasRoomForModel(settings.mtModelId, this.memory, isLoaded)
    ) {
      return settings;
    }
    this.log('info', 'models', 'Little free memory, using the small translator', {
      freeMB: this.memory?.freeMB,
    });
    return { ...settings, mtModelId: FIREFOX_MODEL_ID };
  }

  /** True while a dub, a download, the Auto test or a comparison needs the models. */
  private get isBusy(): boolean {
    return (
      this.isRunning ||
      this.isDownloading ||
      this.comparison.phase === 'running' ||
      ['checking', 'downloading', 'testing'].includes(this.auto?.phase ?? 'idle')
    );
  }

  private cancelRelease(): void {
    if (this.releaseTimer !== null) clearTimeout(this.releaseTimer);
    this.releaseTimer = null;
  }

  /** Gives the memory back some minutes after the last use. The downloads stay. */
  private scheduleRelease(): void {
    this.cancelRelease();
    this.releaseTimer = setTimeout(() => {
      if (this.isBusy) return;
      this.unloadModels();
      this.log('info', 'models', 'Freed the memory of unused models');
    }, RELEASE_AFTER_MS);
  }

  private unloadModels(): void {
    this.asrWorker.reset();
    this.mtWorker.reset();
    this.modelsReadyForRun = false;
    this.loadedSignature = null;
    this.lastLoadedAsrId = '';
    this.lastLoadedMtId = '';
    this.activeLocalVoiceId = '';
    for (const stage of ['asr', 'mt', 'tts'] as const) {
      this.models[stage] = { stage, modelId: '', status: 'idle', progress: 0 };
    }
    this.updateTelemetry({ modelsMemoryState: 'unloaded', step: 'idle' });
    this.emitState({ models: { ...this.models } });
  }

  /** Developer mode writes one log for each video. */
  private beginTranslationLog(pack: VideoContextPack | null): void {
    this.finishTranslationLog();
    if (!this.settings.developerMode) return;
    const { settings, hardware } = this;
    const nameEngine = (provider: string, modelId: string) =>
      provider === 'local' ? modelId : provider;
    this.translationLog = {
      kind: 'avadub-translation-log',
      appVersion: getAppVersion(),
      createdAt: new Date().toISOString(),
      video: {
        id: pack?.videoId ?? '',
        title: pack?.title ?? '',
        glossary: pack?.glossary ?? [],
      },
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
      models: {
        asr: pack ? 'captions' : nameEngine(settings.asrProvider, settings.asrModelId),
        mt: nameEngine(settings.mtProvider, settings.mtModelId),
        tts: nameEngine(settings.ttsProvider, settings.ttsModelId),
      },
      device: {
        cores: hardware?.hardwareConcurrency ?? 0,
        memoryGB: hardware?.deviceMemoryGB ?? 0,
        webgpu: Boolean(hardware?.hasWebGPU),
      },
      lines: [],
    };
  }

  private logTranslation(atMs: number, source: string, text: string, ms: number): void {
    if (!this.translationLog) return;
    // The model in use can differ from the chosen one, for example after a graphics card error
    const modelId =
      this.settings.mtProvider === 'local' ? this.models.mt.modelId : this.settings.mtProvider;
    addTranslation(this.translationLog, { atMs, source }, modelId, { text, ms });
  }

  private finishTranslationLog(): void {
    if (this.translationLog?.lines.length) this.sendTranslationLog(this.translationLog);
    this.translationLog = null;
  }

  private sendTranslationLog(log: TranslationLog): void {
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_TRANSLATION_LOG',
      log,
    } satisfies RuntimeMessage);
  }

  private setComparison(patch: Partial<ComparisonState>): void {
    this.comparison = { ...this.comparison, ...patch };
    this.emitState({ comparison: this.comparison });
  }

  /** Runs the same lines through several translation models and adds the results to the log. */
  async compareModels(
    settings: AvaDubSettings,
    log: TranslationLog,
    modelIds: string[]
  ): Promise<void> {
    if (this.isBusy) return;
    const lines = pickLinesToCompare(log);
    const cancelCount = this.cancelCount;
    const sourceLang = log.sourceLang === 'auto' ? 'en' : log.sourceLang;
    this.setComparison({ phase: 'running', done: 0, total: lines.length * modelIds.length });
    try {
      for (const mtModelId of modelIds) {
        this.setComparison({ modelId: mtModelId });
        // Only the translation is compared, so no voice is loaded
        await this.preloadModels(
          { ...settings, mtProvider: 'local', mtModelId, outputMode: 'subtitles', enableDubbing: false },
          false
        );
        for (const { atSec, source } of lines) {
          if (cancelCount !== this.cancelCount) throw new Error('Cancelled');
          const start = performance.now();
          const text = await this.runTranslate(
            source,
            sourceLang as Exclude<LanguageCode, 'auto'>,
            log.targetLang as TargetLanguageCode,
            { title: log.video.title, glossary: log.video.glossary }
          );
          const ms = Math.round(performance.now() - start);
          addTranslation(log, { atMs: atSec * 1000, source }, this.models.mt.modelId, { text, ms });
          this.setComparison({ done: this.comparison.done + 1 });
        }
      }
      this.sendTranslationLog(log);
      this.setComparison({ phase: 'done' });
    } catch (err) {
      const isCancelled = cancelCount !== this.cancelCount;
      if (!isCancelled) {
        this.lastError = err instanceof Error ? err.message : String(err);
        this.log('error', 'comparison', this.lastError);
        this.emitState({ lastError: this.lastError });
      }
      this.setComparison({ phase: isCancelled ? 'idle' : 'error' });
    } finally {
      if (!this.isRunning) {
        this.settings = settings;
        this.unloadModels();
      }
    }
  }

  async checkModelLink(link: string): Promise<unknown> {
    await this.asrWorker.ensure();
    return this.asrWorker.call({ type: 'CHECK_MODEL_LINK', link });
  }

  private setAuto(phase: AutoPhase, result: AutoResult | null = null): void {
    this.auto = { phase, result };
    this.emitState({ auto: this.auto });
  }

  /** Finds the best setup for this computer. The background worker saves it. */
  async runAuto(
    settings: AvaDubSettings,
    memory: DeviceMemory | null,
    allowLargeDownload: boolean
  ): Promise<void> {
    if (this.isBusy) return;
    const cancelCount = this.cancelCount;
    const stopIfCancelled = () => {
      if (cancelCount !== this.cancelCount) throw new Error('Cancelled');
    };
    try {
      const choice = await chooseSetup(settings, memory, allowLargeDownload, {
        setPhase: (phase) => this.setAuto(phase),
        detectHardware: () => this.detectHardware(),
        isDownloaded: (modelId) => Boolean(this.storage?.models[modelId]?.cached),
        load: async (candidate) => {
          stopIfCancelled();
          await this.preloadModels(candidate, false);
          stopIfCancelled();
        },
        measureWork: (candidate) => this.measureWork(candidate, stopIfCancelled),
        measureGraphicsSpeed,
      });
      this.log('info', 'auto', 'Setup chosen', {
        preset: choice.result.presetId,
        workPerSpeechSecond: choice.result.workPerSpeechSecond,
        upgrade: choice.result.upgrade?.presetId ?? 'none',
      });
      await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_AUTO_DONE',
        settings: choice.settings,
        result: choice.result,
      } satisfies RuntimeMessage);
      this.setAuto('done', choice.result);
    } catch (err) {
      if (cancelCount !== this.cancelCount) {
        this.setAuto('idle');
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.log('error', 'auto', msg);
      this.emitState({ lastError: msg });
      this.setAuto('error');
    }
  }

  /** Seconds of work per second of speech, measured like a video with captions. */
  private async measureWork(
    settings: AvaDubSettings,
    stopIfCancelled: () => void
  ): Promise<number | null> {
    const isPersian = isPersianLanguage(settings.targetLang);
    const [warmUp, ...lines] = isPersian ? TEST_LINES.en : TEST_LINES.fa;
    const process = async (line: string) => {
      const text = await this.runTranslate(line, isPersian ? 'en' : 'fa', settings.targetLang);
      if (settings.enableDubbing) {
        await this.runSynthesizeWav(text, settings.targetLang, settings.dubRate);
      }
      stopIfCancelled();
    };
    await process(warmUp);
    const start = performance.now();
    for (const line of lines) await process(line);
    const workSeconds = (performance.now() - start) / 1000;
    if (this.models.mt.modelId !== settings.mtModelId) return null;
    const words = lines.join(' ').split(' ').length;
    return Math.round((workSeconds / (words / SPOKEN_WORDS_PER_SECOND)) * 100) / 100;
  }

  async clearModelCache(): Promise<StorageInventory> {
    if (this.asrWorker.isReady) {
      await this.asrWorker.call({ type: 'DISPOSE_STAGE', stage: 'all' });
    }
    if (this.mtWorker.isReady) {
      await this.mtWorker.call({ type: 'DISPOSE_STAGE', stage: 'all' });
    }
    this.modelsReadyForRun = false;
    this.loadedSignature = null;
    this.updateTelemetry({ modelsMemoryState: 'unloaded', step: 'idle' });
    this.storage = await clearAllCachedModels();

    this.models = {
      asr: { stage: 'asr', modelId: '', status: 'idle', progress: 0 },
      mt: { stage: 'mt', modelId: '', status: 'idle', progress: 0 },
      tts: { stage: 'tts', modelId: '', status: 'idle', progress: 0 },
    };
    this.log('info', 'storage', 'Cleared all cached local models');
    this.emitState({ models: { ...this.models }, storage: this.storage });
    return this.storage;
  }

  private applyDuckingVolume(): void {
    if (!this.passThroughGain || !this.captureCtx) return;
    if (!this.modelsReadyForRun || !this.shouldDub()) {
      this.passThroughGain.gain.setTargetAtTime(1.0, this.captureCtx.currentTime, 0.08);
      return;
    }
    // Cinema-style smooth ducking: when Look-Ahead is active, restore full video volume (1.0)
    // between dubbed lines so background music & SFX shine through naturally!
    const idleGain = this.scheduler.isActive
      ? 1.0
      : Math.max(this.settings.originalVolume, 0.55);
    const targetGain = this.isSpeakingDub ? this.settings.originalVolume : idleGain;

    this.passThroughGain.gain.setTargetAtTime(
      Math.max(0, Math.min(1, targetGain)),
      this.captureCtx.currentTime,
      0.08
    );
  }

  private isDuplicateRecentPhrase(text: string): boolean {
    const now = Date.now();
    const norm = text.toLowerCase().trim();
    this.recentSpoken = this.recentSpoken.filter((item) => now - item.ts < 15000);
    const dup = this.recentSpoken.some(
      (item) => item.text === norm || (norm.length > 10 && item.text.includes(norm))
    );
    if (!dup) {
      this.recentSpoken.push({ text: norm, ts: now });
    }
    return dup;
  }

  private handleIncomingPcm16k(pcm16k: Float32Array, sessionToken: number): void {
    // Fast bypass: during YouTube SRT Look-Ahead (without auto-gender), skip neural VAD & chunking (>90% less CPU!)
    if (this.scheduler.isActive && !this.settings.autoGenderVoice) {
      const now = Date.now();
      if (now - this.lastLevelEmit > 150) {
        this.emitAudioLevel(computeRms(pcm16k));
      }
      return;
    }

    if (!this.sileroVad.isReady) {
      const { rms, segment } = this.chunker.push(pcm16k);
      this.emitAudioLevel(rms);
      this.maybeEnqueueSegment(segment);
      return;
    }

    // Grow scratch buffer only on rare oversized callback; normal path is 0 allocations
    const needed = this.pcmScratchLen + pcm16k.length;
    if (needed > this.pcmScratch.length) {
      const grown = new Float32Array(Math.max(needed, this.pcmScratch.length * 2));
      grown.set(this.pcmScratch.subarray(0, this.pcmScratchLen), 0);
      this.pcmScratch = grown;
    }
    this.pcmScratch.set(pcm16k, this.pcmScratchLen);
    this.pcmScratchLen = needed;

    // Slice exact 512-sample (32 ms) frames for Silero VAD v5
    let offset = 0;
    while (offset + SILERO_FRAME_SAMPLES <= this.pcmScratchLen) {
      this.vadFrameQueue.push(
        this.pcmScratch.slice(offset, offset + SILERO_FRAME_SAMPLES)
      );
      offset += SILERO_FRAME_SAMPLES;
    }
    const rem = this.pcmScratchLen - offset;
    if (rem > 0 && offset > 0) {
      this.pcmScratch.copyWithin(0, offset, this.pcmScratchLen);
    }
    this.pcmScratchLen = rem;

    // Cap backlog so VAD never lags real time
    if (this.vadFrameQueue.length > 40) {
      this.vadFrameQueue.splice(0, this.vadFrameQueue.length - 40);
    }

    if (!this.isRunningVad) {
      void this.drainVadQueue(sessionToken);
    }
  }

  private async drainVadQueue(sessionToken: number): Promise<void> {
    if (this.isRunningVad) return;
    this.isRunningVad = true;

    try {
      while (
        this.isRunning &&
        sessionToken === this.activeSessionToken &&
        this.vadFrameQueue.length > 0
      ) {
        const frame = this.vadFrameQueue.shift();
        if (!frame) continue;
        let speechProb: number | undefined;
        if (this.sileroVad.isReady) {
          try {
            speechProb = await this.sileroVad.detectFrame(frame);
          } catch {
            speechProb = undefined;
          }
        }
        const { rms, segment } = this.chunker.push(frame, speechProb);
        this.emitAudioLevel(rms);
        this.maybeEnqueueSegment(segment);
      }
    } finally {
      this.isRunningVad = false;
    }
  }

  private emitAudioLevel(rms: number): void {
    const now = Date.now();
    if (now - this.lastLevelEmit > 150) {
      this.lastLevelEmit = now;
      const nextLevel = Math.min(1, Math.round(rms * 800) / 100);
      // Skip redundant silence / micro-jitter IPC emits so MV3 Service Worker stays quiet
      if (
        Math.abs(nextLevel - this.lastEmittedAudioLevel) < 0.025 &&
        !(nextLevel === 0 && this.lastEmittedAudioLevel > 0)
      ) {
        return;
      }
      this.audioLevel = nextLevel;
      this.lastEmittedAudioLevel = nextLevel;
      this.emitState({ audioLevel: this.audioLevel });
    }
  }

  private maybeEnqueueSegment(segment: Float32Array | null): void {
    if (!segment || !this.modelsReadyForRun || this.captionsPending) return;
    // Detect speaker vocal pitch (<1 ms) for optional Male/Female voice auto-switching
    this.updateSpeakerGenderFromPcm(segment);
    // When Hybrid YouTube Look-Ahead is active, pre-rendered full sentences handle dubbing with 0s lag
    if (this.scheduler.isActive) return;
    // Tab capture never hears our offscreen dub playback; only gate mic mode to prevent echo
    if (this.settings.audioSource === 'mic' && this.isSpeakingDub) return;
    const ytActive =
      this.settings.useYoutubeCaptions && Date.now() - this.lastYtCaptionAt < 6500;
    const canListen =
      this.settings.asrProvider !== 'local' || this.lastLoadedAsrId === this.settings.asrModelId;
    if (!ytActive && canListen) {
      this.enqueueSegment(segment);
    }
  }

  handleVideoTranscript(pack: VideoContextPack): void {
    if (!this.isRunning) return;
    // Respect explicit user choice: if user selected Live Audio mode, ignore SRT transcript!
    if (this.settings.translationSourceMode === 'live-audio') return;
    const prev = this.scheduler.getPack();
    if (prev && prev.videoId === pack.videoId && prev.cues.length === pack.cues.length) {
      return;
    }

    this.recorder?.addLate(this.scheduler.takeMissedCount());
    this.beginTranslationLog(pack);
    this.scheduler.setPack(pack);
    this.scheduler.handleSeek(this.currentVideoTimeMs);
    this.batchTranslations.clear();
    this.pendingAudioSegments = [];
    this.pendingTranslations = [];
    this.log('info', 'lookahead', 'YouTube full-sentence transcript loaded', {
      cues: pack.cues.length,
      glossary: pack.glossary.slice(0, 5).join(', '),
    });
    this.applyDuckingVolume();

    if (this.modelsReadyForRun) {
      this.startLookAhead();
    }
  }

  handleVideoSync(sync: VideoSyncPayload, memory: DeviceMemory | null = null): void {
    if (!this.isRunning) return;
    const prevTime = this.currentVideoTimeMs;
    this.currentVideoTimeMs = sync.currentTimeMs;
    this.currentPlaybackRate = Math.max(0.5, Math.min(2.5, sync.playbackRate || 1.0));
    this.videoPausedByUser = sync.paused;

    if (sync.event === 'navigate') {
      this.playbackQueue.clear();
      this.scheduler.clear();
      this.waitingForInitialBuffer = false;
      this.log('info', 'video', 'Detected next video navigation — reset buffer');
      this.memory = memory;
      const limited = this.limitToMemory(this.settings);
      if (limited !== this.settings) {
        this.settings = limited;
        this.modelsReadyForRun = false;
      }
      if (this.settings.translationSourceMode !== 'live-audio') {
        this.captionsPending = true;
        this.prepareSourceInBackground(this.modelsReadyForRun);
      }
      return;
    }

    if (sync.event === 'pause') {
      this.playbackQueue.clear();
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
      this.setStatus('listening', STATUS_DETAIL.paused);
      return;
    }

    if (sync.event === 'seeked' || Math.abs(sync.currentTimeMs - prevTime) > 2500) {
      this.playbackQueue.clear();
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
      this.scheduler.handleSeek(sync.currentTimeMs);
      if (!sync.paused && this.scheduler.isActive && this.modelsReadyForRun) {
        const due = this.scheduler.popDueCue(sync.currentTimeMs);
        if (due) this.playRenderedLookAheadCue(due);
        void this.lookAheadLoop(this.activeSessionToken);
      }
      return;
    }

    if (!sync.paused && this.scheduler.isActive && this.modelsReadyForRun) {
      const due = this.scheduler.popDueCue(sync.currentTimeMs);
      if (due) {
        this.playRenderedLookAheadCue(due);
      }
      if (!this.isLookAheadBusy) {
        void this.lookAheadLoop(this.activeSessionToken);
      }
    }
  }

  private async lookAheadLoop(sessionToken: number): Promise<void> {
    if (this.isLookAheadBusy) return;
    this.isLookAheadBusy = true;

    try {
      while (
        this.isRunning &&
        sessionToken === this.activeSessionToken &&
        this.modelsReadyForRun &&
        this.scheduler.isActive
      ) {
        const nextCue = this.scheduler.pickNextCueToRender(this.currentVideoTimeMs);
        if (!nextCue) break;

        // If Gemini is on 429 cooldown, sleep quietly instead of spamming errors
        if (
          this.settings.mtProvider === 'gemini' &&
          Date.now() < this.geminiTextCooldownUntil
        ) {
          const waitMs = Math.min(3000, this.geminiTextCooldownUntil - Date.now());
          await new Promise((r) => setTimeout(r, Math.max(400, waitMs)));
          continue;
        }

        // Batch-translate up to 5 upcoming cues in 1 single Gemini call (5x less API usage!)
        if (
          this.settings.mtProvider === 'gemini' &&
          !this.batchTranslations.has(nextCue.index)
        ) {
          const pack = this.scheduler.getPack();
          if (pack) {
            const batchCues = pack.cues
              .filter(
                (c) =>
                  c.index >= nextCue.index &&
                  c.index < nextCue.index + 5 &&
                  !this.batchTranslations.has(c.index)
              )
              .slice(0, 5);
            if (batchCues.length > 1) {
              const effSrc: Exclude<LanguageCode, 'auto'> =
                this.settings.sourceLang === 'auto'
                  ? resolveCaptionLang(pack.lang)
                  : this.settings.sourceLang;
              try {
                this.recordApiCall('gemini', this.settings.geminiModelId || 'gemini-2.5-flash-lite');
                const batchStart = performance.now();
                const translatedLines = await geminiTranslateBatch(
                  this.settings.geminiApiKey,
                  batchCues.map((c) => c.text),
                  effSrc,
                  this.settings.targetLang,
                  {
                    title: pack.title,
                    glossary: mergeGlossaryTerms(
                      this.settings.customGlossaryText,
                      pack.glossary
                    ),
                  },
                  this.settings.geminiModelId
                );
                this.batchShareMs = (performance.now() - batchStart) / batchCues.length;
                batchCues.forEach((c, idx) => {
                  if (translatedLines[idx]) {
                    this.batchTranslations.set(c.index, translatedLines[idx]);
                  }
                });
              } catch (batchErr) {
                const bMsg = batchErr instanceof Error ? batchErr.message : String(batchErr);
                if (this.handleGeminiFailure('mt', bMsg)) {
                  continue;
                }
                // Non-rate-limit format mismatch: fall back gracefully to single-line translate
              }
            }
          }
        }

        this.scheduler.markInFlight(nextCue.index);
        const renderedPack = this.scheduler.getPack();

        try {
          const rendered = await this.renderLookAheadCue(nextCue, sessionToken);
          // The next video started meanwhile: this line belongs to the old one
          if (renderedPack !== this.scheduler.getPack()) continue;
          if (rendered && sessionToken === this.activeSessionToken) {
            this.scheduler.storeRendered(rendered);
            const bufSec = Math.round(
              this.scheduler.getBufferedAheadMs(this.currentVideoTimeMs) / 1000
            );
            this.recorder?.addBufferSample(bufSec);
            if (this.waitingForInitialBuffer) {
              if (this.scheduler.hasInitialBufferReady(this.currentVideoTimeMs, 3)) {
                this.waitingForInitialBuffer = false;
                this.setStatus('listening', `Buffered +${bufSec}s ahead`);
                this.log('info', 'lookahead', 'Initial dub buffer ready — resuming video', {
                  bufferedSec: bufSec,
                });
                this.controlVideo('play');
                const dueNow = this.scheduler.popDueCue(this.currentVideoTimeMs);
                if (dueNow) this.playRenderedLookAheadCue(dueNow);
              } else {
                this.setStatus('processing', `Preparing Persian dub (+${bufSec}s)...`);
              }
            } else if (!this.videoPausedByUser) {
              const dueNow = this.scheduler.popDueCue(this.currentVideoTimeMs);
              if (dueNow) this.playRenderedLookAheadCue(dueNow);
              if (!this.isSpeakingDub) {
                this.setStatus('listening', bufSec > 0 ? `Buffered +${bufSec}s` : '');
              }
            }
          } else if (
            sessionToken !== this.activeSessionToken ||
            Date.now() < this.geminiTextCooldownUntil
          ) {
            // Stopped, or waiting for a rate limit: this line is not at fault
            this.scheduler.unmarkInFlight(nextCue.index);
          } else {
            this.noteFailedCue(nextCue.index, 'empty translation');
          }
        } catch (err) {
          if (renderedPack !== this.scheduler.getPack()) continue;
          const msg = err instanceof Error ? err.message : String(err);
          const isWasmCrash =
            msg.includes('Aborted') ||
            msg.includes('failed to allocate') ||
            msg.includes('out of memory') ||
            msg.includes('memory access out of bounds');
          if (isWasmCrash) {
            this.scheduler.unmarkInFlight(nextCue.index);
            this.mtWorker.reset();
            this.loadedSignature = null;
            this.lastLoadedMtId = '';
            this.activeLocalVoiceId = '';
            this.modelsReadyForRun = false;
            const friendly = `Memory limit hit while running ${this.settings.mtModelId} — worker reset. Choose the Light setup or reload.`;
            this.lastError = friendly;
            this.log('error', 'lookahead', friendly);
            this.emitState({ lastError: friendly });
            break;
          }
          this.noteFailedCue(nextCue.index, msg);
          break;
        }
      }
    } finally {
      this.isLookAheadBusy = false;
      if (this.waitingForInitialBuffer && sessionToken === this.activeSessionToken) {
        this.waitingForInitialBuffer = false;
        this.controlVideo('play');
      }
    }
  }

  private noteFailedCue(index: number, reason: string): void {
    const skipped = this.scheduler.markFailed(index);
    if (skipped) this.recorder?.addSkipped();
    this.log(
      'warn',
      'lookahead',
      `Line #${index} ${skipped ? 'skipped' : 'failed, trying once more'}: ${reason}`
    );
  }

  private async runTranslate(
    text: string,
    sourceLang: Exclude<LanguageCode, 'auto'>,
    targetLang: TargetLanguageCode,
    videoContext?: { title?: string; glossary?: string[] }
  ): Promise<string> {
    const mergedGlossary = mergeGlossaryTerms(
      this.settings.customGlossaryText,
      videoContext?.glossary
    );
    const enrichedContext =
      videoContext?.title || mergedGlossary.length > 0
        ? { title: videoContext?.title, glossary: mergedGlossary }
        : undefined;

    if (this.settings.mtProvider === 'gemini') {
      if (Date.now() < this.geminiTextCooldownUntil) {
        return '';
      }
      try {
        const model = this.settings.geminiModelId || 'gemini-2.5-flash-lite';
        this.recordApiCall('gemini', model);
        return await geminiTranslateText(
          this.settings.geminiApiKey,
          text,
          sourceLang,
          targetLang,
          enrichedContext,
          model
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (this.handleGeminiFailure('mt', msg)) return '';
        throw err;
      }
    }
    if (this.settings.mtProvider === 'openai') {
      this.recordApiCall('openai', 'gpt-4o-mini');
      return openaiTranslateText(
        this.settings.openaiApiKey,
        text,
        sourceLang,
        targetLang,
        enrichedContext
      );
    }
    await this.mtWorker.ensure();
    return this.mtWorker.call<string>({
      type: 'TRANSLATE',
      text,
      sourceLang,
      targetLang,
      videoContext: enrichedContext,
    });
  }

  private async runSynthesizeWav(
    translatedText: string,
    targetLang: TargetLanguageCode,
    baseRate: number,
    sourceDurationMs = 0,
    queueDepth = 0,
    maxRate = 1.35
  ): Promise<{ wavBuffer: ArrayBuffer | null; effectiveRate: number }> {
    const isPersian = isPersianLanguage(targetLang);
    const persianDialect = targetLang === 'prs' ? 'prs' : 'fa';
    const textWithGlossary = applyGlossaryPronunciation(
      translatedText,
      this.settings.customGlossaryText
    );
    const cleanForCloud = isPersian
      ? stripPersianDiacritics(textWithGlossary)
      : textWithGlossary;

    if (this.settings.ttsProvider === 'gemini' && !this.geminiTtsDailyBlocked) {
      const ttsModel = this.settings.geminiTtsModelId || 'gemini-2.5-flash-preview-tts';
      const voiceName = this.resolveGenderAwareVoice('gemini', targetLang);
      try {
        this.recordApiCall('gemini', ttsModel);
        const wav = await geminiSynthesizeSpeech(
          this.settings.geminiApiKey,
          cleanForCloud,
          targetLang,
          voiceName,
          ttsModel
        );
        return { wavBuffer: wav, effectiveRate: 1.0 };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (this.handleGeminiFailure('tts', msg)) {
          // Daily limit hit -> fall through immediately to Local Piper Mana voice below!
          if (!this.geminiTtsDailyBlocked) {
            return { wavBuffer: null, effectiveRate: baseRate };
          }
        } else {
          throw err;
        }
      }
    }
    if (this.settings.ttsProvider === 'azure') {
      const voiceName = this.resolveGenderAwareVoice('azure', targetLang);
      this.recordApiCall('azure', voiceName);
      const mp3 = await azureSynthesizeSpeech(
        this.settings.azureSpeechKey,
        this.settings.azureSpeechRegion,
        cleanForCloud,
        voiceName,
        baseRate
      );
      return { wavBuffer: mp3, effectiveRate: 1.0 };
    }
    if (this.settings.ttsProvider === 'openai') {
      this.recordApiCall('openai', 'tts-1');
      const voiceName = this.resolveGenderAwareVoice('openai', targetLang);
      const wav = await openaiSynthesizeSpeech(
        this.settings.openaiApiKey,
        cleanForCloud,
        voiceName,
        baseRate
      );
      return { wavBuffer: wav, effectiveRate: 1.0 };
    }
    if (this.settings.ttsProvider === 'elevenlabs') {
      this.recordApiCall('elevenlabs', 'eleven_multilingual_v2');
      const voiceId = this.resolveGenderAwareVoice('elevenlabs', targetLang);
      const mp3 = await elevenlabsSynthesizeSpeech(
        this.settings.elevenlabsApiKey,
        cleanForCloud,
        voiceId,
        this.settings.elevenlabsCustomVoiceId
      );
      return { wavBuffer: mp3, effectiveRate: 1.0 };
    }

    if (this.useWebSpeech && !this.geminiTtsDailyBlocked) {
      return { wavBuffer: null, effectiveRate: baseRate };
    }

    await this.mtWorker.ensure();
    // Auto-switch local Piper voice when autoGenderVoice is active OR when falling back from capped Gemini TTS
    const desiredLocalVoice = this.geminiTtsDailyBlocked
      ? isPersian
        ? DEFAULT_PERSIAN_VOICE
        : DEFAULT_ENGLISH_VOICE
      : this.resolveGenderAwareVoice('local', targetLang);

    if (
      desiredLocalVoice &&
      desiredLocalVoice !== 'browser-speech-synthesis' &&
      desiredLocalVoice !== this.activeLocalVoiceId
    ) {
      const info = await this.mtWorker.call<{ espeakVoice: string; useWebSpeech: boolean }>({
        type: 'INIT_TTS_ONLY',
        ttsModelId: desiredLocalVoice,
        targetLang,
      });
      this.activeLocalVoiceId = desiredLocalVoice;
      this.espeakVoice = info.espeakVoice || (isPersian ? 'fa' : 'en-us');
      this.useWebSpeech = Boolean(info.useWebSpeech);
      if (this.useWebSpeech) return { wavBuffer: null, effectiveRate: baseRate };
    }
    let prepared = textWithGlossary;
    if (isPersian) {
      // Layer 1: Real neural Persian Ezafe ONNX (abreza/persian-ezafe-albert, ~75 ms)
      const withNeuralEzafe = await this.mtWorker.call<string>({
        type: 'ADD_NEURAL_EZAFE',
        text: textWithGlossary,
      });
      // Layer 2: Dialect-aware Iranian/Dari phonology, colloquialization & spoken numbers
      prepared = preparePersianForTts(withNeuralEzafe, persianDialect);
    }

    if (!prepared) return { wavBuffer: null, effectiveRate: baseRate };
    const phonemeIds = await this.phonemizeText(prepared);
    if (phonemeIds.length === 0) return { wavBuffer: null, effectiveRate: baseRate };

    const effectiveRate =
      sourceDurationMs > 0
        ? computeAutoFitRate({
            baseRate,
            sourceDurationMs,
            phonemeCount: phonemeIds.length,
            avgPhonemesPerSec: this.avgPhonemesPerSec,
            queueDepth,
            maxRate,
          })
        : baseRate;

    const wavBuffer = await this.mtWorker.call<ArrayBuffer>({
      type: 'SYNTHESIZE_PHONEMES',
      phonemeIds,
      rate: effectiveRate,
    });

    if (wavBuffer.byteLength > 44) {
      const view = new DataView(wavBuffer);
      const wavSampleRate = view.getUint32(24, true) || 22050;
      const wavSec = (wavBuffer.byteLength - 44) / (2 * wavSampleRate);
      if (wavSec > 0.2) {
        const observedBasePps = phonemeIds.length / (wavSec * effectiveRate);
        if (observedBasePps > 5 && observedBasePps < 30) {
          this.avgPhonemesPerSec = this.avgPhonemesPerSec * 0.75 + observedBasePps * 0.25;
        }
      }
    }

    return { wavBuffer, effectiveRate };
  }

  private async renderLookAheadCue(
    cue: TimedSentenceCue,
    sessionToken: number
  ): Promise<RenderedLookAheadCue | null> {
    const startedAt = performance.now();
    const pack = this.scheduler.getPack();
    const effectiveSource: Exclude<LanguageCode, 'auto'> =
      this.settings.sourceLang === 'auto'
        ? resolveCaptionLang(pack?.lang)
        : this.settings.sourceLang;

    const mtStart = performance.now();
    const cachedBatch = this.batchTranslations.get(cue.index);
    let batchShareMs = 0;
    let translatedText: string;
    if (cachedBatch) {
      translatedText = cachedBatch;
      batchShareMs = this.batchShareMs;
      this.batchTranslations.delete(cue.index);
    } else {
      translatedText = await this.runTranslate(
        cue.text,
        effectiveSource,
        this.settings.targetLang,
        pack ? { title: pack.title, glossary: pack.glossary } : undefined
      );
    }
    const mtMs = Math.round(performance.now() - mtStart + batchShareMs);
    this.logTranslation(cue.startMs, cue.text, translatedText, mtMs);
    if (!translatedText || sessionToken !== this.activeSessionToken) return null;

    let wavBuffer: ArrayBuffer | null = null;
    let effectiveRate = this.settings.dubRate;
    let ttsMs = 0;

    if (this.shouldDub()) {
      const ttsStart = performance.now();
      const scaledWindowMs = Math.round(
        (cue.endMs - cue.startMs) / this.currentPlaybackRate
      );
      const synth = await this.runSynthesizeWav(
        translatedText,
        this.settings.targetLang,
        this.settings.dubRate * this.currentPlaybackRate,
        scaledWindowMs,
        0,
        1.4
      );
      wavBuffer = synth.wavBuffer;
      effectiveRate = synth.effectiveRate;
      ttsMs = Math.round(performance.now() - ttsStart);
    }

    this.updateTelemetry({ lastMtMs: mtMs, lastTtsMs: ttsMs });
    this.recorder?.addLine({
      translationMs: mtMs,
      voiceMs: ttsMs,
      speechMs: cue.endMs - cue.startMs,
      speedUp: effectiveRate,
    });
    const displayText = isPersianLanguage(this.settings.targetLang)
      ? stripPersianDiacritics(translatedText)
      : translatedText;
    return {
      cue,
      translatedText: displayText,
      wavBuffer,
      effectiveRate,
      latencyMs: Math.round(performance.now() - startedAt),
    };
  }

  private playRenderedLookAheadCue(item: RenderedLookAheadCue): void {
    this.recorder?.addSpoken();
    const pack = this.scheduler.getPack();
    const subtitle: SubtitlePayload = {
      id: `la-${item.cue.index}-${Date.now()}`,
      timestamp: Date.now(),
      sourceText: item.cue.text,
      translatedText: item.translatedText,
      sourceLang:
        this.settings.sourceLang === 'auto'
          ? resolveCaptionLang(pack?.lang)
          : this.settings.sourceLang,
      targetLang: this.settings.targetLang,
      latencyMs: 0, // Pre-rendered ahead of playhead -> 0ms live lag!
    };

    this.updateTelemetry({
      heardText: item.cue.text,
      translatedText: item.translatedText,
      step: this.shouldDub() ? 'speaking' : 'hearing',
    });

    if (this.activeTabId !== null && this.shouldShowSubtitles()) {
      void chrome.runtime.sendMessage({
        type: 'OFFSCREEN_SUBTITLE_EVENT',
        tabId: this.activeTabId,
        subtitle,
      } satisfies RuntimeMessage);
    }

    if (this.shouldDub() && !this.videoPausedByUser) {
      if (item.wavBuffer && item.wavBuffer.byteLength > 44) {
        // PlaybackQueue copies safely via slice(0) so cached ArrayBuffer stays reusable on rewind
        this.playbackQueue.enqueue({
          id: subtitle.id,
          wavBuffer: item.wavBuffer,
          rate: 1.0,
          volume: this.settings.dubVolume,
        });
      } else if (this.useWebSpeech && typeof speechSynthesis !== 'undefined') {
        const isFa = isPersianLanguage(this.settings.targetLang);
        const ttsText = isFa
          ? preparePersianForTts(
              item.translatedText,
              this.settings.targetLang === 'prs' ? 'prs' : 'fa'
            )
          : item.translatedText;
        const utt = new SpeechSynthesisUtterance(ttsText);
        utt.lang =
          this.settings.targetLang === 'fa'
            ? 'fa-IR'
            : this.settings.targetLang === 'prs'
              ? 'fa-AF'
              : 'en-US';
        utt.rate = item.effectiveRate;
        utt.volume = Math.min(1, this.settings.dubVolume);
        speechSynthesis.speak(utt);
      }
    }
  }

  private enqueueSegment(segment: Float32Array): void {
    // Bounded queue (max 2) keeps latency low while allowing ASR + MT/TTS to overlap
    while (this.pendingAudioSegments.length >= 2) {
      this.pendingAudioSegments.shift();
    }
    const durationMs = Math.round((segment.length / 16000) * 1000);
    this.pendingAudioSegments.push({ pcm16k: segment, durationMs });
    if (!this.isAsrBusy) {
      void this.asrLoop();
    }
  }

  /**
   * Stage 1 (asrWorker): Runs Whisper concurrently while Stage 2 (mtWorker)
   * translates and synthesizes the previous utterance.
   */
  private async asrLoop(): Promise<void> {
    if (this.isAsrBusy) return;
    this.isAsrBusy = true;

    try {
      while (
        this.isRunning &&
        this.modelsReadyForRun &&
        this.pendingAudioSegments.length > 0
      ) {
        const next = this.pendingAudioSegments.shift();
        if (!next) continue;
        await this.transcribeSegment(next.pcm16k, next.durationMs);
      }
    } finally {
      this.isAsrBusy = false;
      this.syncIdleState();
    }
  }

  private async transcribeSegment(
    pcm16k: Float32Array,
    sourceDurationMs: number
  ): Promise<void> {
    const startedAt = performance.now();
    if (!this.isSpeakingDub) {
      this.setStatus('processing');
      this.updateTelemetry({ step: 'transcribing' });
    }

    try {
      const asrStart = performance.now();
      let heard = '';
      if (this.settings.asrProvider === 'gemini') {
        if (Date.now() < this.geminiTextCooldownUntil) {
          return;
        }
        const model = this.settings.geminiModelId || 'gemini-2.5-flash-lite';
        this.recordApiCall('gemini', model);
        try {
          heard = await geminiTranscribeAudio(
            this.settings.geminiApiKey,
            pcm16k,
            this.settings.sourceLang,
            model
          );
        } catch (asrErr) {
          const asrMsg = asrErr instanceof Error ? asrErr.message : String(asrErr);
          if (this.handleGeminiFailure('asr', asrMsg)) return;
          throw asrErr;
        }
      } else if (this.settings.asrProvider === 'openai') {
        this.recordApiCall('openai', 'whisper-1');
        heard = await openaiTranscribeAudio(
          this.settings.openaiApiKey,
          pcm16k,
          this.settings.sourceLang
        );
      } else {
        const copy = new Float32Array(pcm16k);
        const asrResult = await this.asrWorker.call<{ text: string }>(
          {
            type: 'TRANSCRIBE',
            pcm16k: copy,
            sourceLang: this.settings.sourceLang,
          },
          [copy.buffer]
        );
        heard = asrResult.text;
      }
      const asrMs = Math.round(performance.now() - asrStart);

      if (!heard || !this.isRunning) return;
      if (this.isDuplicateRecentPhrase(heard)) {
        this.log('info', 'pipeline', 'Skipped duplicate phrase', { asrMs });
        return;
      }

      this.updateTelemetry({
        heardText: heard,
        lastAsrMs: asrMs,
      });

      this.enqueueTranslation({
        text: heard,
        sourceDurationMs,
        startedAt,
        asrMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.log('error', 'asr', msg);
      this.emitState({ lastError: msg });
    }
  }

  private enqueueTranslation(item: {
    text: string;
    sourceDurationMs: number;
    startedAt: number;
    asrMs: number;
  }): void {
    while (this.pendingTranslations.length >= 2) {
      this.pendingTranslations.shift();
    }
    this.pendingTranslations.push(item);
    if (
      this.settings.smartSyncPause &&
      this.shouldDub() &&
      !this.scheduler.isActive &&
      this.isSpeakingDub &&
      this.pendingTranslations.length >= 2
    ) {
      this.controlVideo('pause');
    }
    if (!this.isMtBusy) {
      void this.mtLoop();
    }
  }

  /**
   * Stage 2 (mtWorker): Translates and speaks utterances in parallel with asrWorker.
   */
  private async mtLoop(): Promise<void> {
    if (this.isMtBusy) return;
    this.isMtBusy = true;

    try {
      while (
        this.isRunning &&
        this.modelsReadyForRun &&
        this.pendingTranslations.length > 0
      ) {
        const next = this.pendingTranslations.shift();
        if (!next) continue;
        await this.translateAndSpeak(
          next.text,
          next.startedAt,
          next.asrMs,
          next.sourceDurationMs
        );
      }
    } finally {
      this.isMtBusy = false;
      this.syncIdleState();
    }
  }

  private syncIdleState(): void {
    if (
      this.isRunning &&
      this.modelsReadyForRun &&
      !this.isAsrBusy &&
      !this.isMtBusy &&
      !this.isSpeakingDub &&
      this.pendingAudioSegments.length === 0 &&
      this.pendingTranslations.length === 0
    ) {
      this.setStatus('listening');
      this.updateTelemetry({ step: 'hearing' });
      if (this.settings.smartSyncPause && this.pausedVideoForSync) {
        this.controlVideo('play');
      }
    }
  }

  async handleYoutubeCaption(_text: string): Promise<void> {
    // Legacy 2-word DOM caption scraper intentionally disabled (replaced by 45s Look-Ahead Engine)
    return;
  }

  /**
   * Fetches and pre-compiles piper_phonemize.wasm (620 KB) + piper_phonemize.data (17.6 MB)
   * ONCE per offscreen lifetime instead of re-reading 18.3 MB from disk on every single sentence!
   */
  private ensurePiperAssets(baseUrl: string): Promise<{
    wasmModule: WebAssembly.Module;
    dataBuf: ArrayBuffer;
  }> {
    if (!this.piperAssetsPromise) {
      this.piperAssetsPromise = Promise.all([
        fetch(`${baseUrl}piper_phonemize.wasm`)
          .then((r) => {
            if (!r.ok) throw new Error(`Failed to load piper_phonemize.wasm (${r.status})`);
            return r.arrayBuffer();
          })
          .then((buf) => WebAssembly.compile(buf)),
        fetch(`${baseUrl}piper_phonemize.data`).then((r) => {
          if (!r.ok) throw new Error(`Failed to load piper_phonemize.data (${r.status})`);
          return r.arrayBuffer();
        }),
      ])
        .then(([wasmModule, dataBuf]) => ({ wasmModule, dataBuf }))
        .catch((err) => {
          this.piperAssetsPromise = null;
          throw err;
        });
    }
    return this.piperAssetsPromise;
  }

  private async phonemizeText(text: string): Promise<number[]> {
    const factory = (
      globalThis as unknown as { createPiperPhonemize?: CreatePiperPhonemizeFn }
    ).createPiperPhonemize;
    if (typeof factory !== 'function') {
      throw new Error('Local piper_phonemize runtime is not loaded');
    }
    const baseUrl = chrome.runtime.getURL('wasm/');
    const { wasmModule, dataBuf } = await this.ensurePiperAssets(baseUrl);

    return new Promise<number[]>((resolve, reject) => {
      const collected: number[] = [];
      let settled = false;

      void factory({
        print: (line: string) => {
          try {
            const parsed = JSON.parse(line) as { phoneme_ids?: number[] };
            if (Array.isArray(parsed.phoneme_ids)) {
              collected.push(...parsed.phoneme_ids);
            }
          } catch {
            // Ignore non-JSON output
          }
        },
        printErr: (line: string) => {
          if (!settled && line.trim()) {
            settled = true;
            reject(new Error(line));
          }
        },
        locateFile: (file: string) => `${baseUrl}${file}`,
        getPreloadedPackage: () => dataBuf,
        instantiateWasm: (imports, successCallback) => {
          void WebAssembly.instantiate(wasmModule, imports)
            .then((instance) => successCallback(instance))
            .catch((err) => {
              if (!settled) {
                settled = true;
                reject(err);
              }
            });
          return {};
        },
      })
        .then((mod) => {
          mod.callMain([
            '-l',
            this.espeakVoice,
            '--input',
            JSON.stringify([{ text }]),
            '--espeak_data',
            '/espeak-ng-data',
          ]);
          if (!settled) {
            settled = true;
            resolve(collected);
          }
        })
        .catch((err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
    });
  }

  async translateAndSpeak(
    sourceText: string,
    startedAt = performance.now(),
    asrMs = 0,
    sourceDurationMs = 0
  ): Promise<{ translatedText: string; audioBytes: number; effectiveRate: number } | null> {
    if (!this.isSpeakingDub) {
      this.setStatus('processing');
    }

    try {
      if (this.settings.mtProvider === 'local' || this.settings.ttsProvider === 'local') {
        await this.mtWorker.ensure();
      }
      const effectiveSource: Exclude<LanguageCode, 'auto'> =
        this.settings.sourceLang === 'auto'
          ? guessScriptLang(sourceText)
          : this.settings.sourceLang;

      const pack = this.scheduler.getPack();
      const mtStart = performance.now();
      this.updateTelemetry({ step: 'translating', heardText: sourceText });
      const translatedText = await this.runTranslate(
        sourceText,
        effectiveSource,
        this.settings.targetLang,
        pack ? { title: pack.title, glossary: pack.glossary } : undefined
      );
      const mtMs = Math.round(performance.now() - mtStart);

      if (!translatedText) return null;

      const displayText = isPersianLanguage(this.settings.targetLang)
        ? stripPersianDiacritics(translatedText)
        : translatedText;

      this.updateTelemetry({
        translatedText: displayText,
        lastMtMs: mtMs,
      });

      const latencyMs = Math.round(performance.now() - startedAt);
      const subtitle: SubtitlePayload = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        sourceText,
        translatedText: displayText,
        sourceLang: effectiveSource,
        targetLang: this.settings.targetLang,
        latencyMs,
        };

      if (this.activeTabId !== null && this.shouldShowSubtitles()) {
        void chrome.runtime.sendMessage({
          type: 'OFFSCREEN_SUBTITLE_EVENT',
          tabId: this.activeTabId,
          subtitle,
        } satisfies RuntimeMessage);
      }

      let audioBytes = 0;
      let ttsMs = 0;
      let effectiveRate = this.settings.dubRate;
      if (this.shouldDub()) {
        this.updateTelemetry({ step: 'speaking' });
        const ttsStart = performance.now();
        const synth = await this.runSynthesizeWav(
          translatedText,
          this.settings.targetLang,
          this.settings.dubRate,
          sourceDurationMs,
          this.playbackQueue.pendingCount +
            this.pendingTranslations.length +
            (this.isSpeakingDub ? 1 : 0)
        );
        effectiveRate = synth.effectiveRate;

        if (synth.wavBuffer && synth.wavBuffer.byteLength > 44) {
          audioBytes = synth.wavBuffer.byteLength;
          ttsMs = Math.round(performance.now() - ttsStart);
          if (this.isRunning) {
            this.playbackQueue.enqueue({
              id: subtitle.id,
              wavBuffer: synth.wavBuffer,
              rate: 1.0,
              volume: this.settings.dubVolume,
            });
          }
        } else if (
          this.settings.ttsProvider === 'local' &&
          this.useWebSpeech &&
          typeof speechSynthesis !== 'undefined'
        ) {
          const isFa = isPersianLanguage(this.settings.targetLang);
          const ttsText = isFa
            ? preparePersianForTts(
                translatedText,
                this.settings.targetLang === 'prs' ? 'prs' : 'fa'
              )
            : translatedText;
          await new Promise<void>((resolve) => {
            const utt = new SpeechSynthesisUtterance(ttsText);
            utt.lang =
              this.settings.targetLang === 'fa'
                ? 'fa-IR'
                : this.settings.targetLang === 'prs'
                  ? 'fa-AF'
                  : 'en-US';
            utt.rate = effectiveRate;
            utt.volume = Math.min(1, this.settings.dubVolume);
            utt.onend = () => resolve();
            utt.onerror = () => resolve();
            speechSynthesis.speak(utt);
          });
          ttsMs = Math.round(performance.now() - ttsStart);
        }
      }

      this.updateTelemetry({ lastTtsMs: ttsMs });
      this.recorder?.addLine({
        hearingMs: asrMs,
        translationMs: mtMs,
        voiceMs: ttsMs,
        speechMs: sourceDurationMs,
        speedUp: effectiveRate,
      });
      this.recorder?.addSpoken();
      this.log('info', 'pipeline', 'Utterance completed', {
        vad: this.vadMode,
        asrMs,
        mtMs,
        ttsMs,
        rate: effectiveRate,
        totalMs: Math.round(performance.now() - startedAt),
        audioBytes,
      });

      return { translatedText, audioBytes, effectiveRate };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.log('error', 'pipeline', msg);
      this.emitState({ lastError: msg });
      return null;
    }
  }

  async previewVoice(
    voiceId: string,
    targetLang: TargetLanguageCode,
    rate = 1.0,
    volume = 1.0
  ): Promise<void> {
    const isFa = isPersianLanguage(targetLang);
    const persianDialect = targetLang === 'prs' ? 'prs' : 'fa';
    const rawSample =
      targetLang === 'fa'
        ? 'سلام! این تست صدای ایرانی آواداب برای دوبله زنده ویدیو به فارسی روزمره است.'
        : targetLang === 'prs'
          ? 'سلام! این نمونه صدای دری آواداب برای دوبله زنده ویدیو به فارسی دری است.'
          : 'Hello! This is a preview of AvaDub voice.';

    this.log('info', 'tts', 'Previewing voice', {
      provider: this.settings.ttsProvider,
      voiceId,
      targetLang,
    });

    if (this.settings.ttsProvider !== 'local') {
      const synth = await this.runSynthesizeWav(rawSample, targetLang, rate);
      if (synth.wavBuffer && synth.wavBuffer.byteLength > 44) {
        this.playbackQueue.enqueue({
          id: `preview-${Date.now()}`,
          wavBuffer: synth.wavBuffer,
          rate: 1.0,
          volume,
        });
      }
      return;
    }

    if (voiceId === 'browser-speech-synthesis') {
      if (typeof speechSynthesis !== 'undefined') {
        speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(
          isFa ? preparePersianForTts(rawSample, persianDialect) : rawSample
        );
        utt.lang =
          targetLang === 'fa' ? 'fa-IR' : targetLang === 'prs' ? 'fa-AF' : 'en-US';
        utt.rate = Math.max(0.75, Math.min(1.5, rate));
        utt.volume = Math.max(0, Math.min(1, volume));
        speechSynthesis.speak(utt);
      }
      return;
    }

    await this.mtWorker.ensure();
    const info = await this.mtWorker.call<{ espeakVoice: string; useWebSpeech: boolean }>({
      type: 'INIT_TTS_ONLY',
      ttsModelId: voiceId,
      targetLang,
    });
    this.espeakVoice = info.espeakVoice || (isFa ? 'fa' : 'en-us');
    this.useWebSpeech = Boolean(info.useWebSpeech);
    this.storage = await inspectModelCache();
    this.emitState({ storage: this.storage });

    if (info.useWebSpeech) return;

    const synth = await this.runSynthesizeWav(rawSample, targetLang, rate);
    if (synth.wavBuffer && synth.wavBuffer.byteLength > 44) {
      this.playbackQueue.enqueue({
        id: `preview-${Date.now()}`,
        wavBuffer: synth.wavBuffer,
        rate: 1.0,
        volume,
      });
    }
  }

  async runBuiltInDemo(settings: AvaDubSettings): Promise<{ translatedText: string }> {
    const apiKeyOrModelChanged =
      this.settings.geminiApiKey !== settings.geminiApiKey ||
      this.settings.geminiModelId !== settings.geminiModelId ||
      this.settings.geminiTtsModelId !== settings.geminiTtsModelId;

    this.settings = { ...settings };

    if (apiKeyOrModelChanged) {
      this.geminiTextCooldownUntil = 0;
      this.geminiTtsDailyBlocked = false;
      this.apiUsage = {
        ...this.apiUsage,
        dailyLimitHit: false,
        cooldownUntilMs: 0,
        rateLimitMessage: '',
        autoFallbackActive: false,
      };
      this.emitState({ apiUsage: { ...this.apiUsage } });
    }
    const isFaTarget = isPersianLanguage(settings.targetLang);
    const persianDialect = settings.targetLang === 'prs' ? 'prs' : 'fa';
    const sampleEn =
      'Welcome to AvaDub. Today we are going to build a Shopify store using Claude AI.';
    const sampleFa =
      'سلام! به آواداب خوش اومدید. امروز قراره یه فروشگاه آنلاین بسازیم.';
    const sourceText = isFaTarget ? sampleEn : sampleFa;
    const effectiveSource: Exclude<LanguageCode, 'auto'> = isFaTarget ? 'en' : 'fa';

    this.log('info', 'demo', 'Running built-in 3s pipeline demo', {
      mt: settings.mtProvider,
      tts: settings.ttsProvider,
      targetLang: settings.targetLang,
    });
    const hw = this.hardware ?? (await this.detectHardware());
    const needLocalMt = settings.mtProvider === 'local';
    const needLocalTts = settings.ttsProvider === 'local';
    if (needLocalMt || needLocalTts) {
      await this.mtWorker.ensure();
      const info = await this.mtWorker.call<{ espeakVoice: string; useWebSpeech: boolean }>({
        type: 'PRELOAD_MT_TTS',
        hasWebGPU: hw.hasWebGPU,
        mtModelId: settings.mtModelId,
        ttsModelId: settings.ttsModelId,
        sourceLang: effectiveSource,
        targetLang: settings.targetLang,
        needMt: needLocalMt,
        needTts: needLocalTts,
      });
      if (needLocalTts) {
        this.espeakVoice = info.espeakVoice || (isFaTarget ? 'fa' : 'en-us');
        this.useWebSpeech = Boolean(info.useWebSpeech);
      }
      this.storage = await inspectModelCache();
      this.emitState({ storage: this.storage });
    }

    const mtStart = performance.now();
    this.updateTelemetry({ step: 'translating', heardText: sourceText });
    const translatedText = await this.runTranslate(
      sourceText,
      effectiveSource,
      settings.targetLang,
      {
        title: 'AvaDub Demo — Build a Shopify Store using Claude AI',
        glossary: ['AvaDub', 'Shopify', 'Claude AI'],
      }
    );
    const mtMs = Math.round(performance.now() - mtStart);
    const displayText = isFaTarget
      ? stripPersianDiacritics(translatedText)
      : translatedText;
    this.updateTelemetry({ translatedText: displayText, lastMtMs: mtMs, step: 'speaking' });

    if (translatedText) {
      const ttsStart = performance.now();
      const synth = await this.runSynthesizeWav(
        translatedText,
        settings.targetLang,
        settings.dubRate
      );
      if (synth.wavBuffer && synth.wavBuffer.byteLength > 44) {
        this.updateTelemetry({ lastTtsMs: Math.round(performance.now() - ttsStart) });
        this.playbackQueue.enqueue({
          id: `demo-${Date.now()}`,
          wavBuffer: synth.wavBuffer,
          rate: 1.0,
          volume: settings.dubVolume,
        });
      } else if (
        settings.ttsProvider === 'local' &&
        this.useWebSpeech &&
        typeof speechSynthesis !== 'undefined'
      ) {
        const utt = new SpeechSynthesisUtterance(
          isFaTarget ? preparePersianForTts(translatedText, persianDialect) : translatedText
        );
        utt.lang =
          settings.targetLang === 'fa'
            ? 'fa-IR'
            : settings.targetLang === 'prs'
              ? 'fa-AF'
              : 'en-US';
        utt.rate = settings.dubRate;
        utt.volume = Math.min(1, settings.dubVolume);
        speechSynthesis.speak(utt);
      }
    }

    this.updateTelemetry({ step: 'idle' });
    return { translatedText: displayText };
  }

  private setStatus(status: SessionStatus, detail = ''): void {
    this.status = status;
    this.statusDetail = detail;
    this.emitState({ status, statusDetail: detail });
  }

  private emitState(partial: Partial<ExtensionStateSnapshot>): void {
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_STATE_EVENT',
      state: partial,
    } satisfies RuntimeMessage);
  }
}

const controller = new OffscreenPipelineController();

(globalThis as unknown as { __avadubController?: OffscreenPipelineController }).__avadubController =
  controller;

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  switch (message.type) {
    case 'OFFSCREEN_GET_STATE': {
      sendResponse({ ok: true, state: controller.getStateSnapshot() });
      return false;
    }
    case 'OFFSCREEN_DETECT_HARDWARE': {
      void controller
        .detectHardware()
        .then((hw) => sendResponse({ ok: true, hardware: hw }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_INSPECT_STORAGE': {
      void controller
        .inspectStorage()
        .then((storage) => sendResponse({ ok: true, storage }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_DELETE_MODEL': {
      void controller
        .deleteModel(message.modelId)
        .then((storage) => sendResponse({ ok: true, storage }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_PRELOAD_MODELS': {
      sendResponse({ ok: true, started: true });
      void controller.preloadModels(message.settings).catch(() => {});
      return false;
    }
    case 'OFFSCREEN_CHECK_MODEL_LINK': {
      void controller
        .checkModelLink(message.link)
        .then(sendResponse)
        .catch((err) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
        );
      return true;
    }
    case 'OFFSCREEN_COMPARE_MODELS': {
      sendResponse({ ok: true, started: true });
      void controller.compareModels(message.settings, message.log, message.modelIds);
      return false;
    }
    case 'OFFSCREEN_RUN_AUTO': {
      sendResponse({ ok: true, started: true });
      void controller.runAuto(message.settings, message.memory, message.allowLargeDownload);
      return false;
    }
    case 'OFFSCREEN_START_CAPTURE': {
      void controller
        .startCapture(
          message.streamId,
          message.tabId,
          message.settings,
          message.captionsPossible,
          message.memory
        )
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }
    case 'OFFSCREEN_STOP_CAPTURE': {
      void controller
        .stopCapture()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_UPDATE_SETTINGS': {
      controller.updateSettings(message.settings);
      sendResponse({ ok: true });
      return false;
    }
    case 'OFFSCREEN_CLEAR_CACHE': {
      void controller
        .clearModelCache()
        .then((storage) => sendResponse({ ok: true, storage }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_CANCEL_DOWNLOAD': {
      void controller
        .cancelDownload()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    case 'OFFSCREEN_CLEAR_LOGS': {
      controller.clearLogs();
      sendResponse({ ok: true });
      return false;
    }
    case 'OFFSCREEN_RUN_DEMO': {
      void controller
        .runBuiltInDemo(message.settings)
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }
    case 'OFFSCREEN_PREVIEW_VOICE': {
      void controller
        .previewVoice(message.voiceId, message.targetLang, message.rate, message.volume)
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }
    case 'OFFSCREEN_VIDEO_TRANSCRIPT': {
      controller.handleVideoTranscript(message.pack);
      return false;
    }
    case 'OFFSCREEN_VIDEO_SYNC': {
      controller.handleVideoSync(message.sync, message.memory);
      return false;
    }
    case 'OFFSCREEN_YT_CAPTION': {
      void controller.handleYoutubeCaption(message.text);
      return false;
    }
    default:
      return false;
  }
});
