import { downsampleTo16k } from '../audio/vad-chunker';
import { STATUS_DETAIL } from '../shared/status-text';
import type { AvaDubSettings, DeviceMemory } from '../shared/types';
import { resolveCaptionLang } from './dub/source-language';
import type { Engine } from './engine';

/** How long YouTube gets to deliver its captions before the listening model is loaded. */
const CAPTION_WAIT_MS = 6000;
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

/** Starts and ends a dub, chooses captions or listening, and takes over changed settings. */
export class DubSession {
  /** True while captions may still arrive, so the listening model is not needed yet. */
  captionsPending = false;
  /** False on pages that never deliver captions. */
  private captionsPossible = false;
  private sourceToken = 0;

  constructor(private readonly engine: Engine) {}

  async startCapture(
    streamId: string,
    tabId: number,
    settings: AvaDubSettings,
    captionsPossible: boolean,
    memory: DeviceMemory | null
  ): Promise<void> {
    // The dub goes first: a running Auto test or model comparison ends here
    this.engine.loader.cancelCount += 1;
    const sessionToken = await this.endSession();
    // Another start or a stop came while the last sound was closing
    if (sessionToken !== this.engine.activeSessionToken) return;

    this.engine.modelMemory.memory = memory;
    this.useSettings(this.engine.modelMemory.limitToMemory(settings));
    this.engine.activeTabId = tabId;
    this.engine.isRunning = true;
    this.captionsPossible = captionsPossible;
    this.engine.report.lastError = null;
    // The background worker sends captions and the video position only while it knows this tab
    this.engine.report.emitState({ isRunning: true, activeTabId: tabId, lastError: null });
    this.engine.liveDub.recentSpoken = [];
    this.engine.report.updateTelemetry({
      heardText: '',
      translatedText: '',
      lastAsrMs: 0,
      lastMtMs: 0,
      lastTtsMs: 0,
    });
    this.engine.preparer.scheduler.clear();
    this.engine.video.currentVideoTimeMs = 0;
    this.engine.video.currentPlaybackRate = 1.0;
    this.engine.video.videoPausedByUser = false;
    this.engine.preparer.waitingForInitialBuffer = false;
    this.engine.player.noHoldBeforeMs = 0;
    this.engine.voices.director.reset();
    this.engine.voices.updateDirector();
    this.engine.report.setStatus('starting', 'Connecting tab audio...');
    this.engine.report.log('info', 'session', 'Starting tab capture', {
      tabId,
      mode: settings.outputMode,
      autoPause: settings.autoPauseVideo,
      smartSync: settings.smartSyncPause,
    });
    this.engine.logs.beginSessionRecord();

    if (settings.autoPauseVideo) {
      this.engine.video.controlVideo('pause');
    }

    this.engine.tabSound.configureChunker();
    this.engine.tabSound.pcmScratchLen = 0;
    this.engine.tabSound.vadFrameQueue = [];

    // Warm up lightweight 639 KB Silero neural VAD in background (energy RMS runs seamlessly until ready)
    void this.engine.tabSound.sileroVad
      .init(chrome.runtime.getURL('wasm/'))
      .then((ok) => {
        if (ok && sessionToken === this.engine.activeSessionToken) {
          this.engine.tabSound.sileroVad.resetState();
          this.engine.tabSound.vadMode = 'silero-v5';
          this.engine.report.log(
            'info',
            'vad',
            'Silero neural VAD v5 active (filters music & noise)'
          );
        }
      })
      .catch(() => {
        if (sessionToken === this.engine.activeSessionToken)
          this.engine.tabSound.vadMode = 'energy-rms';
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
      if (sessionToken !== this.engine.activeSessionToken) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.engine.tabSound.mediaStream = stream;

      this.engine.tabSound.captureCtx = new AudioContext();
      if (this.engine.tabSound.captureCtx.state === 'suspended') {
        await this.engine.tabSound.captureCtx.resume();
        if (sessionToken !== this.engine.activeSessionToken) return;
      }
      this.engine.speech.playbackQueue.attachAudioContext(this.engine.tabSound.captureCtx);

      const source = this.engine.tabSound.captureCtx.createMediaStreamSource(
        this.engine.tabSound.mediaStream
      );
      this.engine.tabSound.passThroughGain = this.engine.tabSound.captureCtx.createGain();
      this.engine.tabSound.passThroughGain.gain.value = 1.0;
      this.engine.tabSound.lastPassThroughGain = 1;
      source.connect(this.engine.tabSound.passThroughGain);
      this.engine.tabSound.passThroughGain.connect(this.engine.tabSound.captureCtx.destination);

      const processorUrl = chrome.runtime.getURL('audio-processor.js');
      await this.engine.tabSound.captureCtx.audioWorklet.addModule(processorUrl);
      if (sessionToken !== this.engine.activeSessionToken) return;
      this.engine.tabSound.workletNode = new AudioWorkletNode(
        this.engine.tabSound.captureCtx,
        'avadub-audio-processor'
      );

      const inputSampleRate = this.engine.tabSound.captureCtx.sampleRate;
      this.engine.tabSound.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (!this.engine.isRunning || sessionToken !== this.engine.activeSessionToken) return;
        const pcm16k = downsampleTo16k(event.data, inputSampleRate);
        this.engine.tabSound.handleIncomingPcm16k(pcm16k, sessionToken);
      };

      source.connect(this.engine.tabSound.workletNode);
    } catch (err) {
      if (sessionToken !== this.engine.activeSessionToken) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.engine.report.lastError = msg;
      this.engine.report.log('error', 'capture', msg);
      this.engine.report.setStatus('error', msg);
      const stopped = await this.stopCapture();
      if (stopped !== this.engine.activeSessionToken) return;
      throw err;
    }

    this.captionsPending = captionsPossible && settings.translationSourceMode !== 'live-audio';
    void this.prepareSource(sessionToken).catch(async (err) => {
      if (sessionToken === this.engine.activeSessionToken) {
        const msg = err instanceof Error ? err.message : String(err);
        this.engine.report.lastError = msg;
        const stopped = await this.stopCapture();
        if (stopped !== this.engine.activeSessionToken) return;
        this.engine.report.setStatus('error', msg);
        this.engine.report.emitState({ lastError: msg, isRunning: false });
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
      this.engine.isRunning &&
      sessionToken === this.engine.activeSessionToken &&
      sourceToken === this.sourceToken;
    const captionDeadline = Date.now() + CAPTION_WAIT_MS;

    if (!modelsLoaded) {
      await this.engine.loader.preloadModels(this.engine.settings);
      if (!isCurrent()) return;
      if (!this.engine.loader.modelsReadyForRun) {
        // The download was cancelled, so there is nothing to run
        await this.stopCapture();
        return;
      }
    }
    this.engine.tabSound.chunker.reset();
    this.engine.tabSound.applyDuckingVolume();

    if (this.captionsPending && !this.engine.preparer.scheduler.isActive) {
      this.engine.report.setStatus('processing', STATUS_DETAIL.checkingCaptions);
      while (
        !this.engine.preparer.scheduler.isActive &&
        isCurrent() &&
        Date.now() < captionDeadline
      ) {
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!isCurrent()) return;
    }

    if (this.captionsPending && !this.engine.preparer.scheduler.isActive) {
      this.captionsPending = false;
      this.engine.report.log(
        'info',
        'session',
        'No captions on this video, listening to the audio instead'
      );
      this.engine.report.setStatus('processing', STATUS_DETAIL.noCaptions);
      await this.engine.loader.preloadModels(this.engine.settings);
      if (!isCurrent()) return;
    }
    this.captionsPending = false;

    // Captions can still arrive while the listening model loads
    if (this.engine.preparer.scheduler.isActive) {
      this.engine.preparer.startLookAhead();
      return;
    }

    this.engine.logs.recorder?.setSource('live-audio');
    this.engine.report.log(
      'info',
      'session',
      'Live audio active (speech detection and recognition)'
    );
    this.engine.report.setStatus('listening', '');
    if (this.engine.settings.autoPauseVideo) {
      this.engine.video.controlVideo('play');
    }
  }

  /** Chooses captions or live audio again during a session, e.g. for the next video. */
  prepareSourceInBackground(modelsLoaded = false): void {
    void this.prepareSource(this.engine.activeSessionToken, modelsLoaded).catch(() => {
      // preloadModels already reported the error
    });
  }

  /** Returns the number of the ended session. Another number means that a new one has begun. */
  async stopCapture(): Promise<number> {
    const sessionToken = await this.endSession();
    if (sessionToken !== this.engine.activeSessionToken) return sessionToken;
    if (!this.engine.loader.isDownloading) {
      this.engine.report.setStatus('idle', '');
      this.engine.report.updateTelemetry({ step: 'idle' });
    }
    this.engine.report.emitState({ isRunning: false, activeTabId: null, audioLevel: 0 });
    this.engine.modelMemory.scheduleRelease();
    return sessionToken;
  }

  /** Ends a dub without a message, because the next one may start right after it. */
  private async endSession(): Promise<number> {
    // Counts before the first wait, because another start or stop can come during it
    const sessionToken = ++this.engine.activeSessionToken;
    this.sourceToken++;
    this.captionsPending = false;
    if (this.engine.video.pausedVideoForSync) {
      this.engine.video.controlVideo('resume');
    }
    this.engine.logs.finishSessionRecord();
    this.engine.logs.finishTranslationLog();

    this.engine.isRunning = false;
    this.engine.loader.asrWorker.finishLineFirst();
    this.engine.liveDub.isAsrBusy = false;
    this.engine.liveDub.isMtBusy = false;
    this.engine.liveDub.pendingAudioSegments = [];
    this.engine.liveDub.pendingTranslations = [];
    this.engine.preparer.dropCaptions();
    this.engine.player.dropWaitingLines();
    this.engine.preparer.waitingForInitialBuffer = false;
    this.engine.video.videoPausedByUser = false;
    this.engine.voices.director.reset();
    this.engine.voices.unloadSpeakerModel();
    this.engine.tabSound.pcmScratchLen = 0;
    this.engine.tabSound.vadFrameQueue = [];
    this.engine.tabSound.sileroVad.resetState();
    this.engine.tabSound.chunker.reset();
    this.engine.speech.playbackQueue.clear();
    if (typeof speechSynthesis !== 'undefined') {
      speechSynthesis.cancel();
    }

    if (this.engine.tabSound.workletNode) {
      this.engine.tabSound.workletNode.port.onmessage = null;
      this.engine.tabSound.workletNode.disconnect();
      this.engine.tabSound.workletNode = null;
    }

    if (this.engine.tabSound.passThroughGain) {
      this.engine.tabSound.passThroughGain.disconnect();
      this.engine.tabSound.passThroughGain = null;
    }

    if (this.engine.tabSound.mediaStream) {
      for (const track of this.engine.tabSound.mediaStream.getTracks()) {
        track.stop();
      }
      this.engine.tabSound.mediaStream = null;
    }

    const ctx = this.engine.tabSound.captureCtx;
    this.engine.tabSound.captureCtx = null;
    this.engine.activeTabId = null;
    this.engine.speech.isSpeakingDub = false;
    this.engine.report.audioLevel = 0;

    try {
      await ctx?.close();
    } catch {
      // Ignore close errors
    }
    return sessionToken;
  }

  updateSettings(chosen: AvaDubSettings): void {
    const previous = this.engine.settings;
    const settings = this.engine.modelMemory.limitToMemory(chosen);
    const isChanged = (names: Array<keyof AvaDubSettings>) => hasChanged(previous, settings, names);
    const wasDubbing = this.engine.shouldDub();

    this.useSettings(settings);
    this.engine.tabSound.configureChunker();
    this.engine.speech.playbackQueue.setVolume(settings.dubVolume);
    if (wasDubbing && !this.engine.shouldDub()) this.engine.player.silence();
    this.engine.voices.updateDirector();
    this.engine.tabSound.applyDuckingVolume();
    if (!this.engine.isRunning) return;

    if (isChanged(TRANSLATION_SETTINGS)) {
      this.engine.preparer.preparedVersion += 1;
      this.engine.preparer.batchTranslations.clear();
      this.engine.translator.glossaryWords.clear();
      // Lines in the wrong language are useless, all others are better than silence
      if (isChanged(['targetLang'])) this.engine.preparer.scheduler.clearRendered();
      else this.engine.preparer.scheduler.markOutdated();
    }

    if (
      isChanged(['translationSourceMode']) ||
      (isChanged(['sourceLang']) && this.needsOtherCaptions())
    ) {
      this.restartSource(isChanged(MODEL_SETTINGS));
    } else if (isChanged(MODEL_SETTINGS)) {
      void this.engine.loader.reloadModels();
    } else {
      // Prepares the next lines again with the new voices and speed
      void this.engine.preparer.lookAheadLoop(this.engine.activeSessionToken);
    }
  }

  /** Takes over the settings. A new key or model starts without the limits of the old one. */
  useSettings(settings: AvaDubSettings): void {
    const isChanged = hasChanged(this.engine.settings, settings, GEMINI_SETTINGS);
    this.engine.settings = settings;
    if (!isChanged) return;
    this.engine.limits.geminiTextCooldownUntil = 0;
    this.engine.limits.geminiTtsDailyBlocked = false;
    this.engine.limits.apiUsage = {
      ...this.engine.limits.apiUsage,
      dailyLimitHit: false,
      cooldownUntilMs: 0,
      rateLimitMessage: '',
      autoFallbackActive: false,
    };
    this.engine.report.emitState({ apiUsage: { ...this.engine.limits.apiUsage } });
  }

  /** The captions in use are not in the language that the person chose for the video. */
  private needsOtherCaptions(): boolean {
    const { sourceLang, translationSourceMode } = this.engine.settings;
    if (translationSourceMode === 'live-audio') return false;
    const pack = this.engine.preparer.scheduler.getPack();
    return !pack || (sourceLang !== 'auto' && resolveCaptionLang(pack.lang) !== sourceLang);
  }

  /** Changes between captions and listening, or to captions in another language. */
  private restartSource(modelsChanged: boolean): void {
    this.engine.player.silence();
    this.engine.preparer.dropCaptions();
    this.engine.preparer.waitingForInitialBuffer = false;
    this.engine.liveDub.pendingAudioSegments = [];
    this.engine.liveDub.pendingTranslations = [];
    if (!this.engine.settings.autoPauseVideo) this.engine.video.controlVideo('play');
    this.captionsPending =
      this.captionsPossible && this.engine.settings.translationSourceMode !== 'live-audio';
    if (modelsChanged || !this.captionsPending) this.engine.loader.modelsReadyForRun = false;
    this.prepareSourceInBackground();
  }
}
