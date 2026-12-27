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
  private isRunning = false;
  private isDownloading = false;
  private activeTabId: number | null = null;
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

  constructor() {
    this.playbackQueue = new DubPlaybackQueue({
      maxQueueSize: 3,
      onSpeakingChange: (speaking) => {
        this.isSpeakingDub = speaking;
        this.applyDuckingVolume();
        if (this.isRunning) {
          this.setStatus(speaking ? 'speaking' : 'listening');
        }
      },
    });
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

    const storage = await inspectModelCache();
    this.emitState({ hardware: this.hardware, storage });
    return this.hardware;
  }

  async inspectStorage(): Promise<StorageInventory> {
    const storage = await inspectModelCache();
    this.emitState({ storage });
    return storage;
  }

  async deleteModel(modelId: string): Promise<StorageInventory> {
    if (this.models.asr.modelId === modelId) {
      await this.asr.dispose();
      this.models.asr = { stage: 'asr', modelId: '', status: 'idle', progress: 0 };
    }
    if (this.models.mt.modelId === modelId) {
      await this.translator.dispose();
      this.models.mt = { stage: 'mt', modelId: '', status: 'idle', progress: 0 };
    }
    if (this.models.tts.modelId === modelId) {
      await this.tts.dispose();
      this.models.tts = { stage: 'tts', modelId: '', status: 'idle', progress: 0 };
    }

    const storage = await deleteSingleCachedModel(modelId);
    this.emitState({ storage, models: { ...this.models } });
    return storage;
  }

  async preloadTier(tier: HardwareTierId, settings: AvaDubSettings): Promise<void> {
    if (this.isDownloading) return;
    this.isDownloading = true;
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
      const detail =
        p.status === 'downloading'
          ? `${p.modelId}: ${p.progress}%${bytesText}`
          : p.status === 'error'
            ? p.error || 'Error'
            : '';
      this.emitState({
        models: { ...this.models },
        status: p.status === 'error' ? 'error' : this.isRunning ? 'starting' : 'downloading',
        statusDetail: detail,
      });
    };

    try {
      await this.asr.init(settings.asrModelId, tier, hw.hasWebGPU, onProgress);
      await this.translator.init(settings.mtModelId, tier, hw.hasWebGPU, onProgress);
      if (settings.enableDubbing) {
        await this.tts.init(settings.ttsModelId, settings.targetLang, onProgress);
      }
      const storage = await inspectModelCache();
      this.emitState({ storage, lastError: null });
      if (!this.isRunning) {
        this.setStatus('idle', '');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const storage = await inspectModelCache();
      this.emitState({ storage, lastError: msg, status: 'error', statusDetail: msg });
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
    this.settings = { ...settings };
    this.activeTabId = tabId;
    this.isRunning = true;
    this.setStatus('starting', 'Initializing audio capture & local AI...');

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
        if (!this.isRunning) return;
        const pcm16k = downsampleTo16k(event.data, inputSampleRate);
        const { rms, segment } = this.chunker.push(pcm16k);

        const now = Date.now();
        if (now - this.lastLevelEmit > 160) {
          this.lastLevelEmit = now;
          this.emitState({ audioLevel: Math.min(1, rms * 8) });
        }

        if (segment) {
          // Skip Whisper ASR while live YouTube captions are actively streaming
          const ytActive =
            this.settings.useYoutubeCaptions && Date.now() - this.lastYtCaptionAt < 6500;
          if (!ytActive) {
            this.enqueueSegment(segment);
          }
        }
      };

      source.connect(this.workletNode);

      await this.preloadTier(settings.tier, settings);

      if (this.isRunning) {
        this.setStatus('listening', '');
        this.applyDuckingVolume();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus('error', msg);
      this.emitState({ lastError: msg, isRunning: false });
      await this.stopCapture();
      throw err;
    }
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

    // Only reload automatically if live dubbing is currently active
    if (this.isRunning && modelsChanged) {
      void this.preloadTier(settings.tier, settings).then(() => {
        if (this.isRunning) this.setStatus('listening');
      });
    }
  }

  async stopCapture(): Promise<void> {
    this.isRunning = false;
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
    this.setStatus('idle', '');
    this.emitState({ isRunning: false, activeTabId: null, audioLevel: 0 });
  }

  async clearModelCache(): Promise<StorageInventory> {
    await this.asr.dispose();
    await this.translator.dispose();
    await this.tts.dispose();

    const storage = await clearAllCachedModels();

    this.models = {
      asr: { stage: 'asr', modelId: '', status: 'idle', progress: 0 },
      mt: { stage: 'mt', modelId: '', status: 'idle', progress: 0 },
      tts: { stage: 'tts', modelId: '', status: 'idle', progress: 0 },
    };
    this.emitState({ models: { ...this.models }, storage });
    return storage;
  }

  private applyDuckingVolume(): void {
    if (!this.passThroughGain || !this.captureCtx) return;
    const targetGain =
      this.settings.enableDubbing && this.isSpeakingDub
        ? this.settings.originalVolume
        : this.settings.enableDubbing
          ? Math.max(this.settings.originalVolume, 0.35)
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
      while (this.isRunning && this.pendingSegments.length > 0) {
        const segment = this.pendingSegments.shift();
        if (!segment) continue;
        await this.processSegment(segment);
      }
    } finally {
      this.isInferring = false;
      if (this.isRunning && !this.isSpeakingDub) {
        this.setStatus('listening');
      }
    }
  }

  async handleYoutubeCaption(text: string): Promise<void> {
    if (!this.isRunning || !this.settings.useYoutubeCaptions) return;
    const clean = text.trim();
    if (!clean) return;
    this.lastYtCaptionAt = Date.now();
    this.pendingSegments = []; // Avoid duplicate Whisper processing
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
      this.emitState({ lastError: msg });
    }
  }

  private async translateAndSpeak(sourceText: string, startedAt: number): Promise<void> {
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
      if (!translatedText || !this.isRunning) return;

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

      if (this.settings.enableDubbing && this.isRunning) {
        const output = await this.tts.synthesize(
          translatedText,
          this.settings.targetLang,
          {
            rate: this.settings.dubRate,
            volume: this.settings.dubVolume,
          }
        );

        if (output.blob || output.audioBuffer) {
          this.playbackQueue.enqueue({
            id: subtitle.id,
            blob: output.blob,
            audioBuffer: output.audioBuffer,
            rate: this.settings.dubRate,
            volume: this.settings.dubVolume,
          });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emitState({ lastError: msg });
    }
  }

  private setStatus(status: SessionStatus, detail = ''): void {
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

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  switch (message.type) {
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
      void controller
        .preloadTier(message.tier, message.settings)
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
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
