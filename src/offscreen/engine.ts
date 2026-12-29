import { SILERO_FRAME_SAMPLES, SileroVadEngine } from '../audio/silero-vad';
import { computeRms, downsampleTo16k, VadSpeechChunker } from '../audio/vad-chunker';
import { openaiTranscribeAudio } from '../engines/cloud-providers';
import { geminiTranscribeAudio, geminiTranslateBatch } from '../engines/gemini-engine';
import { mergeGlossaryTerms } from '../shared/glossary';
import { preparePersianForTts } from '../shared/persian';
import { stripPersianDiacritics } from '../shared/persian-g2p';
import { getVoicePool, pickSubstitute } from '../shared/speaker-voices';
import { STATUS_DETAIL } from '../shared/status-text';
import { setCustomModels } from '../shared/tiers';
import type { TimedSentenceCue, VideoContextPack } from '../shared/transcript';
import type {
  AvaDubSettings,
  DeviceMemory,
  LanguageCode,
  RuntimeMessage,
  SubtitlePayload,
  VideoControlAction,
  VideoSyncPayload,
} from '../shared/types';
import { DEFAULT_SETTINGS, isPersianLanguage } from '../shared/types';
import { Speech } from './dub/speak';
import { Translator } from './dub/translate';
import { DubLogs } from './logs';
import { type DubClip, LookAheadScheduler, type RenderedLookAheadCue } from './lookahead-scheduler';
import { ModelLoader } from './models/load-models';
import { isWasmCrash, ModelMemory } from './models/model-memory';
import { OnlineLimits } from './models/online-limits';
import { WorkerResetError } from './models/worker-channel';
import { Report } from './report';
import { AutoTest } from './tools/auto-test';
import { ModelComparison } from './tools/compare-models';
import { Samples } from './tools/samples';
import { VoiceChoice } from './voices/voice-choice';
import { DECIDE_MS, type HeardLine } from './voices/voice-director';

/** How long YouTube gets to deliver its captions before the listening model is loaded. */
const CAPTION_WAIT_MS = 6000;

function resolveCaptionLang(rawLang?: string): Exclude<LanguageCode, 'auto'> {
  const norm = (rawLang || '').toLowerCase();
  if (norm === 'fa-af' || norm.startsWith('prs')) return 'prs';
  if (norm.startsWith('fa')) return 'fa';
  const prefix = norm.split('-')[0];
  const supported: Array<Exclude<LanguageCode, 'auto'>> = [
    'en',
    'de',
    'fr',
    'es',
    'ar',
    'tr',
    'ru',
    'zh',
    'ja',
    'ko',
    'it',
    'pt',
    'hi',
    'fa',
    'prs',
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
/** Extra clips and clips at a new speed are made for lines that start this soon. */
const CLIP_WINDOW_MS = 20000;
/** Untranslated lines that start sooner than this go before extra clips. */
const SAFE_BUFFER_MS = 12000;
/** How far the dub may run into the next line before the video waits for it. */
const MAX_OVERLAP_MS = 1200;
/** After the person starts a waiting video again, it does not wait for this long. */
const NO_HOLD_MS = 15000;
/** The original sound stays low between lines that follow each other this closely. */
const DUCK_GAP_MS = 4000;
/** An online voice may take this long before another prepared voice speaks the line. */
const ONLINE_CLIP_WAIT_MS = 2500;
/** A waiting video starts when the lines of its next seconds have all likely voices. */
const FIRST_CLIPS_MS = 6000;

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
  private vadMode: 'silero-v5' | 'energy-rms' = 'energy-rms';
  scheduler = new LookAheadScheduler({ lookAheadMs: 45000, maxCachedClips: 60 });
  private currentVideoTimeMs = 0;
  /** Clock time at which the video was at `currentVideoTimeMs`. */
  private videoTimeSeenAt = 0;
  currentPlaybackRate = 1.0;
  private videoPausedByUser = false;
  private isLookAheadBusy = false;
  /** The video waits until the next lines are ready. */
  private waitingForInitialBuffer = false;
  private linesToWaitFor = 3;
  /** The video waits until the dub has finished the last line. */
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private noHoldBeforeMs = 0;
  /** True while captions may still arrive, so the listening model is not needed yet. */
  captionsPending = false;
  /** False on pages that never deliver captions. */
  private captionsPossible = false;
  private sourceToken = 0;
  private batchShareMs = 0;

  private currentSettings: AvaDubSettings = { ...DEFAULT_SETTINGS };
  isRunning = false;
  activeTabId: number | null = null;

  private mediaStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private passThroughGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private pausedVideoForSync = false;

  private pendingAudioSegments: Array<{
    pcm16k: Float32Array;
    durationMs: number;
    voice?: Promise<string | null>;
  }> = [];
  pendingTranslations: Array<{
    text: string;
    sourceDurationMs: number;
    startedAt: number;
    asrMs: number;
    voice?: Promise<string | null>;
  }> = [];
  private isAsrBusy = false;
  isMtBusy = false;
  private lastYtCaptionAt = 0;
  activeSessionToken = 0;
  private recentSpoken: Array<{ text: string; ts: number }> = [];
  private batchTranslations = new Map<number, string>();
  /** Increases when lines that are being prepared no longer fit the settings. */
  preparedVersion = 0;
  /** Lines wait for each other here while the app listens who speaks. */
  private lineTurn: Promise<void> = Promise.resolve();
  /** Increases when the lines that still wait must not be spoken any more. */
  private lineToken = 0;
  private waitingCues = new Set<number>();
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

  controlVideo(action: VideoControlAction): void {
    if (this.activeTabId === null) return;
    if (action === 'pause' && this.pausedVideoForSync) return;
    if (action !== 'pause' && !this.pausedVideoForSync) return;
    this.pausedVideoForSync = action === 'pause';
    this.report.log('info', 'video', `Video auto-${action}`);
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_VIDEO_CONTROL',
      tabId: this.activeTabId,
      action,
    } satisfies RuntimeMessage);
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
    this.recentSpoken = [];
    this.report.updateTelemetry({
      heardText: '',
      translatedText: '',
      lastAsrMs: 0,
      lastMtMs: 0,
      lastTtsMs: 0,
    });
    this.scheduler.clear();
    this.currentVideoTimeMs = 0;
    this.currentPlaybackRate = 1.0;
    this.videoPausedByUser = false;
    this.waitingForInitialBuffer = false;
    this.noHoldBeforeMs = 0;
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
      this.controlVideo('pause');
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

    if (this.captionsPending && !this.scheduler.isActive) {
      this.report.setStatus('processing', STATUS_DETAIL.checkingCaptions);
      while (!this.scheduler.isActive && isCurrent() && Date.now() < captionDeadline) {
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!isCurrent()) return;
    }

    if (this.captionsPending && !this.scheduler.isActive) {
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
    if (this.scheduler.isActive) {
      this.startLookAhead();
      return;
    }

    this.logs.recorder?.setSource('live-audio');
    this.report.log('info', 'session', 'Live audio active (speech detection and recognition)');
    this.report.setStatus('listening', '');
    if (this.settings.autoPauseVideo) {
      this.controlVideo('play');
    }
  }

  /** Renders the next captions, and holds the video until the first lines are ready. */
  private startLookAhead(): void {
    this.logs.recorder?.setSource('captions');
    if (this.settings.autoPauseVideo) this.waitForLines(3);
    void this.lookAheadLoop(this.activeSessionToken);
  }

  /** Holds the video until the next lines are ready. */
  private waitForLines(count: number): void {
    if (this.currentVideoTimeMs < this.noHoldBeforeMs) return;
    if (this.scheduler.hasInitialBufferReady(this.currentVideoTimeMs, count)) return;
    this.waitingForInitialBuffer = true;
    this.linesToWaitFor = count;
    this.controlVideo('pause');
    this.report.setStatus('processing', STATUS_DETAIL.preparing);
    void this.lookAheadLoop(this.activeSessionToken);
  }

  /** Chooses captions or live audio again during a session, e.g. for the next video. */
  private prepareSourceInBackground(modelsLoaded = false): void {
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
    if (wasDubbing && !this.shouldDub()) this.silence();
    this.voices.updateDirector();
    this.applyDuckingVolume();
    if (!this.isRunning) return;

    if (isChanged(TRANSLATION_SETTINGS)) {
      this.preparedVersion += 1;
      this.batchTranslations.clear();
      this.translator.glossaryWords.clear();
      // Lines in the wrong language are useless, all others are better than silence
      if (isChanged(['targetLang'])) this.scheduler.clearRendered();
      else this.scheduler.markOutdated();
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
      void this.lookAheadLoop(this.activeSessionToken);
    }
  }

  /** The captions in use are not in the language that the person chose for the video. */
  private needsOtherCaptions(): boolean {
    const { sourceLang, translationSourceMode } = this.settings;
    if (translationSourceMode === 'live-audio') return false;
    const pack = this.scheduler.getPack();
    return !pack || (sourceLang !== 'auto' && resolveCaptionLang(pack.lang) !== sourceLang);
  }

  /** Changes between captions and listening, or to captions in another language. */
  private restartSource(modelsChanged: boolean): void {
    this.silence();
    this.dropCaptions();
    this.waitingForInitialBuffer = false;
    this.pendingAudioSegments = [];
    this.pendingTranslations = [];
    if (!this.settings.autoPauseVideo) this.controlVideo('play');
    this.captionsPending =
      this.captionsPossible && this.settings.translationSourceMode !== 'live-audio';
    if (modelsChanged || !this.captionsPending) this.loader.modelsReadyForRun = false;
    this.prepareSourceInBackground();
  }

  /** Stops the voice at once. A video that waited for its end goes on. */
  private silence(): void {
    const wasHeld = this.holdTimer !== null;
    this.dropWaitingLines();
    this.speech.playbackQueue.clear();
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    if (wasHeld) this.controlVideo('play');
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
    if (this.pausedVideoForSync) {
      this.controlVideo('resume');
    }
    this.logs.finishSessionRecord();
    this.logs.finishTranslationLog();

    this.isRunning = false;
    this.loader.asrWorker.finishLineFirst();
    this.isAsrBusy = false;
    this.isMtBusy = false;
    this.pendingAudioSegments = [];
    this.pendingTranslations = [];
    this.dropCaptions();
    this.dropWaitingLines();
    this.waitingForInitialBuffer = false;
    this.videoPausedByUser = false;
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

  /** Forgets the captions, also the line of them that is being prepared. */
  private dropCaptions(): void {
    this.scheduler.clear();
    this.dropLinesInWork();
  }

  private dropLinesInWork(): void {
    this.batchTranslations.clear();
    this.isLookAheadBusy = false;
    this.loader.mtWorker.finishLineFirst();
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
      this.waitingCues.size > 0 ||
      this.scheduler.hasLineWithin(
        this.currentVideoTimeMs,
        DUCK_GAP_MS,
        !this.loader.modelsReadyForRun
      );
    if (isTalking) return this.settings.originalVolume;
    if (this.scheduler.isActive || !this.loader.modelsReadyForRun) return 1;
    return Math.max(this.settings.originalVolume, 0.55);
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
    // Captions already tell when somebody speaks, so skip neural VAD & chunking (>90% less CPU!)
    if (this.scheduler.isActive) {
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
        this.maybeEnqueueSegment(segment);
      }
    } finally {
      this.isRunningVad = false;
      if (this.isRunning && this.vadFrameQueue.length) {
        void this.drainVadQueue(this.activeSessionToken);
      }
    }
  }

  private maybeEnqueueSegment(segment: Float32Array | null): void {
    if (!segment || !this.loader.modelsReadyForRun || this.captionsPending) return;
    // When Hybrid YouTube Look-Ahead is active, pre-rendered full sentences handle dubbing with 0s lag
    if (this.scheduler.isActive) return;
    // Tab capture never hears our offscreen dub playback; only gate mic mode to prevent echo
    if (this.settings.audioSource === 'mic' && this.speech.isSpeakingDub) return;
    const ytActive = this.settings.useYoutubeCaptions && Date.now() - this.lastYtCaptionAt < 6500;
    const canListen =
      this.settings.asrProvider !== 'local' ||
      this.loader.lastLoadedAsrId === this.settings.asrModelId;
    if (!ytActive && canListen) {
      this.enqueueSegment(segment);
    }
  }

  handleVideoTranscript(pack: VideoContextPack): void {
    if (!this.isRunning) return;
    // Respect explicit user choice: if user selected Live Audio mode, ignore SRT transcript!
    if (this.settings.translationSourceMode === 'live-audio') return;
    const prev = this.scheduler.getPack();
    if (
      prev &&
      prev.videoId === pack.videoId &&
      prev.lang === pack.lang &&
      prev.cues.length === pack.cues.length
    ) {
      return;
    }

    this.logs.recorder?.addLate(this.scheduler.takeMissedCount());
    this.logs.beginTranslationLog(pack);
    this.scheduler.setPack(pack);
    this.dropLinesInWork();
    this.scheduler.handleSeek(this.currentVideoTimeMs);
    this.pendingAudioSegments = [];
    this.pendingTranslations = [];
    this.report.log('info', 'lookahead', 'YouTube full-sentence transcript loaded', {
      cues: pack.cues.length,
      glossary: pack.glossary.slice(0, 5).join(', '),
    });
    this.applyDuckingVolume();

    if (this.loader.modelsReadyForRun) {
      this.startLookAhead();
    }
  }

  handleVideoSync(sync: VideoSyncPayload, memory: DeviceMemory | null = null): void {
    if (!this.isRunning) return;
    const prevTime = this.currentVideoTimeMs;
    this.currentVideoTimeMs = sync.currentTimeMs;
    this.videoTimeSeenAt = performance.now();
    this.currentPlaybackRate = Math.max(0.5, Math.min(2.5, sync.playbackRate || 1.0));
    this.videoPausedByUser = sync.paused;
    this.applyDuckingVolume();

    if (sync.event === 'navigate') {
      this.dropWaitingLines();
      this.speech.playbackQueue.clear();
      this.dropCaptions();
      this.voices.director.reset();
      this.voices.emitSpeakers();
      this.waitingForInitialBuffer = false;
      this.pausedVideoForSync = false;
      this.noHoldBeforeMs = 0;
      this.report.log('info', 'video', 'Detected next video navigation — reset buffer');
      this.modelMemory.memory = memory;
      const limited = this.modelMemory.limitToMemory(this.settings);
      if (limited !== this.settings) {
        this.settings = limited;
        this.loader.modelsReadyForRun = false;
      }
      if (this.settings.translationSourceMode !== 'live-audio') {
        this.captionsPending = true;
        this.prepareSourceInBackground(this.loader.modelsReadyForRun);
      }
      return;
    }

    if (sync.event === 'pause') {
      this.dropWaitingLines();
      this.speech.playbackQueue.clear();
      this.voices.director.forgetSound();
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
      this.report.setStatus('listening', STATUS_DETAIL.paused);
      return;
    }

    if (sync.event === 'play' && this.pausedVideoForSync) {
      // The person started the video while it waited for the dub
      this.pausedVideoForSync = false;
      this.waitingForInitialBuffer = false;
      this.stopHold();
      this.noHoldBeforeMs = sync.currentTimeMs + NO_HOLD_MS;
    }

    if (sync.event === 'seeked' || Math.abs(sync.currentTimeMs - prevTime) > 2500) {
      this.silence();
      this.voices.director.forgetSound();
      this.scheduler.handleSeek(sync.currentTimeMs);
      this.noHoldBeforeMs = 0;
    }

    if (!sync.paused && this.scheduler.isActive) {
      this.playDueCue();
      void this.lookAheadLoop(this.activeSessionToken);
    }
  }

  /** Speaks the line that starts now, or lets the video wait when the dub is behind. */
  private playDueCue(): void {
    if (this.videoPausedByUser || this.waitingForInitialBuffer || this.holdTimer !== null) return;
    const cue = this.scheduler.findDueCue(this.currentVideoTimeMs);
    // The video does not wait for a model that still loads, but prepared lines are spoken
    if (!cue || (!this.loader.modelsReadyForRun && !this.scheduler.isReady(cue))) return;
    if (this.holdVideoFor(cue)) return;
    const due = this.scheduler.popDueCue(this.currentVideoTimeMs);
    if (due) this.playRenderedLookAheadCue(due);
  }

  private holdVideoFor(cue: TimedSentenceCue): boolean {
    if (
      !this.settings.smartSyncPause ||
      !this.shouldDub() ||
      this.currentVideoTimeMs < this.noHoldBeforeMs ||
      Date.now() < this.limits.geminiTextCooldownUntil
    ) {
      return false;
    }
    if (!this.scheduler.isReady(cue)) {
      this.waitForLines(2);
      return this.waitingForInitialBuffer;
    }
    // While the app listens who speaks, the last line may finish
    const freeMs =
      this.voices.matchesSpeakers && this.voices.director.mustListenFirst(this.toHeardLine(cue))
        ? DECIDE_MS
        : 0;
    const behindMs = this.speech.playbackQueue.remainingMs - freeMs;
    if (behindMs <= MAX_OVERLAP_MS) return false;
    this.controlVideo('pause');
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      this.videoTimeSeenAt = performance.now();
      this.controlVideo('play');
      this.playDueCue();
    }, behindMs);
    return true;
  }

  private stopHold(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
  }

  /** Lines that wait for their voice are not spoken after a jump, a pause or a stop. */
  private dropWaitingLines(): void {
    this.lineToken += 1;
    this.waitingCues.clear();
    this.lineTurn = Promise.resolve();
    this.stopHold();
  }

  /** When the line starts and ends, on the clock of the captured sound. */
  private toHeardLine({ startMs, endMs, newSpeaker }: TimedSentenceCue): HeardLine {
    const toClock = (videoMs: number) =>
      this.videoTimeSeenAt + (videoMs - this.currentVideoTimeMs) / this.currentPlaybackRate;
    return { startMs: toClock(startMs), endMs: toClock(endMs), newSpeaker };
  }

  /** The next thing to prepare: a new line, or another clip of a line that starts soon. */
  private pickRenderJob():
    { cue: TimedSentenceCue } | { item: RenderedLookAheadCue; voiceId: string } | null {
    const now = this.currentVideoTimeMs;
    const cue = this.scheduler.pickNextCueToRender(now);
    const isUrgent =
      cue &&
      (this.waitingForInitialBuffer
        ? !this.scheduler.hasInitialBufferReady(now, this.linesToWaitFor)
        : cue.startMs < now + SAFE_BUFFER_MS);
    const clip =
      isUrgent || this.voices.voiceProvider !== 'local'
        ? null
        : this.scheduler.pickNextClip(
            now,
            CLIP_WINDOW_MS,
            this.voices.getWantedVoices(),
            this.voices.getClipRate()
          );
    return clip ?? (cue ? { cue } : null);
  }

  private async makeClip(
    { spokenText, cue }: Pick<RenderedLookAheadCue, 'spokenText' | 'cue'>,
    voiceId: string
  ): Promise<DubClip> {
    const baseRate = this.voices.getClipRate();
    // With smart pause the video waits, so long lines don't have to be spoken so fast
    const maxRate = this.settings.smartSyncPause ? baseRate * 1.35 : 1.4;
    const { wavBuffer, effectiveRate } = await this.speech.runSynthesizeWav(
      spokenText,
      this.settings.targetLang,
      voiceId,
      baseRate,
      Math.round((cue.endMs - cue.startMs) / this.currentPlaybackRate),
      0,
      maxRate
    );
    return { wavBuffer, effectiveRate, baseRate };
  }

  /** Adds a clip to a prepared line. A voice that fails leaves the line as it is. */
  private async addClip(item: RenderedLookAheadCue, voiceId: string): Promise<void> {
    const baseRate = this.voices.getClipRate();
    const previous = item.clips.get(voiceId);
    try {
      item.clips.set(voiceId, await this.makeClip(item, voiceId));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (isWasmCrash(reason)) throw err;
      item.clips.set(voiceId, { wavBuffer: null, effectiveRate: 1, ...previous, baseRate });
      this.report.log(
        'warn',
        'voice',
        `Line #${item.cue.index} has no clip in ${voiceId}: ${reason}`
      );
    }
  }

  /** Starts a waiting video once the next lines and their voices are ready. */
  private finishInitialBuffer(bufferedSec: number): void {
    const now = this.currentVideoTimeMs;
    const isReady =
      this.scheduler.hasInitialBufferReady(now, this.linesToWaitFor) &&
      (this.voices.voiceProvider !== 'local' ||
        !this.scheduler.pickNextClip(
          now,
          FIRST_CLIPS_MS,
          this.voices.getWantedVoices(),
          this.voices.getClipRate()
        ));
    if (!isReady) {
      this.report.setStatus('processing', `Preparing Persian dub (+${bufferedSec}s)...`);
      return;
    }
    this.waitingForInitialBuffer = false;
    this.report.setStatus('listening', `Buffered +${bufferedSec}s ahead`);
    this.report.log('info', 'lookahead', 'Dub buffer ready — resuming video', { bufferedSec });
    this.videoTimeSeenAt = performance.now();
    this.controlVideo('play');
    this.playDueCue();
  }

  async lookAheadLoop(sessionToken: number): Promise<void> {
    const activePack = this.scheduler.getPack();
    const isCurrent = () =>
      sessionToken === this.activeSessionToken && activePack === this.scheduler.getPack();
    if (!activePack || !isCurrent() || this.isLookAheadBusy) return;
    this.isLookAheadBusy = true;

    try {
      while (
        this.isRunning &&
        isCurrent() &&
        this.loader.modelsReadyForRun &&
        this.scheduler.isActive
      ) {
        const job = this.pickRenderJob();
        if (!job) break;
        if ('item' in job) {
          try {
            await this.addClip(job.item, job.voiceId);
            if (!isCurrent()) return;
          } catch (err) {
            if (!isCurrent()) return;
            this.modelMemory.handleWasmCrash(err instanceof Error ? err.message : String(err));
            break;
          }
          if (this.waitingForInitialBuffer) this.finishInitialBuffer(this.getBufferedSec());
          continue;
        }
        const nextCue = job.cue;
        const version = this.preparedVersion;

        // If Gemini is on 429 cooldown, sleep quietly instead of spamming errors
        if (
          this.settings.mtProvider === 'gemini' &&
          Date.now() < this.limits.geminiTextCooldownUntil
        ) {
          const waitMs = Math.min(3000, this.limits.geminiTextCooldownUntil - Date.now());
          await new Promise((r) => setTimeout(r, Math.max(400, waitMs)));
          continue;
        }

        // Batch-translate up to 5 upcoming cues in 1 single Gemini call (5x less API usage!)
        if (this.settings.mtProvider === 'gemini' && !this.batchTranslations.has(nextCue.index)) {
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
                this.limits.recordApiCall(
                  'gemini',
                  this.settings.geminiModelId || 'gemini-2.5-flash-lite'
                );
                const batchStart = performance.now();
                const translatedLines = await geminiTranslateBatch(
                  this.settings.geminiApiKey,
                  batchCues.map((c) => c.text),
                  effSrc,
                  this.settings.targetLang,
                  {
                    title: pack.title,
                    glossary: mergeGlossaryTerms(this.settings.customGlossaryText, pack.glossary),
                  },
                  this.settings.geminiModelId
                );
                if (!isCurrent()) return;
                if (version !== this.preparedVersion) continue;
                this.batchShareMs = (performance.now() - batchStart) / batchCues.length;
                batchCues.forEach((c, idx) => {
                  if (translatedLines[idx]) {
                    this.batchTranslations.set(c.index, translatedLines[idx]);
                  }
                });
              } catch (batchErr) {
                if (!isCurrent()) return;
                const bMsg = batchErr instanceof Error ? batchErr.message : String(batchErr);
                if (this.limits.handleGeminiFailure('mt', bMsg)) {
                  continue;
                }
                // Non-rate-limit format mismatch: fall back gracefully to single-line translate
              }
            }
          }
        }

        this.scheduler.markInFlight(nextCue.index);

        try {
          const rendered = await this.renderLookAheadCue(nextCue, sessionToken);
          // Another dub or video started meanwhile: this line belongs to the old one
          if (!isCurrent()) return;
          if (version !== this.preparedVersion) {
            this.scheduler.unmarkInFlight(nextCue.index);
            continue;
          }
          if (rendered) {
            this.scheduler.storeRendered(rendered);
            const bufSec = this.getBufferedSec();
            this.logs.recorder?.addBufferSample(bufSec);
            if (this.waitingForInitialBuffer) {
              this.finishInitialBuffer(bufSec);
            } else if (!this.videoPausedByUser) {
              this.playDueCue();
              if (!this.speech.isSpeakingDub && !this.waitingForInitialBuffer) {
                this.report.setStatus('listening', bufSec > 0 ? `Buffered +${bufSec}s` : '');
              }
            }
          } else if (Date.now() < this.limits.geminiTextCooldownUntil) {
            // Waiting for a rate limit: this line is not at fault
            this.scheduler.unmarkInFlight(nextCue.index);
          } else {
            this.noteFailedCue(nextCue.index, 'empty translation');
          }
        } catch (err) {
          if (!isCurrent()) return;
          if (version !== this.preparedVersion || err instanceof WorkerResetError) {
            this.scheduler.unmarkInFlight(nextCue.index);
            continue;
          }
          const msg = err instanceof Error ? err.message : String(err);
          if (isWasmCrash(msg)) {
            this.scheduler.unmarkInFlight(nextCue.index);
            this.modelMemory.handleWasmCrash(msg);
            break;
          }
          this.noteFailedCue(nextCue.index, msg);
          break;
        }
      }
    } finally {
      if (isCurrent()) {
        this.isLookAheadBusy = false;
        if (this.waitingForInitialBuffer) {
          this.waitingForInitialBuffer = false;
          this.controlVideo('play');
        }
      }
    }
  }

  private getBufferedSec(): number {
    return Math.round(this.scheduler.getBufferedAheadMs(this.currentVideoTimeMs) / 1000);
  }

  private noteFailedCue(index: number, reason: string): void {
    const skipped = this.scheduler.markFailed(index);
    if (skipped) this.logs.recorder?.addSkipped();
    this.report.log(
      'warn',
      'lookahead',
      `Line #${index} ${skipped ? 'skipped' : 'failed, trying once more'}: ${reason}`
    );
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
      translatedText = await this.translator.runTranslate(
        cue.text,
        effectiveSource,
        this.settings.targetLang,
        pack ? { title: pack.title, glossary: pack.glossary } : undefined
      );
    }
    const mtMs = Math.round(performance.now() - mtStart + batchShareMs);
    if (sessionToken !== this.activeSessionToken || pack !== this.scheduler.getPack()) return null;
    this.logs.logTranslation(cue.startMs, cue.text, translatedText, mtMs);
    if (!translatedText) return null;

    const clips: RenderedLookAheadCue['clips'] = new Map();
    let effectiveRate = this.settings.dubRate;
    let ttsMs = 0;

    const [voiceId] = this.voices.getWantedVoices();
    if (voiceId) {
      const ttsStart = performance.now();
      const clip = await this.makeClip({ spokenText: translatedText, cue }, voiceId);
      clips.set(voiceId, clip);
      effectiveRate = clip.effectiveRate;
      ttsMs = Math.round(performance.now() - ttsStart);
    }

    if (sessionToken !== this.activeSessionToken || pack !== this.scheduler.getPack()) return null;
    this.report.updateTelemetry({ lastMtMs: mtMs, lastTtsMs: ttsMs });
    this.logs.recorder?.addLine({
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
      spokenText: translatedText,
      translatedText: displayText,
      clips,
      latencyMs: Math.round(performance.now() - startedAt),
    };
  }

  private playRenderedLookAheadCue(item: RenderedLookAheadCue): void {
    this.logs.recorder?.addSpoken();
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

    this.report.updateTelemetry({
      heardText: item.cue.text,
      translatedText: item.translatedText,
      step: this.shouldDub() ? 'speaking' : 'hearing',
    });

    if (this.activeTabId !== null) {
      void chrome.runtime.sendMessage({
        type: 'OFFSCREEN_SUBTITLE_EVENT',
        tabId: this.activeTabId,
        subtitle,
      } satisfies RuntimeMessage);
    }

    if (this.shouldDub() && !this.videoPausedByUser) this.speakLine(item);
  }

  /** Listens who speaks if that is not clear yet, then plays the line in that voice. */
  private speakLine(item: RenderedLookAheadCue): void {
    const token = this.lineToken;
    const isDropped = () => token !== this.lineToken;
    const line = this.toHeardLine(item.cue);
    this.waitingCues.add(item.cue.index);
    this.applyDuckingVolume();
    this.lineTurn = this.lineTurn
      .then(async () => {
        if (isDropped()) return;
        let voiceId: string | null = null;
        if (this.voices.matchesSpeakers) {
          voiceId = this.voices.director.mustListenFirst(line)
            ? await this.voices.director.chooseVoice(line)
            : this.voices.director.currentVoiceId;
          if (isDropped()) return;
        }
        await this.playLine(item, voiceId ?? this.voices.getFixedVoice(), isDropped);
        if (isDropped()) return;
        this.waitingCues.delete(item.cue.index);
        if (this.voices.matchesSpeakers) {
          await this.voices.director.learn(line);
          if (!isDropped()) this.voices.emitSpeakers();
        }
      })
      .catch((err: unknown) => {
        if (!isDropped()) this.waitingCues.delete(item.cue.index);
        this.report.log('warn', 'voice', err instanceof Error ? err.message : String(err));
      });
  }

  private async playLine(
    item: RenderedLookAheadCue,
    voiceId: string,
    isDropped: () => boolean
  ): Promise<void> {
    if (this.voices.usesSystemVoice) {
      this.speech.speakWithSystemVoice(item.translatedText);
      return;
    }
    const isSpoken = (id: string) => (item.clips.get(id)?.wavBuffer?.byteLength ?? 0) > 44;
    if (!isSpoken(voiceId) && this.voices.voiceProvider !== 'local') {
      await Promise.race([
        this.addClip(item, voiceId),
        new Promise((resolve) => setTimeout(resolve, ONLINE_CLIP_WAIT_MS)),
      ]);
      if (isDropped()) return;
    }
    const pool = getVoicePool(this.settings, this.voices.voiceProvider);
    const spoken = isSpoken(voiceId)
      ? voiceId
      : pickSubstitute(pool, voiceId, [...item.clips.keys()].filter(isSpoken));
    if (spoken !== voiceId) {
      this.report.log('info', 'voice', `Line #${item.cue.index} was not ready in ${voiceId}`);
    }
    const wavBuffer = spoken && item.clips.get(spoken)?.wavBuffer;
    if (!wavBuffer) return;
    // PlaybackQueue copies safely via slice(0) so cached ArrayBuffer stays reusable on rewind
    this.speech.playbackQueue.enqueue({
      id: `la-${item.cue.index}`,
      wavBuffer,
      rate: 1.0,
      volume: this.settings.dubVolume,
    });
  }

  private enqueueSegment(segment: Float32Array): void {
    // Bounded queue (max 2) keeps latency low while allowing ASR + MT/TTS to overlap
    while (this.pendingAudioSegments.length >= 2) {
      this.pendingAudioSegments.shift();
    }
    const durationMs = Math.round((segment.length / 16000) * 1000);
    this.pendingAudioSegments.push({
      pcm16k: segment,
      durationMs,
      voice: this.voices.matchesSpeakers ? this.voices.identifyVoice(segment) : undefined,
    });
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
    const sessionToken = this.activeSessionToken;
    this.isAsrBusy = true;

    try {
      while (
        this.isRunning &&
        sessionToken === this.activeSessionToken &&
        this.loader.modelsReadyForRun &&
        this.pendingAudioSegments.length > 0
      ) {
        const next = this.pendingAudioSegments.shift();
        if (!next) continue;
        await this.transcribeSegment(next.pcm16k, next.durationMs, next.voice);
      }
    } finally {
      if (sessionToken === this.activeSessionToken) {
        this.isAsrBusy = false;
        this.syncIdleState();
      }
    }
  }

  private async transcribeSegment(
    pcm16k: Float32Array,
    sourceDurationMs: number,
    voice?: Promise<string | null>
  ): Promise<void> {
    const sessionToken = this.activeSessionToken;
    const startedAt = performance.now();
    if (!this.speech.isSpeakingDub) {
      this.report.setStatus('processing');
      this.report.updateTelemetry({ step: 'transcribing' });
    }

    try {
      const asrStart = performance.now();
      let heard = '';
      if (this.settings.asrProvider === 'gemini') {
        if (Date.now() < this.limits.geminiTextCooldownUntil) {
          return;
        }
        const model = this.settings.geminiModelId || 'gemini-2.5-flash-lite';
        this.limits.recordApiCall('gemini', model);
        try {
          heard = await geminiTranscribeAudio(
            this.settings.geminiApiKey,
            pcm16k,
            this.settings.sourceLang,
            model
          );
        } catch (asrErr) {
          if (sessionToken !== this.activeSessionToken) return;
          const asrMsg = asrErr instanceof Error ? asrErr.message : String(asrErr);
          if (this.limits.handleGeminiFailure('asr', asrMsg)) return;
          throw asrErr;
        }
      } else if (this.settings.asrProvider === 'openai') {
        this.limits.recordApiCall('openai', 'whisper-1');
        heard = await openaiTranscribeAudio(
          this.settings.openaiApiKey,
          pcm16k,
          this.settings.sourceLang
        );
      } else {
        const copy = new Float32Array(pcm16k);
        const asrResult = await this.loader.asrWorker.call<{ text: string }>(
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

      if (!heard || !this.isRunning || sessionToken !== this.activeSessionToken) return;
      if (this.isDuplicateRecentPhrase(heard)) {
        this.report.log('info', 'pipeline', 'Skipped duplicate phrase', { asrMs });
        return;
      }

      this.report.updateTelemetry({
        heardText: heard,
        lastAsrMs: asrMs,
      });

      this.enqueueTranslation({
        text: heard,
        sourceDurationMs,
        startedAt,
        asrMs,
        voice,
      });
    } catch (err) {
      if (err instanceof WorkerResetError || sessionToken !== this.activeSessionToken) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.report.lastError = msg;
      this.report.log('error', 'asr', msg);
      this.report.emitState({ lastError: msg });
    }
  }

  private enqueueTranslation(item: {
    text: string;
    sourceDurationMs: number;
    startedAt: number;
    asrMs: number;
    voice?: Promise<string | null>;
  }): void {
    while (this.pendingTranslations.length >= 2) {
      this.pendingTranslations.shift();
    }
    this.pendingTranslations.push(item);
    if (
      this.settings.smartSyncPause &&
      this.shouldDub() &&
      !this.scheduler.isActive &&
      this.speech.isSpeakingDub &&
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
    const sessionToken = this.activeSessionToken;
    this.isMtBusy = true;

    try {
      while (
        this.isRunning &&
        sessionToken === this.activeSessionToken &&
        this.loader.modelsReadyForRun &&
        this.pendingTranslations.length > 0
      ) {
        const next = this.pendingTranslations.shift();
        if (!next) continue;
        await this.translateAndSpeak(
          next.text,
          next.startedAt,
          next.asrMs,
          next.sourceDurationMs,
          next.voice
        );
      }
    } finally {
      if (sessionToken === this.activeSessionToken) {
        this.isMtBusy = false;
        this.syncIdleState();
      }
    }
  }

  private syncIdleState(): void {
    if (
      this.isRunning &&
      this.loader.modelsReadyForRun &&
      !this.isAsrBusy &&
      !this.isMtBusy &&
      !this.speech.isSpeakingDub &&
      this.pendingAudioSegments.length === 0 &&
      this.pendingTranslations.length === 0
    ) {
      this.report.setStatus('listening');
      this.report.updateTelemetry({ step: 'hearing' });
      if (this.settings.smartSyncPause && this.pausedVideoForSync) {
        this.controlVideo('play');
      }
    }
  }

  async handleYoutubeCaption(_text: string): Promise<void> {
    // Legacy 2-word DOM caption scraper intentionally disabled (replaced by 45s Look-Ahead Engine)
    return;
  }

  private async translateAndSpeak(
    sourceText: string,
    startedAt = performance.now(),
    asrMs = 0,
    sourceDurationMs = 0,
    voice?: Promise<string | null>
  ): Promise<{ translatedText: string; audioBytes: number; effectiveRate: number } | null> {
    const sessionToken = this.activeSessionToken;
    if (!this.speech.isSpeakingDub) {
      this.report.setStatus('processing');
    }

    try {
      if (this.settings.mtProvider === 'local' || this.settings.ttsProvider === 'local') {
        await this.loader.mtWorker.ensure();
        if (sessionToken !== this.activeSessionToken) return null;
      }
      const effectiveSource: Exclude<LanguageCode, 'auto'> =
        this.settings.sourceLang === 'auto'
          ? guessScriptLang(sourceText)
          : this.settings.sourceLang;

      const pack = this.scheduler.getPack();
      const mtStart = performance.now();
      this.report.updateTelemetry({ step: 'translating', heardText: sourceText });
      const translatedText = await this.translator.runTranslate(
        sourceText,
        effectiveSource,
        this.settings.targetLang,
        pack ? { title: pack.title, glossary: pack.glossary } : undefined
      );
      const mtMs = Math.round(performance.now() - mtStart);

      if (!translatedText || sessionToken !== this.activeSessionToken) return null;

      const displayText = isPersianLanguage(this.settings.targetLang)
        ? stripPersianDiacritics(translatedText)
        : translatedText;

      this.report.updateTelemetry({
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

      if (this.activeTabId !== null) {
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
        this.report.updateTelemetry({ step: 'speaking' });
        const ttsStart = performance.now();
        const speakerVoice = (await voice) ?? null;
        if (sessionToken !== this.activeSessionToken) return null;
        const synth = await this.speech.runSynthesizeWav(
          translatedText,
          this.settings.targetLang,
          this.voices.getAvailableVoice(speakerVoice),
          this.settings.dubRate,
          sourceDurationMs,
          this.speech.playbackQueue.pendingCount +
            this.pendingTranslations.length +
            (this.speech.isSpeakingDub ? 1 : 0)
        );
        if (sessionToken !== this.activeSessionToken) return null;
        effectiveRate = synth.effectiveRate;

        if (synth.wavBuffer && synth.wavBuffer.byteLength > 44) {
          audioBytes = synth.wavBuffer.byteLength;
          ttsMs = Math.round(performance.now() - ttsStart);
          if (this.isRunning) {
            this.speech.playbackQueue.enqueue({
              id: subtitle.id,
              wavBuffer: synth.wavBuffer,
              rate: 1.0,
              volume: this.settings.dubVolume,
            });
          }
        } else if (this.voices.usesSystemVoice && typeof speechSynthesis !== 'undefined') {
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

      if (sessionToken !== this.activeSessionToken) return null;
      this.report.updateTelemetry({ lastTtsMs: ttsMs });
      this.logs.recorder?.addLine({
        hearingMs: asrMs,
        translationMs: mtMs,
        voiceMs: ttsMs,
        speechMs: sourceDurationMs,
        speedUp: effectiveRate,
      });
      this.logs.recorder?.addSpoken();
      this.report.log('info', 'pipeline', 'Utterance completed', {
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
      if (err instanceof WorkerResetError || sessionToken !== this.activeSessionToken) return null;
      const msg = err instanceof Error ? err.message : String(err);
      this.report.lastError = msg;
      this.report.log('error', 'pipeline', msg);
      this.report.emitState({ lastError: msg });
      return null;
    }
  }
}
