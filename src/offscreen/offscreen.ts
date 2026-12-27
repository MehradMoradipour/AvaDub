import { DubPlaybackQueue } from '../audio/playback-queue';
import { downsampleTo16k, VadSpeechChunker } from '../audio/vad-chunker';
import { LocalWhisperASR } from '../engines/local-asr';
import {
  checkChromeTranslatorSupport,
  LocalTranslator,
} from '../engines/local-translator';
import { LocalTTS } from '../engines/local-tts';
import {
  clearAllCachedModels,
  deleteSingleCachedModel,
  formatBytes,
  inspectModelCache,
} from '../engines/model-cache';
import { buildHardwareCapabilities } from '../shared/tiers';
import type {
  AvaDubSettings,
  ExtensionStateSnapshot,
  HardwareCapabilities,
  HardwareTierId,
  LanguageCode,
  ModelProgress,
  PipelineStage,
  RuntimeMessage,
  SessionStatus,
  StorageInventory,
  SubtitlePayload,
} from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';

class OffscreenPipelineController {
  private asr = new LocalWhisperASR();
  private translator = new LocalTranslator();
  private tts = new LocalTTS();
  private chunker = new VadSpeechChunker();
  private playbackQueue: DubPlaybackQueue;

  private settings: AvaDubSettings = { ...DEFAULT_SETTINGS };
  private hardware: HardwareCapabilities | null = null;
  private storage: StorageInventory | null = null;
  private isRunning = false;
  private isDownloading = false;
  private modelsReadyForRun = false;
  private activeTabId: number | null = null;
  private status: SessionStatus = 'idle';
  private statusDetail = '';
  private lastError: string | null = null;
  private audioLevel = 0;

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

  private pendingSegments: Float32Array[] = [];
  private isInferring = false;
  private lastLevelEmit = 0;
  private lastYtCaptionAt = 0;
  private activeSessionToken = 0;

  constructor() {
    this.playbackQueue = new DubPlaybackQueue({
      maxQueueSize: 3,
      onSpeakingChange: (speaking) => {
        this.isSpeakingDub = speaking;
        this.applyDuckingVolume();
        if (this.isRunning && this.modelsReadyForRun) {
          this.setStatus(speaking ? 'speaking' : 'listening');
        }
      },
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
      audioLevel: this.audioLevel,
    };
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
    this.emitState({ hardware: this.hardware, storage: this.storage });
    return this.hardware;
  }

  async inspectStorage(): Promise<StorageInventory> {
    this.storage = await inspectModelCache();
    this.emitState({ storage: this.storage });
    return this.storage;
  }

  async deleteModel(modelId: string): Promise<StorageInventory> {
    if (this.models.asr.modelId === modelId) {
      await this.asr.dispose();
      this.models.asr = { stage: 'asr', modelId: '', status: 'idle', progress: 0 };
      this.modelsReadyForRun = false;
    }
    if (this.models.mt.modelId === modelId) {
      await this.translator.dispose();
      this.models.mt = { stage: 'mt', modelId: '', status: 'idle', progress: 0 };
      this.modelsReadyForRun = false;
    }
    if (this.models.tts.modelId === modelId) {
      await this.tts.dispose();
      this.models.tts = { stage: 'tts', modelId: '', status: 'idle', progress: 0 };
      this.modelsReadyForRun = false;
    }

    this.storage = await deleteSingleCachedModel(modelId);
    this.emitState({ storage: this.storage, models: { ...this.models } });
    return this.storage;
  }

  async preloadTier(tier: HardwareTierId, settings: AvaDubSettings): Promise<void> {
    if (this.isDownloading) return;
    this.isDownloading = true;
    this.lastError = null;
    this.settings = { ...settings, tier };

    const hw = this.hardware ?? (await this.detectHardware());
    this.emitState({ isDownloading: true, lastError: null });
    this.setStatus('downloading', '');

    const onProgress = (p: ModelProgress) => {
      this.models[p.stage] = p;
      const bytesText =
        p.loadedBytes && p.totalBytes
          ? ` (${formatBytes(p.loadedBytes)} / ${formatBytes(p.totalBytes)})`
          : '';
      const shortName = p.modelId.split('/').pop() || p.modelId;
      const detail =
        p.status === 'downloading'
          ? `${shortName}: ${p.progress}%${bytesText}`
          : p.status === 'error'
            ? p.error || 'Error'
            : '';
      this.status = p.status === 'error' ? 'error' : 'downloading';
      this.statusDetail = detail;
      this.emitState({
        models: { ...this.models },
        status: this.status,
        statusDetail: this.statusDetail,
      });
    };

    try {
      await this.asr.init(settings.asrModelId, tier, hw.hasWebGPU, onProgress);
      await this.translator.init(settings.mtModelId, tier, hw.hasWebGPU, onProgress);
      if (settings.enableDubbing) {
        await this.tts.init(settings.ttsModelId, settings.targetLang, onProgress);
      }
      this.storage = await inspectModelCache();
      this.modelsReadyForRun = true;
      this.lastError = null;
      this.emitState({ storage: this.storage, lastError: null });
      if (!this.isRunning) {
        this.setStatus('idle', '');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.modelsReadyForRun = false;
      this.storage = await inspectModelCache();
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

  /**
   * Captures tab audio immediately (keeping original audio audible at 100% while
   * models load in the background) so sendResponse returns quickly and never times out.
   */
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
    this.modelsReadyForRun = false;
    this.lastError = null;
    this.setStatus('starting', 'Connecting tab audio...');

    this.chunker.updateConfig({
      rmsThreshold: settings.vadThreshold,
      minSilenceMs: settings.minSilenceMs,
      maxChunkMs: Math.round(settings.maxChunkSeconds * 1000),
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
      this.playbackQueue.attachAudioContext(this.captureCtx);

      const source = this.captureCtx.createMediaStreamSource(this.mediaStream);
      this.passThroughGain = this.captureCtx.createGain();
      // Keep original audio 100% audible until models finish loading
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
        const { rms, segment } = this.chunker.push(pcm16k);

        const now = Date.now();
        if (now - this.lastLevelEmit > 160) {
          this.lastLevelEmit = now;
          this.audioLevel = Math.min(1, rms * 8);
          this.emitState({ audioLevel: this.audioLevel });
        }

        if (segment && this.modelsReadyForRun) {
          const ytActive =
            this.settings.useYoutubeCaptions && Date.now() - this.lastYtCaptionAt < 6500;
          if (!ytActive) {
            this.enqueueSegment(segment);
          }
        }
      };

      source.connect(this.workletNode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.setStatus('error', msg);
      await this.stopCapture();
      throw err;
    }

    // Kick off model initialization asynchronously so startCapture returns cleanly right away
    void this.preloadTier(settings.tier, settings)
      .then(() => {
        if (this.isRunning && sessionToken === this.activeSessionToken) {
          this.modelsReadyForRun = true;
          this.setStatus('listening', '');
          this.applyDuckingVolume();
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
      this.settings.targetLang !== settings.targetLang;

    this.settings = { ...settings };

    this.chunker.updateConfig({
      rmsThreshold: settings.vadThreshold,
      minSilenceMs: settings.minSilenceMs,
      maxChunkMs: Math.round(settings.maxChunkSeconds * 1000),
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
    this.isRunning = false;
    this.modelsReadyForRun = false;
    this.pendingSegments = [];
    this.chunker.reset();
    this.playbackQueue.clear();
    this.tts.stop();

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
    }
    this.emitState({ isRunning: false, activeTabId: null, audioLevel: 0 });
  }

  async clearModelCache(): Promise<StorageInventory> {
    await this.asr.dispose();
    await this.translator.dispose();
    await this.tts.dispose();
    this.modelsReadyForRun = false;

    this.storage = await clearAllCachedModels();

    this.models = {
      asr: { stage: 'asr', modelId: '', status: 'idle', progress: 0 },
      mt: { stage: 'mt', modelId: '', status: 'idle', progress: 0 },
      tts: { stage: 'tts', modelId: '', status: 'idle', progress: 0 },
    };
    this.emitState({ models: { ...this.models }, storage: this.storage });
    return this.storage;
  }

  private applyDuckingVolume(): void {
    if (!this.passThroughGain || !this.captureCtx) return;
    if (!this.modelsReadyForRun) {
      this.passThroughGain.gain.setTargetAtTime(1.0, this.captureCtx.currentTime, 0.08);
      return;
    }
    const targetGain =
      this.settings.enableDubbing && this.isSpeakingDub
        ? this.settings.originalVolume
        : this.settings.enableDubbing
          ? Math.max(this.settings.originalVolume, 0.45)
          : 1.0;

    this.passThroughGain.gain.setTargetAtTime(
      Math.max(0, Math.min(1, targetGain)),
      this.captureCtx.currentTime,
      0.08
    );
  }

  private enqueueSegment(segment: Float32Array): void {
    while (this.pendingSegments.length >= 2) {
      this.pendingSegments.shift();
    }
    this.pendingSegments.push(segment);
    if (!this.isInferring) {
      void this.processLoop();
    }
  }

  private async processLoop(): Promise<void> {
    if (this.isInferring) return;
    this.isInferring = true;

    try {
      while (this.isRunning && this.modelsReadyForRun && this.pendingSegments.length > 0) {
        const segment = this.pendingSegments.shift();
        if (!segment) continue;
        await this.processSegment(segment);
      }
    } finally {
      this.isInferring = false;
      if (this.isRunning && this.modelsReadyForRun && !this.isSpeakingDub) {
        this.setStatus('listening');
      }
    }
  }

  async handleYoutubeCaption(text: string): Promise<void> {
    if (!this.isRunning || !this.modelsReadyForRun || !this.settings.useYoutubeCaptions) return;
    const clean = text.trim();
    if (!clean) return;
    this.lastYtCaptionAt = Date.now();
    this.pendingSegments = [];
    await this.translateAndSpeak(clean, performance.now());
  }

  private async processSegment(pcm16k: Float32Array): Promise<void> {
    const startedAt = performance.now();
    this.setStatus('processing');

    try {
      const asrResult = await this.asr.transcribe(pcm16k, this.settings.sourceLang);
      if (!asrResult.text || !this.isRunning) return;
      await this.translateAndSpeak(asrResult.text, startedAt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.emitState({ lastError: msg });
    }
  }

  async translateAndSpeak(
    sourceText: string,
    startedAt = performance.now()
  ): Promise<{ translatedText: string; audioBytes: number } | null> {
    this.setStatus('processing');

    try {
      const effectiveSource: Exclude<LanguageCode, 'auto'> =
        this.settings.sourceLang === 'auto'
          ? /[\u0600-\u06FF]/.test(sourceText)
            ? 'fa'
            : 'en'
          : this.settings.sourceLang;

      const translatedText = await this.translator.translate(
        sourceText,
        effectiveSource,
        this.settings.targetLang
      );
      if (!translatedText) return null;

      const latencyMs = Math.round(performance.now() - startedAt);
      const subtitle: SubtitlePayload = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        sourceText,
        translatedText,
        sourceLang: effectiveSource,
        targetLang: this.settings.targetLang,
        latencyMs,
        tier: this.settings.tier,
      };

      if (this.activeTabId !== null) {
        void chrome.runtime.sendMessage({
          type: 'OFFSCREEN_SUBTITLE_EVENT',
          tabId: this.activeTabId,
          subtitle,
        } satisfies RuntimeMessage);
      }

      let audioBytes = 0;
      if (this.settings.enableDubbing) {
        const output = await this.tts.synthesize(
          translatedText,
          this.settings.targetLang,
          {
            rate: this.settings.dubRate,
            volume: this.settings.dubVolume,
          }
        );

        audioBytes = output.blob?.size ?? 0;
        if (this.isRunning && (output.blob || output.audioBuffer)) {
          this.playbackQueue.enqueue({
            id: subtitle.id,
            blob: output.blob,
            audioBuffer: output.audioBuffer,
            rate: this.settings.dubRate,
            volume: this.settings.dubVolume,
          });
        }
      }

      return { translatedText, audioBytes };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.emitState({ lastError: msg });
      return null;
    }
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

// Expose clean diagnostic handle on globalThis for E2E verification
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
      // Return immediately so popup/service-worker message channel never times out on big downloads
      sendResponse({ ok: true, started: true });
      void controller.preloadTier(message.tier, message.settings).catch(() => {
        // Error already published via OFFSCREEN_STATE_EVENT
      });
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
    case 'OFFSCREEN_YT_CAPTION': {
      void controller.handleYoutubeCaption(message.text);
      return false;
    }
    default:
      return false;
  }
});
