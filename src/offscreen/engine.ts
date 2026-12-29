import { SILERO_FRAME_SAMPLES, SileroVadEngine } from '../audio/silero-vad';
import { computeRms, downsampleTo16k, VadSpeechChunker } from '../audio/vad-chunker';
import { STATUS_DETAIL } from '../shared/status-text';
import { setCustomModels } from '../shared/tiers';
import type { AvaDubSettings, DeviceMemory } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';
import { LiveDub } from './dub/live-dub';
import { LinePlayer } from './dub/play-lines';
import { LinePreparer } from './dub/prepare-lines';
import { resolveCaptionLang } from './dub/source-language';
import { Speech } from './dub/speak';
import { Translator } from './dub/translate';
import { WatchedVideo } from './dub/watched-video';
import { DubLogs } from './logs';
import { ModelLoader } from './models/load-models';
import { ModelMemory } from './models/model-memory';
import { OnlineLimits } from './models/online-limits';
import { Report } from './report';
import { AutoTest } from './tools/auto-test';
import { ModelComparison } from './tools/compare-models';
import { Samples } from './tools/samples';
import { VoiceChoice } from './voices/voice-choice';

/** How long YouTube gets to deliver its captions before the listening model is loaded. */
const CAPTION_WAIT_MS = 6000;
/** The original sound stays low between lines that follow each other this closely. */
const DUCK_GAP_MS = 4000;

const GEMINI_SETTINGS: Array<keyof AvaDubSettings> = [
  'geminiApiKey',
  'geminiModelId',
  'geminiTtsModelId',
];
/** Lines have to be translated again when one of these changes. */
const TRANSLATION_SETTINGS: Array<keyof AvaDubSettings> = [
  'sourceLang',
  'targetLang',
  'mtProvider',
  'mtModelId',
  'geminiModelId',
  'customGlossaryText',
];
/** Other models may have to be loaded when one of these changes. */
const MODEL_SETTINGS: Array<keyof AvaDubSettings> = [
  'targetLang',
  'outputMode',
  'enableDubbing',
  'asrProvider',
  'asrModelId',
  'mtProvider',
  'mtModelId',
  'ttsProvider',
  'ttsModelId',
];

function hasChanged(
  before: AvaDubSettings,
  after: AvaDubSettings,
  names: Array<keyof AvaDubSettings>
): boolean {
  return names.some((name) => before[name] !== after[name]);
}

/** The dub engine. It runs in a hidden page, next to the workers with the AI models. */
export class Engine {
  // <parts>
  readonly video = new WatchedVideo(this);
  readonly preparer = new LinePreparer(this);
  readonly player = new LinePlayer(this);
  readonly liveDub = new LiveDub(this);
  readonly voices = new VoiceChoice(this);
  readonly translator = new Translator(this);
  readonly speech = new Speech(this);
  readonly loader = new ModelLoader(this);
  readonly modelMemory = new ModelMemory(this);
  readonly autoTest = new AutoTest(this);
  readonly modelComparison = new ModelComparison(this);
  readonly samples = new Samples(this);
  readonly limits = new OnlineLimits(this);
  readonly logs = new DubLogs(this);
  readonly report = new Report(this);

  private chunker = new VadSpeechChunker();
  private sileroVad = new SileroVadEngine();
  private pcmScratch = new Float32Array(8192);
  private pcmScratchLen = 0;
  private vadFrameQueue: Float32Array[] = [];
  private isRunningVad = false;
  vadMode: 'silero-v5' | 'energy-rms' = 'energy-rms';
  /** True while captions may still arrive, so the listening model is not needed yet. */
  captionsPending = false;
  /** False on pages that never deliver captions. */
  private captionsPossible = false;
  private sourceToken = 0;

  private currentSettings: AvaDubSettings = { ...DEFAULT_SETTINGS };
  isRunning = false;
  activeTabId: number | null = null;

  private mediaStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private passThroughGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  activeSessionToken = 0;
  private lastPassThroughGain = -1;

  get settings(): AvaDubSettings {
    return this.currentSettings;
  }

  set settings(settings: AvaDubSettings) {
    const { customModels } = settings;
    const changed = JSON.stringify(customModels) !== JSON.stringify(this.settings.customModels);
    this.currentSettings = settings;
    if (!changed) return;
    setCustomModels(customModels);
    this.loader.asrWorker.setCustomModels(customModels);
    this.loader.mtWorker.setCustomModels(customModels);
  }

  shouldDub(): boolean {
    return this.settings.outputMode !== 'subtitles' && this.settings.enableDubbing;
  }

  async startCapture(
    streamId: string,
    tabId: number,
    settings: AvaDubSettings,
    captionsPossible: boolean,
    memory: DeviceMemory | null
  ): Promise<void> {
    // The dub goes first: a running Auto test or model comparison ends here
    this.loader.cancelCount += 1;
    const sessionToken = await this.endSession();
    // Another start or a stop came while the last sound was closing
    if (sessionToken !== this.activeSessionToken) return;

    this.modelMemory.memory = memory;
    this.useSettings(this.modelMemory.limitToMemory(settings));
    this.activeTabId = tabId;
    this.isRunning = true;
    this.captionsPossible = captionsPossible;
    this.report.lastError = null;
    // The background worker sends captions and the video position only while it knows this tab
    this.report.emitState({ isRunning: true, activeTabId: tabId, lastError: null });
    this.liveDub.recentSpoken = [];
    this.report.updateTelemetry({
      heardText: '',
      translatedText: '',
      lastAsrMs: 0,
      lastMtMs: 0,
      lastTtsMs: 0,
    });
    this.preparer.scheduler.clear();
    this.video.currentVideoTimeMs = 0;
    this.video.currentPlaybackRate = 1.0;
    this.video.videoPausedByUser = false;
    this.preparer.waitingForInitialBuffer = false;
    this.player.noHoldBeforeMs = 0;
    this.voices.director.reset();
    this.voices.updateDirector();
    this.report.setStatus('starting', 'Connecting tab audio...');
    this.report.log('info', 'session', 'Starting tab capture', {
      tabId,
      mode: settings.outputMode,
      autoPause: settings.autoPauseVideo,
      smartSync: settings.smartSyncPause,
    });
    this.logs.beginSessionRecord();

    if (settings.autoPauseVideo) {
      this.video.controlVideo('pause');
    }

    this.configureChunker();
    this.pcmScratchLen = 0;
    this.vadFrameQueue = [];

    // Warm up lightweight 639 KB Silero neural VAD in background (energy RMS runs seamlessly until ready)
    void this.sileroVad
      .init(chrome.runtime.getURL('wasm/'))
      .then((ok) => {
        if (ok && sessionToken === this.activeSessionToken) {
          this.sileroVad.resetState();
          this.vadMode = 'silero-v5';
          this.report.log('info', 'vad', 'Silero neural VAD v5 active (filters music & noise)');
        }
      })
      .catch(() => {
        if (sessionToken === this.activeSessionToken) this.vadMode = 'energy-rms';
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
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (sessionToken !== this.activeSessionToken) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.mediaStream = stream;

      this.captureCtx = new AudioContext();
      if (this.captureCtx.state === 'suspended') {
        await this.captureCtx.resume();
        if (sessionToken !== this.activeSessionToken) return;
      }
      this.speech.playbackQueue.attachAudioContext(this.captureCtx);

      const source = this.captureCtx.createMediaStreamSource(this.mediaStream);
      this.passThroughGain = this.captureCtx.createGain();
      this.passThroughGain.gain.value = 1.0;
      this.lastPassThroughGain = 1;
      source.connect(this.passThroughGain);
      this.passThroughGain.connect(this.captureCtx.destination);

      const processorUrl = chrome.runtime.getURL('audio-processor.js');
      await this.captureCtx.audioWorklet.addModule(processorUrl);
      if (sessionToken !== this.activeSessionToken) return;
      this.workletNode = new AudioWorkletNode(this.captureCtx, 'avadub-audio-processor');

      const inputSampleRate = this.captureCtx.sampleRate;
      this.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (!this.isRunning || sessionToken !== this.activeSessionToken) return;
        const pcm16k = downsampleTo16k(event.data, inputSampleRate);
        this.handleIncomingPcm16k(pcm16k, sessionToken);
      };

      source.connect(this.workletNode);
    } catch (err) {
      if (sessionToken !== this.activeSessionToken) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.report.lastError = msg;
      this.report.log('error', 'capture', msg);
      this.report.setStatus('error', msg);
      const stopped = await this.stopCapture();
      if (stopped !== this.activeSessionToken) return;
      throw err;
    }

    this.captionsPending = captionsPossible && settings.translationSourceMode !== 'live-audio';
    void this.prepareSource(sessionToken).catch(async (err) => {
      if (sessionToken === this.activeSessionToken) {
        const msg = err instanceof Error ? err.message : String(err);
        this.report.lastError = msg;
        const stopped = await this.stopCapture();
        if (stopped !== this.activeSessionToken) return;
        this.report.setStatus('error', msg);
        this.report.emitState({ lastError: msg, isRunning: false });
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
      await this.loader.preloadModels(this.settings);
      if (!isCurrent()) return;
      if (!this.loader.modelsReadyForRun) {
        // The download was cancelled, so there is nothing to run
        await this.stopCapture();
        return;
      }
    }
    this.chunker.reset();
    this.applyDuckingVolume();

    if (this.captionsPending && !this.preparer.scheduler.isActive) {
      this.report.setStatus('processing', STATUS_DETAIL.checkingCaptions);
      while (!this.preparer.scheduler.isActive && isCurrent() && Date.now() < captionDeadline) {
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!isCurrent()) return;
    }

    if (this.captionsPending && !this.preparer.scheduler.isActive) {
      this.captionsPending = false;
      this.report.log(
        'info',
        'session',
        'No captions on this video, listening to the audio instead'
      );
      this.report.setStatus('processing', STATUS_DETAIL.noCaptions);
      await this.loader.preloadModels(this.settings);
      if (!isCurrent()) return;
    }
    this.captionsPending = false;

    // Captions can still arrive while the listening model loads
    if (this.preparer.scheduler.isActive) {
      this.preparer.startLookAhead();
      return;
    }

    this.logs.recorder?.setSource('live-audio');
    this.report.log('info', 'session', 'Live audio active (speech detection and recognition)');
    this.report.setStatus('listening', '');
    if (this.settings.autoPauseVideo) {
      this.video.controlVideo('play');
    }
  }

  /** Chooses captions or live audio again during a session, e.g. for the next video. */
  prepareSourceInBackground(modelsLoaded = false): void {
    void this.prepareSource(this.activeSessionToken, modelsLoaded).catch(() => {
      // preloadModels already reported the error
    });
  }

  /** Takes over the settings. A new key or model starts without the limits of the old one. */
  useSettings(settings: AvaDubSettings): void {
    const isChanged = hasChanged(this.settings, settings, GEMINI_SETTINGS);
    this.settings = settings;
    if (!isChanged) return;
    this.limits.geminiTextCooldownUntil = 0;
    this.limits.geminiTtsDailyBlocked = false;
    this.limits.apiUsage = {
      ...this.limits.apiUsage,
      dailyLimitHit: false,
      cooldownUntilMs: 0,
      rateLimitMessage: '',
      autoFallbackActive: false,
    };
    this.report.emitState({ apiUsage: { ...this.limits.apiUsage } });
  }

  private configureChunker(): void {
    const { vadThreshold, minSilenceMs, maxChunkSeconds } = this.settings;
    this.chunker.updateConfig({
      rmsThreshold: vadThreshold,
      minSilenceMs,
      maxChunkMs: Math.max(4000, Math.round(maxChunkSeconds * 1000)),
    });
  }

  updateSettings(chosen: AvaDubSettings): void {
    const previous = this.settings;
    const settings = this.modelMemory.limitToMemory(chosen);
    const isChanged = (names: Array<keyof AvaDubSettings>) => hasChanged(previous, settings, names);
    const wasDubbing = this.shouldDub();

    this.useSettings(settings);
    this.configureChunker();
    this.speech.playbackQueue.setVolume(settings.dubVolume);
    if (wasDubbing && !this.shouldDub()) this.player.silence();
    this.voices.updateDirector();
    this.applyDuckingVolume();
    if (!this.isRunning) return;

    if (isChanged(TRANSLATION_SETTINGS)) {
      this.preparer.preparedVersion += 1;
      this.preparer.batchTranslations.clear();
      this.translator.glossaryWords.clear();
      // Lines in the wrong language are useless, all others are better than silence
      if (isChanged(['targetLang'])) this.preparer.scheduler.clearRendered();
      else this.preparer.scheduler.markOutdated();
    }

    if (
      isChanged(['translationSourceMode']) ||
      (isChanged(['sourceLang']) && this.needsOtherCaptions())
    ) {
      this.restartSource(isChanged(MODEL_SETTINGS));
    } else if (isChanged(MODEL_SETTINGS)) {
      void this.loader.reloadModels();
    } else {
      // Prepares the next lines again with the new voices and speed
      void this.preparer.lookAheadLoop(this.activeSessionToken);
    }
  }

  /** The captions in use are not in the language that the person chose for the video. */
  private needsOtherCaptions(): boolean {
    const { sourceLang, translationSourceMode } = this.settings;
    if (translationSourceMode === 'live-audio') return false;
    const pack = this.preparer.scheduler.getPack();
    return !pack || (sourceLang !== 'auto' && resolveCaptionLang(pack.lang) !== sourceLang);
  }

  /** Changes between captions and listening, or to captions in another language. */
  private restartSource(modelsChanged: boolean): void {
    this.player.silence();
    this.preparer.dropCaptions();
    this.preparer.waitingForInitialBuffer = false;
    this.liveDub.pendingAudioSegments = [];
    this.liveDub.pendingTranslations = [];
    if (!this.settings.autoPauseVideo) this.video.controlVideo('play');
    this.captionsPending =
      this.captionsPossible && this.settings.translationSourceMode !== 'live-audio';
    if (modelsChanged || !this.captionsPending) this.loader.modelsReadyForRun = false;
    this.prepareSourceInBackground();
  }

  /** Returns the number of the ended session. Another number means that a new one has begun. */
  async stopCapture(): Promise<number> {
    const sessionToken = await this.endSession();
    if (sessionToken !== this.activeSessionToken) return sessionToken;
    if (!this.loader.isDownloading) {
      this.report.setStatus('idle', '');
      this.report.updateTelemetry({ step: 'idle' });
    }
    this.report.emitState({ isRunning: false, activeTabId: null, audioLevel: 0 });
    this.modelMemory.scheduleRelease();
    return sessionToken;
  }

  /** Ends a dub without a message, because the next one may start right after it. */
  private async endSession(): Promise<number> {
    // Counts before the first wait, because another start or stop can come during it
    const sessionToken = ++this.activeSessionToken;
    this.sourceToken++;
    this.captionsPending = false;
    if (this.video.pausedVideoForSync) {
      this.video.controlVideo('resume');
    }
    this.logs.finishSessionRecord();
    this.logs.finishTranslationLog();

    this.isRunning = false;
    this.loader.asrWorker.finishLineFirst();
    this.liveDub.isAsrBusy = false;
    this.liveDub.isMtBusy = false;
    this.liveDub.pendingAudioSegments = [];
    this.liveDub.pendingTranslations = [];
    this.preparer.dropCaptions();
    this.player.dropWaitingLines();
    this.preparer.waitingForInitialBuffer = false;
    this.video.videoPausedByUser = false;
    this.voices.director.reset();
    this.voices.unloadSpeakerModel();
    this.pcmScratchLen = 0;
    this.vadFrameQueue = [];
    this.sileroVad.resetState();
    this.chunker.reset();
    this.speech.playbackQueue.clear();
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

    const ctx = this.captureCtx;
    this.captureCtx = null;
    this.activeTabId = null;
    this.speech.isSpeakingDub = false;
    this.report.audioLevel = 0;

    try {
      await ctx?.close();
    } catch {
      // Ignore close errors
    }
    return sessionToken;
  }

  /** The check it returns is true as soon as the dub that runs now has ended. */
  watchSession(): () => boolean {
    const { activeSessionToken, isRunning } = this;
    // Work outside a dub, such as the comparison of models, does not end with one
    return () => isRunning && activeSessionToken !== this.activeSessionToken;
  }

  applyDuckingVolume(): void {
    if (!this.passThroughGain || !this.captureCtx) return;
    const gain = Math.max(0, Math.min(1, this.getOriginalVolume()));
    if (gain === this.lastPassThroughGain) return;
    this.lastPassThroughGain = gain;
    this.passThroughGain.gain.setTargetAtTime(gain, this.captureCtx.currentTime, 0.08);
  }

  /** The original sound is low during the dub and comes back in longer breaks. */
  private getOriginalVolume(): number {
    if (!this.shouldDub()) return 1;
    const isTalking =
      this.speech.isSpeakingDub ||
      this.player.waitingCues.size > 0 ||
      this.preparer.scheduler.hasLineWithin(
        this.video.currentVideoTimeMs,
        DUCK_GAP_MS,
        !this.loader.modelsReadyForRun
      );
    if (isTalking) return this.settings.originalVolume;
    if (this.preparer.scheduler.isActive || !this.loader.modelsReadyForRun) return 1;
    return Math.max(this.settings.originalVolume, 0.55);
  }

  private handleIncomingPcm16k(pcm16k: Float32Array, sessionToken: number): void {
    // Captions already tell when somebody speaks, so skip neural VAD & chunking (>90% less CPU!)
    if (this.preparer.scheduler.isActive) {
      if (this.voices.matchesSpeakers) this.voices.director.hear(pcm16k);
      const now = Date.now();
      if (now - this.report.lastLevelEmit > 150) {
        this.report.emitAudioLevel(computeRms(pcm16k));
      }
      return;
    }

    if (!this.sileroVad.isReady) {
      const { rms, segment } = this.chunker.push(pcm16k);
      this.report.emitAudioLevel(rms);
      this.liveDub.maybeEnqueueSegment(segment);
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
      this.vadFrameQueue.push(this.pcmScratch.slice(offset, offset + SILERO_FRAME_SAMPLES));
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
        if (sessionToken !== this.activeSessionToken) {
          // Silero updates its recurrent state asynchronously. Never overlap two runs.
          this.sileroVad.resetState();
          break;
        }
        const { rms, segment } = this.chunker.push(frame, speechProb);
        this.report.emitAudioLevel(rms);
        this.liveDub.maybeEnqueueSegment(segment);
      }
    } finally {
      this.isRunningVad = false;
      if (this.isRunning && this.vadFrameQueue.length) {
        void this.drainVadQueue(this.activeSessionToken);
      }
    }
  }
}
