import { DubPlaybackQueue } from '../audio/playback-queue';
import { SILERO_FRAME_SAMPLES, SileroVadEngine } from '../audio/silero-vad';
import {
  computeAutoFitRate,
  downsampleTo16k,
  VadSpeechChunker,
} from '../audio/vad-chunker';
import { checkChromeTranslatorSupport } from '../engines/local-translator';
import {
  clearAllCachedModels,
  deleteSingleCachedModel,
  formatBytes,
  inspectModelCache,
} from '../engines/model-cache';
import { RingLogger } from '../shared/logger';
import { preparePersianForTts } from '../shared/persian';
import { stripPersianDiacritics } from '../shared/persian-g2p';
import { buildHardwareCapabilities } from '../shared/tiers';
import type { TimedSentenceCue, VideoContextPack } from '../shared/transcript';
import type {
  AvaDubSettings,
  ExtensionStateSnapshot,
  HardwareCapabilities,
  HardwareTierId,
  LanguageCode,
  LiveTelemetry,
  ModelProgress,
  PipelineStage,
  RuntimeMessage,
  SessionStatus,
  StorageInventory,
  SubtitlePayload,
  VideoSyncPayload,
} from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';
import type { WorkerRequest, WorkerResponse } from './ai-worker';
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
}) => Promise<{ callMain: (args: string[]) => void }>;

class WorkerChannel {
  private worker: Worker | null = null;
  private ready = false;
  private nextReqId = 1;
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
      this.onLog('info', this.name, `${this.name} initialized (isolated heap)`);
    }
  }

  get isReady(): boolean {
    return Boolean(this.worker && this.ready);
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
  private pcmBuffer = new Float32Array(0);
  private vadFrameQueue: Float32Array[] = [];
  private isRunningVad = false;
  private vadMode: 'silero-v5' | 'energy-rms' = 'energy-rms';
  private avgPhonemesPerSec = 13.5;
  private playbackQueue: DubPlaybackQueue;
  private scheduler = new LookAheadScheduler({ lookAheadMs: 45000, maxCachedClips: 60 });
  private currentVideoTimeMs = 0;
  private currentPlaybackRate = 1.0;
  private videoPausedByUser = false;
  private isLookAheadBusy = false;
  private waitingForInitialBuffer = false;
  private logger = new RingLogger();

  private settings: AvaDubSettings = { ...DEFAULT_SETTINGS };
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
    this.emitState({ logs: this.logger.getAll() });
  }

  private controlVideo(action: 'pause' | 'play'): void {
    if (this.activeTabId === null) return;
    if (action === 'pause' && this.pausedVideoForSync) return;
    if (action === 'play' && !this.pausedVideoForSync) return;
    this.pausedVideoForSync = action === 'pause';
    this.log('info', 'video', `Video auto-${action}`);
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_VIDEO_CONTROL',
      tabId: this.activeTabId,
      action,
    } satisfies RuntimeMessage);
  }

  private async ensureWorkers(): Promise<void> {
    await Promise.all([this.asrWorker.ensure(), this.mtWorker.ensure()]);
  }

  private updateTelemetry(patch: Partial<LiveTelemetry>): void {
    this.telemetry = { ...this.telemetry, ...patch };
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
      telemetry: { ...this.telemetry },
      audioLevel: this.audioLevel,
    };
  }

  clearLogs(): void {
    this.logger.clear();
    this.emitState({ logs: [] });
  }

  async detectHardware(): Promise<HardwareCapabilities> {
    let hasWebGPU = false;
    try {
      const nav = navigator as Navigator & {
        gpu?: { requestAdapter?: () => Promise<unknown | null> };
        deviceMemory?: number;
      };
      if (nav.gpu && typeof nav.gpu.requestAdapter === 'function') {
        const adapter = await nav.gpu.requestAdapter();
        hasWebGPU = adapter !== null;
      }
    } catch {
      hasWebGPU = false;
    }

    const navMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const supportsChromeTranslator = await checkChromeTranslatorSupport('en', 'fa');

    this.hardware = buildHardwareCapabilities({
      hasWebGPU,
      deviceMemoryGB: navMem,
      hardwareConcurrency: navigator.hardwareConcurrency,
      supportsChromeTranslator,
    });

    this.storage = await inspectModelCache();
    this.log('info', 'system', 'Hardware & cache scanned', {
      webgpu: hasWebGPU,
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
  private activePreloadPromise: Promise<void> | null = null;

  private getModelSignature(settings: AvaDubSettings): string {
    return [
      settings.asrModelId,
      settings.mtModelId,
      this.shouldDub() ? settings.ttsModelId : 'no-tts',
      settings.targetLang,
    ].join('|');
  }

  async preloadTier(tier: HardwareTierId, settings: AvaDubSettings): Promise<void> {
    if (this.activePreloadPromise) {
      await this.activePreloadPromise;
    }
    this.settings = { ...settings, tier };
    const sig = this.getModelSignature(settings);

    // Instant return if these exact models are already warm in ai-worker RAM!
    if (this.modelsReadyForRun && this.loadedSignature === sig) {
      this.log('info', 'models', 'Models already warm in RAM — instant start');
      return;
    }

    this.activePreloadPromise = this.runPreloadTier(tier, settings, sig).finally(() => {
      this.activePreloadPromise = null;
    });
    return this.activePreloadPromise;
  }

  private async runPreloadTier(
    tier: HardwareTierId,
    settings: AvaDubSettings,
    sig: string
  ): Promise<void> {
    this.isDownloading = true;
    this.lastError = null;

    const hw = this.hardware ?? (await this.detectHardware());
    await this.ensureWorkers();

    const anyUncached = [
      settings.asrModelId,
      settings.mtModelId,
      ...(this.shouldDub() ? [settings.ttsModelId] : []),
    ].some((id) => {
      const info = this.storage?.models[id];
      return info && !info.cached;
    });

    this.emitState({ isDownloading: true, lastError: null });
    this.setStatus(anyUncached ? 'downloading' : 'starting', '');
    const t0 = performance.now();
    this.log('info', 'models', 'Loading selected local models', {
      asr: settings.asrModelId,
      mt: settings.mtModelId,
      tts: this.shouldDub() ? settings.ttsModelId : 'skipped',
    });

    try {
      await this.asrWorker.call({
        type: 'PRELOAD_ASR',
        tier,
        hasWebGPU: hw.hasWebGPU,
        asrModelId: settings.asrModelId,
      });

      const info = await this.mtWorker.call<{ espeakVoice: string; useWebSpeech: boolean }>({
        type: 'PRELOAD_MT_TTS',
        tier,
        hasWebGPU: hw.hasWebGPU,
        mtModelId: settings.mtModelId,
        ttsModelId: settings.ttsModelId,
        targetLang: settings.targetLang,
        needTts: this.shouldDub(),
      });

      this.espeakVoice = info.espeakVoice || 'fa';
      this.useWebSpeech = Boolean(info.useWebSpeech);
      this.storage = await inspectModelCache();
      this.modelsReadyForRun = true;
      this.loadedSignature = sig;
      this.lastError = null;
      this.updateTelemetry({
        modelsMemoryState: 'warm-ram',
        step: this.isRunning ? 'hearing' : 'idle',
      });
      this.log('info', 'models', 'All local models ready', {
        loadMs: Math.round(performance.now() - t0),
        cachedMB: Math.round(this.storage.totalCachedBytes / (1024 * 1024)),
      });
      this.emitState({ storage: this.storage, lastError: null });
      if (!this.isRunning) {
        this.setStatus('idle', '');
      }
    } catch (err) {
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
    settings: AvaDubSettings
  ): Promise<void> {
    await this.stopCapture();
    const sessionToken = ++this.activeSessionToken;

    this.settings = { ...settings };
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

    if (settings.autoPauseVideo) {
      this.controlVideo('pause');
    }

    this.chunker.updateConfig({
      rmsThreshold: settings.vadThreshold,
      minSilenceMs: settings.minSilenceMs,
      maxChunkMs: Math.max(4000, Math.round(settings.maxChunkSeconds * 1000)),
    });
    this.pcmBuffer = new Float32Array(0);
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

    // Load models in Web Worker asynchronously, wait briefly for YouTube transcript,
    // pre-buffer first 3 full sentences (~15-25s) while paused, then auto-resume video!
    void this.preloadTier(settings.tier, settings)
      .then(async () => {
        if (!this.isRunning || sessionToken !== this.activeSessionToken) return;
        this.modelsReadyForRun = true;
        this.chunker.reset();
        this.applyDuckingVolume();

        // Give YouTube transcript bridge up to 2.2s to deliver full timed captions before resuming
        if (!this.scheduler.isActive) {
          this.setStatus('processing', 'Checking for video transcript...');
          const waitStart = Date.now();
          while (
            !this.scheduler.isActive &&
            this.isRunning &&
            sessionToken === this.activeSessionToken &&
            Date.now() - waitStart < 2200
          ) {
            await new Promise((r) => setTimeout(r, 150));
          }
        }

        if (!this.isRunning || sessionToken !== this.activeSessionToken) return;

        if (this.scheduler.isActive) {
          this.waitingForInitialBuffer = settings.autoPauseVideo;
          if (settings.autoPauseVideo) {
            this.controlVideo('pause');
          }
          this.setStatus('processing', 'Preparing first 30s of Persian dub...');
          void this.lookAheadLoop(sessionToken);
        } else {
          this.log('info', 'lookahead', 'No transcript detected — using live Silero VAD + Whisper audio');
          this.setStatus('listening', '');
          if (settings.autoPauseVideo) {
            this.controlVideo('play');
          }
        }
      })
      .catch(async (err) => {
        if (sessionToken === this.activeSessionToken) {
          const msg = err instanceof Error ? err.message : String(err);
          this.lastError = msg;
          await this.stopCapture();
          this.setStatus('error', msg);
          this.emitState({ lastError: msg, isRunning: false });
        }
      });
  }

  updateSettings(settings: AvaDubSettings): void {
    const modelsChanged =
      this.settings.asrModelId !== settings.asrModelId ||
      this.settings.mtModelId !== settings.mtModelId ||
      this.settings.ttsModelId !== settings.ttsModelId ||
      this.settings.targetLang !== settings.targetLang ||
      this.settings.outputMode !== settings.outputMode;

    this.settings = { ...settings };

    this.chunker.updateConfig({
      rmsThreshold: settings.vadThreshold,
      minSilenceMs: settings.minSilenceMs,
      maxChunkMs: Math.max(4000, Math.round(settings.maxChunkSeconds * 1000)),
    });

    this.playbackQueue.setVolume(settings.dubVolume);
    this.applyDuckingVolume();

    if (this.isRunning && modelsChanged) {
      this.modelsReadyForRun = false;
      void this.preloadTier(settings.tier, settings).then(() => {
        if (this.isRunning) {
          this.modelsReadyForRun = true;
          this.setStatus('listening');
        }
      });
    }
  }

  async stopCapture(): Promise<void> {
    this.activeSessionToken++;
    if (this.pausedVideoForSync) {
      this.controlVideo('play');
    }

    this.isRunning = false;
    this.pendingAudioSegments = [];
    this.pendingTranslations = [];
    this.scheduler.clear();
    this.waitingForInitialBuffer = false;
    this.videoPausedByUser = false;
    this.pcmBuffer = new Float32Array(0);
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
    if (!this.sileroVad.isReady) {
      const { rms, segment } = this.chunker.push(pcm16k);
      this.emitAudioLevel(rms);
      this.maybeEnqueueSegment(segment);
      return;
    }

    // Slice into exact 512-sample (32 ms) frames for Silero VAD v5
    const combined = new Float32Array(this.pcmBuffer.length + pcm16k.length);
    combined.set(this.pcmBuffer, 0);
    combined.set(pcm16k, this.pcmBuffer.length);

    let offset = 0;
    while (offset + SILERO_FRAME_SAMPLES <= combined.length) {
      this.vadFrameQueue.push(combined.slice(offset, offset + SILERO_FRAME_SAMPLES));
      offset += SILERO_FRAME_SAMPLES;
    }
    this.pcmBuffer = combined.slice(offset);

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
    if (now - this.lastLevelEmit > 140) {
      this.lastLevelEmit = now;
      this.audioLevel = Math.min(1, rms * 8);
      this.emitState({ audioLevel: this.audioLevel });
    }
  }

  private maybeEnqueueSegment(segment: Float32Array | null): void {
    if (!segment || !this.modelsReadyForRun) return;
    // When Hybrid YouTube Look-Ahead is active, pre-rendered full sentences handle dubbing with 0s lag
    if (this.scheduler.isActive) return;
    // Tab capture never hears our offscreen dub playback; only gate mic mode to prevent echo
    if (this.settings.audioSource === 'mic' && this.isSpeakingDub) return;
    const ytActive =
      this.settings.useYoutubeCaptions && Date.now() - this.lastYtCaptionAt < 6500;
    if (!ytActive) {
      this.enqueueSegment(segment);
    }
  }

  handleVideoTranscript(pack: VideoContextPack): void {
    if (!this.isRunning) return;
    const prev = this.scheduler.getPack();
    if (prev && prev.videoId === pack.videoId && prev.cues.length === pack.cues.length) {
      return;
    }

    this.scheduler.setPack(pack);
    this.scheduler.handleSeek(this.currentVideoTimeMs);
    this.pendingAudioSegments = [];
    this.pendingTranslations = [];
    this.log('info', 'lookahead', 'YouTube full-sentence transcript loaded', {
      cues: pack.cues.length,
      glossary: pack.glossary.slice(0, 5).join(', '),
    });
    this.applyDuckingVolume();

    if (this.modelsReadyForRun) {
      if (this.settings.autoPauseVideo && !this.scheduler.hasInitialBufferReady(this.currentVideoTimeMs, 3)) {
        this.waitingForInitialBuffer = true;
        this.controlVideo('pause');
        this.setStatus('processing', 'Preparing first 30s of Persian dub...');
      }
      void this.lookAheadLoop(this.activeSessionToken);
    }
  }

  handleVideoSync(sync: VideoSyncPayload): void {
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
      return;
    }

    if (sync.event === 'pause') {
      this.playbackQueue.clear();
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
      this.setStatus('listening', 'Paused');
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
        this.scheduler.markInFlight(nextCue.index);

        try {
          const rendered = await this.renderLookAheadCue(nextCue, sessionToken);
          if (rendered && sessionToken === this.activeSessionToken) {
            this.scheduler.storeRendered(rendered);
            const bufSec = Math.round(
              this.scheduler.getBufferedAheadMs(this.currentVideoTimeMs) / 1000
            );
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
          } else {
            this.scheduler.unmarkInFlight(nextCue.index);
          }
        } catch (err) {
          this.scheduler.unmarkInFlight(nextCue.index);
          const msg = err instanceof Error ? err.message : String(err);
          this.log('warn', 'lookahead', `Cue #${nextCue.index} render skipped: ${msg}`);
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

  private async renderLookAheadCue(
    cue: TimedSentenceCue,
    sessionToken: number
  ): Promise<RenderedLookAheadCue | null> {
    const startedAt = performance.now();
    await this.ensureWorkers();
    const pack = this.scheduler.getPack();
    const effectiveSource: Exclude<LanguageCode, 'auto'> =
      this.settings.sourceLang === 'auto'
        ? pack?.lang?.startsWith('fa')
          ? 'fa'
          : 'en'
        : this.settings.sourceLang;

    const mtStart = performance.now();
    const translatedText = await this.mtWorker.call<string>({
      type: 'TRANSLATE',
      text: cue.text,
      sourceLang: effectiveSource,
      targetLang: this.settings.targetLang,
      videoContext: pack
        ? { title: pack.title, glossary: pack.glossary }
        : undefined,
    });
    const mtMs = Math.round(performance.now() - mtStart);
    if (!translatedText || sessionToken !== this.activeSessionToken) return null;

    let wavBuffer: ArrayBuffer | null = null;
    let effectiveRate = this.settings.dubRate;
    let ttsMs = 0;

    if (this.shouldDub() && !this.useWebSpeech) {
      const ttsStart = performance.now();
      const ttsText =
        this.settings.targetLang === 'fa'
          ? preparePersianForTts(translatedText)
          : translatedText;
      if (ttsText) {
        const phonemeIds = await this.phonemizeText(ttsText);
        if (phonemeIds.length > 0) {
          const scaledWindowMs = Math.round(
            (cue.endMs - cue.startMs) / this.currentPlaybackRate
          );
          effectiveRate = computeAutoFitRate({
            baseRate: this.settings.dubRate * this.currentPlaybackRate,
            sourceDurationMs: scaledWindowMs,
            phonemeCount: phonemeIds.length,
            avgPhonemesPerSec: this.avgPhonemesPerSec,
            queueDepth: 0,
            maxRate: 1.4,
          });
          wavBuffer = await this.mtWorker.call<ArrayBuffer>({
            type: 'SYNTHESIZE_PHONEMES',
            phonemeIds,
            rate: effectiveRate,
          });
          ttsMs = Math.round(performance.now() - ttsStart);
        }
      }
    }

    this.updateTelemetry({ lastMtMs: mtMs, lastTtsMs: ttsMs });
    const displayText =
      this.settings.targetLang === 'fa'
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
    const pack = this.scheduler.getPack();
    const subtitle: SubtitlePayload = {
      id: `la-${item.cue.index}-${Date.now()}`,
      timestamp: Date.now(),
      sourceText: item.cue.text,
      translatedText: item.translatedText,
      sourceLang: pack?.lang?.startsWith('fa') ? 'fa' : 'en',
      targetLang: this.settings.targetLang,
      latencyMs: 0, // Pre-rendered ahead of playhead -> 0ms live lag!
      tier: this.settings.tier,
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
        // Copy slice so the cached ArrayBuffer stays reusable on rewind!
        const wavCopy = item.wavBuffer.slice(0);
        this.playbackQueue.enqueue({
          id: subtitle.id,
          blob: new Blob([wavCopy], { type: 'audio/wav' }),
          rate: 1.0,
          volume: this.settings.dubVolume,
        });
      } else if (this.useWebSpeech && typeof speechSynthesis !== 'undefined') {
        const ttsText =
          this.settings.targetLang === 'fa'
            ? preparePersianForTts(item.translatedText)
            : item.translatedText;
        const utt = new SpeechSynthesisUtterance(ttsText);
        utt.lang = this.settings.targetLang === 'fa' ? 'fa-IR' : 'en-US';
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
      const copy = new Float32Array(pcm16k);
      const asrResult = await this.asrWorker.call<{ text: string }>(
        {
          type: 'TRANSCRIBE',
          pcm16k: copy,
          sourceLang: this.settings.sourceLang,
        },
        [copy.buffer]
      );
      const asrMs = Math.round(performance.now() - asrStart);

      if (!asrResult.text || !this.isRunning) return;
      if (this.isDuplicateRecentPhrase(asrResult.text)) {
        this.log('info', 'pipeline', 'Skipped duplicate phrase', { asrMs });
        return;
      }

      this.updateTelemetry({
        heardText: asrResult.text,
        lastAsrMs: asrMs,
      });

      this.enqueueTranslation({
        text: asrResult.text,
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

  private async phonemizeText(text: string): Promise<number[]> {
    const factory = (
      globalThis as unknown as { createPiperPhonemize?: CreatePiperPhonemizeFn }
    ).createPiperPhonemize;
    if (typeof factory !== 'function') {
      throw new Error('Local piper_phonemize runtime is not loaded');
    }
    const baseUrl = chrome.runtime.getURL('wasm/');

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
      await this.ensureWorkers();
      const effectiveSource: Exclude<LanguageCode, 'auto'> =
        this.settings.sourceLang === 'auto'
          ? /[\u0600-\u06FF]/.test(sourceText)
            ? 'fa'
            : 'en'
          : this.settings.sourceLang;

      const pack = this.scheduler.getPack();
      const mtStart = performance.now();
      this.updateTelemetry({ step: 'translating', heardText: sourceText });
      const translatedText = await this.mtWorker.call<string>({
        type: 'TRANSLATE',
        text: sourceText,
        sourceLang: effectiveSource,
        targetLang: this.settings.targetLang,
        videoContext: pack
          ? { title: pack.title, glossary: pack.glossary }
          : undefined,
      });
      const mtMs = Math.round(performance.now() - mtStart);

      if (!translatedText) return null;

      const displayText =
        this.settings.targetLang === 'fa'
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
        tier: this.settings.tier,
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
        const ttsText =
          this.settings.targetLang === 'fa'
            ? preparePersianForTts(translatedText)
            : translatedText;

        if (!this.useWebSpeech && ttsText) {
          const phonemeIds = await this.phonemizeText(ttsText);
          if (phonemeIds.length > 0) {
            effectiveRate = computeAutoFitRate({
              baseRate: this.settings.dubRate,
              sourceDurationMs,
              phonemeCount: phonemeIds.length,
              avgPhonemesPerSec: this.avgPhonemesPerSec,
              queueDepth:
                this.playbackQueue.pendingCount +
                this.pendingTranslations.length +
                (this.isSpeakingDub ? 1 : 0),
            });

            const wavBuffer = await this.mtWorker.call<ArrayBuffer>({
              type: 'SYNTHESIZE_PHONEMES',
              phonemeIds,
              rate: effectiveRate,
            });
            audioBytes = wavBuffer.byteLength;
            ttsMs = Math.round(performance.now() - ttsStart);

            // Live-calibrate phonemes/sec from real Piper WAV duration (22050 Hz, 16-bit mono)
            if (audioBytes > 44) {
              const view = new DataView(wavBuffer);
              const wavSampleRate = view.getUint32(24, true) || 22050;
              const wavSec = (audioBytes - 44) / (2 * wavSampleRate);
              if (wavSec > 0.2) {
                const observedBasePps = phonemeIds.length / (wavSec * effectiveRate);
                if (observedBasePps > 5 && observedBasePps < 30) {
                  this.avgPhonemesPerSec =
                    this.avgPhonemesPerSec * 0.75 + observedBasePps * 0.25;
                }
              }
            }

            if (this.isRunning && audioBytes > 44) {
              this.playbackQueue.enqueue({
                id: subtitle.id,
                blob: new Blob([wavBuffer], { type: 'audio/wav' }),
                // Play at native 1.0x pitch since Piper already applied length_scale tempo!
                rate: 1.0,
                volume: this.settings.dubVolume,
              });
            }
          }
        } else if (ttsText && typeof speechSynthesis !== 'undefined') {
          await new Promise<void>((resolve) => {
            const utt = new SpeechSynthesisUtterance(ttsText);
            utt.lang = this.settings.targetLang === 'fa' ? 'fa-IR' : 'en-US';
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
    targetLang: Exclude<LanguageCode, 'auto'>,
    rate = 1.0,
    volume = 1.0
  ): Promise<void> {
    const sampleText =
      targetLang === 'fa'
        ? preparePersianForTts(
            'سلام! این پیش‌نمایش صدای آواداب برای دوبله زنده ویدیو به فارسی است.'
          )
        : 'Hello! This is a preview of AvaDub local neural voice.';

    this.log('info', 'tts', 'Previewing voice', { voiceId, targetLang });

    if (voiceId === 'browser-speech-synthesis') {
      if (typeof speechSynthesis !== 'undefined') {
        speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(sampleText);
        utt.lang = targetLang === 'fa' ? 'fa-IR' : 'en-US';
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
    this.espeakVoice = info.espeakVoice || (targetLang === 'fa' ? 'fa' : 'en-us');
    this.storage = await inspectModelCache();
    this.emitState({ storage: this.storage });

    if (info.useWebSpeech) return;

    const phonemeIds = await this.phonemizeText(sampleText);
    if (phonemeIds.length === 0) return;

    const wavBuffer = await this.mtWorker.call<ArrayBuffer>({
      type: 'SYNTHESIZE_PHONEMES',
      phonemeIds,
      rate,
    });

    if (wavBuffer.byteLength > 44) {
      this.playbackQueue.enqueue({
        id: `preview-${Date.now()}`,
        blob: new Blob([wavBuffer], { type: 'audio/wav' }),
        rate: 1.0,
        volume,
      });
    }
  }

  async runBuiltInDemo(settings: AvaDubSettings): Promise<{ translatedText: string }> {
    this.settings = { ...settings };
    const sampleEn =
      'Welcome to AvaDub. Today we are going to build a Shopify store using Claude AI.';
    const sampleFa =
      'سلام! به آواداب خوش آمدید. امروز قرار است یک فروشگاه آنلاین بسازیم.';
    const sourceText = settings.targetLang === 'fa' ? sampleEn : sampleFa;
    const effectiveSource: Exclude<LanguageCode, 'auto'> =
      settings.targetLang === 'fa' ? 'en' : 'fa';

    this.log('info', 'demo', 'Running built-in 3s local pipeline demo');
    const hw = this.hardware ?? (await this.detectHardware());
    await this.ensureWorkers();

    const info = await this.mtWorker.call<{ espeakVoice: string; useWebSpeech: boolean }>({
      type: 'PRELOAD_MT_TTS',
      tier: settings.tier,
      hasWebGPU: hw.hasWebGPU,
      mtModelId: settings.mtModelId,
      ttsModelId: settings.ttsModelId,
      targetLang: settings.targetLang,
      needTts: true,
    });
    this.espeakVoice = info.espeakVoice || (settings.targetLang === 'fa' ? 'fa' : 'en-us');
    this.useWebSpeech = Boolean(info.useWebSpeech);
    this.storage = await inspectModelCache();
    this.emitState({ storage: this.storage });

    const mtStart = performance.now();
    this.updateTelemetry({ step: 'translating', heardText: sourceText });
    const translatedText = await this.mtWorker.call<string>({
      type: 'TRANSLATE',
      text: sourceText,
      sourceLang: effectiveSource,
      targetLang: settings.targetLang,
      videoContext: {
        title: 'AvaDub Demo — Build a Shopify Store using Claude AI',
        glossary: ['AvaDub', 'Shopify', 'Claude AI'],
      },
    });
    const mtMs = Math.round(performance.now() - mtStart);
    const displayText =
      settings.targetLang === 'fa'
        ? stripPersianDiacritics(translatedText)
        : translatedText;
    this.updateTelemetry({ translatedText: displayText, lastMtMs: mtMs, step: 'speaking' });

    if (translatedText) {
      const ttsText =
        settings.targetLang === 'fa'
          ? preparePersianForTts(translatedText)
          : translatedText;
      if (!this.useWebSpeech && ttsText) {
        const ttsStart = performance.now();
        const phonemeIds = await this.phonemizeText(ttsText);
        if (phonemeIds.length > 0) {
          const wavBuffer = await this.mtWorker.call<ArrayBuffer>({
            type: 'SYNTHESIZE_PHONEMES',
            phonemeIds,
            rate: settings.dubRate,
          });
          this.updateTelemetry({ lastTtsMs: Math.round(performance.now() - ttsStart) });
          if (wavBuffer.byteLength > 44) {
            this.playbackQueue.enqueue({
              id: `demo-${Date.now()}`,
              blob: new Blob([wavBuffer], { type: 'audio/wav' }),
              rate: 1.0,
              volume: settings.dubVolume,
            });
          }
        }
      } else if (ttsText && typeof speechSynthesis !== 'undefined') {
        const utt = new SpeechSynthesisUtterance(ttsText);
        utt.lang = settings.targetLang === 'fa' ? 'fa-IR' : 'en-US';
        utt.rate = settings.dubRate;
        utt.volume = Math.min(1, settings.dubVolume);
        speechSynthesis.speak(utt);
      }
    }

    this.updateTelemetry({ step: 'idle' });
    return { translatedText };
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
    case 'OFFSCREEN_PRELOAD_TIER': {
      sendResponse({ ok: true, started: true });
      void controller.preloadTier(message.tier, message.settings).catch(() => {});
      return false;
    }
    case 'OFFSCREEN_START_CAPTURE': {
      void controller
        .startCapture(message.streamId, message.tabId, message.settings)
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
      controller.handleVideoSync(message.sync);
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
