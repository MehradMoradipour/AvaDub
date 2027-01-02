import { inspectModelCache } from '../../engines/files/model-cache';
import { isAvaVoice } from '../../shared/models/find-model';
import { FIREFOX_MODEL_ID, LISTENING_MODEL_ID } from '../../shared/models/model-ids';
import { isModelInstalled } from '../../shared/models/model-needs';
import { getVoicePool } from '../../shared/models/speaker-voices';
import type { AvaDubSettings } from '../../shared/settings';
import type { Engine } from '../engine';
import { WorkerChannel } from './worker-channel';

// Keep initialization sequential when free memory is scarce or unknown.
const MIN_FREE_MB_FOR_PARALLEL_LOAD = 4096;

interface LoadedVoice {
  espeakVoice: string;
  neuralEzafeReady?: boolean;
}

/** Loads and downloads the models in their workers, and stops when nobody needs them any more. */
export class ModelLoader {
  asrWorker = new WorkerChannel(
    'asr-worker',
    (p) => this.engine.report.handleModelProgress(p),
    (l, s, m) => this.engine.report.log(l, s, m),
    'ai-worker.js',
    (reason) => this.workerFailed('asr', reason)
  );
  mtWorker = new WorkerChannel(
    'mt-worker',
    (p) => this.engine.report.handleModelProgress(p),
    (l, s, m) => this.engine.report.log(l, s, m),
    'ai-worker.js',
    (reason) => this.workerFailed('mt', reason)
  );
  isDownloading = false;
  modelsReadyForRun = false;

  loadedSignature: string | null = null;
  lastLoadedAsrId = '';
  lastLoadedMtId = '';
  downloadToken = 0;
  cancelCount = 0;
  private activePreloadPromise: Promise<void> | null = null;
  private activePreload: { modelIds: string[]; hasDubEnded: () => boolean } | null = null;

  constructor(private readonly engine: Engine) {}

  /** A replacement worker needs its own models. Never reuse the dead worker's warm signature. */
  private workerFailed(stage: 'asr' | 'mt', reason: string): void {
    this.loadedSignature = null;
    this.modelsReadyForRun = false;
    if (stage === 'asr') this.lastLoadedAsrId = '';
    else {
      this.lastLoadedMtId = '';
      this.engine.voices.forgetLoadedVoices();
    }
    this.engine.report.lastError = reason;
    this.engine.report.emitState({ lastError: reason });
  }

  async preloadModels(settings: AvaDubSettings, withListening = true): Promise<void> {
    const hasEnded = this.engine.watchSession();
    const { cancelCount } = this;
    while (this.activePreloadPromise) {
      const { modelIds, hasDubEnded } = this.activePreload!;
      if (hasDubEnded()) {
        // The last dub still loads its models. Models that this one does not use are not worth a wait
        const wanted = this.getLocalModels(settings, false);
        if (modelIds.some((id) => !wanted.includes(id))) {
          this.engine.report.log('info', 'models', 'Stopped loading the models of the last dub');
          this.stopLoading();
          break;
        }
      }
      // An error there was already reported to the one who asked for those models
      await this.activePreloadPromise.catch(() => {});
      if (hasEnded() || cancelCount !== this.cancelCount) return;
    }
    this.engine.modelMemory.cancelRelease();
    this.engine.settings = { ...settings };
    // Captions need no speech recognition, so don't load it while they are used or expected
    const skipLocalAsr =
      !withListening ||
      (this.engine.isRunning &&
        settings.translationSourceMode !== 'live-audio' &&
        (this.engine.preparer.scheduler.isActive || this.engine.session.captionsPending));
    const sig = this.getModelSignature(settings, skipLocalAsr);

    // Instant return if these exact models are already warm in ai-worker RAM!
    if (this.modelsReadyForRun && this.loadedSignature === sig) {
      this.engine.report.log('info', 'models', 'Models already warm in RAM — instant start');
      return;
    }

    const token = ++this.downloadToken;
    this.activePreload = {
      // A voice is small, so nobody stops a load for it
      modelIds: this.getLocalModels(settings, skipLocalAsr).filter(
        (id) => id !== settings.ttsModelId
      ),
      hasDubEnded: hasEnded,
    };
    this.activePreloadPromise = this.runPreload(settings, sig, skipLocalAsr, token).finally(() => {
      if (token !== this.downloadToken) return;
      this.activePreloadPromise = null;
      this.isDownloading = false;
      this.engine.report.emitState({ isDownloading: false });
      this.engine.modelMemory.scheduleRelease();
    });
    return this.activePreloadPromise;
  }

  /** Loads the models and also downloads what a voice for each person needs. */
  async downloadModels(settings: AvaDubSettings): Promise<void> {
    await this.preloadModels(settings);
    // A running dub loads the other voices by itself
    if (
      this.engine.isRunning ||
      !this.engine.voices.matchesSpeakers ||
      this.engine.voices.voiceProvider !== 'local'
    )
      return;
    const token = this.downloadToken;
    const mainVoice = this.engine.report.models.tts;
    let error: string | null = null;
    this.isDownloading = true;
    this.engine.report.emitState({ isDownloading: true });
    try {
      const { female, male } = getVoicePool(settings, 'local');
      for (const voiceId of [female[0], male[0]]) {
        await this.engine.voices.loadLocalVoice(voiceId, settings.targetLang);
      }
      await this.engine.voices.speakerWorker.ensure();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    // Another download or a cancel took over
    if (token !== this.downloadToken) return;
    this.isDownloading = false;
    this.engine.report.models.tts = mainVoice;
    if (this.engine.isRunning) {
      this.engine.report.emitState({
        isDownloading: false,
        models: { ...this.engine.report.models },
      });
      return;
    }
    this.engine.voices.speakerWorker.reset();
    if (error) this.engine.report.log('error', 'models', error);
    this.engine.report.lastError = error;
    this.engine.modelMemory.storage = await inspectModelCache();
    this.engine.report.setStatus('idle', '');
    this.engine.report.emitState({
      isDownloading: false,
      models: { ...this.engine.report.models },
      storage: this.engine.modelMemory.storage,
      lastError: error,
    });
    this.engine.modelMemory.scheduleRelease();
  }

  private async runPreload(
    settings: AvaDubSettings,
    sig: string,
    skipLocalAsr: boolean,
    myDownloadToken: number
  ): Promise<void> {
    this.isDownloading = true;
    this.engine.report.lastError = null;

    const hw =
      this.engine.modelMemory.hardware ??
      (await this.engine.modelMemory.detectHardware(myDownloadToken));
    if (myDownloadToken !== this.downloadToken) return;
    const needLocalAsr = !skipLocalAsr && settings.asrProvider === 'local';
    const needLocalMt = settings.mtProvider === 'local';
    const needLocalTts = this.engine.shouldDub() && settings.ttsProvider === 'local';

    // A new YouTube tab may have no captions. Keep a warm recognizer until we know.
    if (skipLocalAsr && !this.engine.session.captionsPending) {
      this.releaseAsrForCaptions();
    } else if (
      needLocalAsr &&
      this.lastLoadedAsrId &&
      this.lastLoadedAsrId !== settings.asrModelId
    ) {
      this.asrWorker.reset();
      this.lastLoadedAsrId = '';
    }

    if (needLocalMt && this.lastLoadedMtId && this.lastLoadedMtId !== settings.mtModelId) {
      this.engine.preparer.preparedVersion += 1;
      this.modelsReadyForRun = false;
      this.mtWorker.reset();
      this.lastLoadedMtId = '';
      this.engine.voices.forgetLoadedVoices();
      this.engine.report.log(
        'info',
        'models',
        'Respawned fresh translator worker to free previous LLM memory'
      );
    }

    if (needLocalAsr) await this.asrWorker.ensure();
    if (myDownloadToken !== this.downloadToken) return;
    if (needLocalMt || needLocalTts) await this.mtWorker.ensure();
    if (myDownloadToken !== this.downloadToken) return;

    const anyUncached = this.getLocalModels(settings, skipLocalAsr).some((id) => {
      return (
        this.engine.modelMemory.storage !== null &&
        !isModelInstalled(id, this.engine.modelMemory.storage)
      );
    });

    this.engine.report.emitState({ isDownloading: true, lastError: null });
    this.engine.report.setStatus(anyUncached ? 'downloading' : 'starting', '');
    const t0 = performance.now();
    this.engine.report.log('info', 'models', 'Loading selected engines', {
      asr: needLocalAsr
        ? settings.asrModelId
        : skipLocalAsr
          ? 'skipped'
          : `${settings.asrProvider}-api`,
      mt: needLocalMt ? settings.mtModelId : `${settings.mtProvider}-api`,
      tts: !this.engine.shouldDub()
        ? 'skipped'
        : needLocalTts
          ? settings.ttsModelId
          : `${settings.ttsProvider}-api`,
    });

    // The small bundled translator and the cached Persian voice run in a separate
    // worker from Whisper. Only overlap their first load on the tested live path.
    const parallel =
      this.engine.isRunning && settings.translationSourceMode === 'live-audio' &&
      needLocalAsr && needLocalMt && needLocalTts &&
      !this.lastLoadedAsrId && !this.lastLoadedMtId &&
      settings.asrModelId === LISTENING_MODEL_ID &&
      settings.mtModelId === FIREFOX_MODEL_ID && isAvaVoice(settings.ttsModelId) &&
      settings.sourceLang === 'en' && settings.targetLang === 'fa' &&
      hw.hasWebGPU && !anyUncached && this.engine.modelMemory.storage !== null &&
      (this.engine.modelMemory.memory?.freeMB ?? 0) >= MIN_FREE_MB_FOR_PARALLEL_LOAD;

    const loadAsr = () => this.asrWorker.call({
      type: 'PRELOAD_ASR',
      hasWebGPU: hw.hasWebGPU,
      asrModelId: settings.asrModelId,
    });
    const loadTranslation = () => this.mtWorker.call<LoadedVoice>({
      type: 'PRELOAD_MT_TTS',
      hasWebGPU: hw.hasWebGPU,
      mtModelId: settings.mtModelId,
      ttsModelId: settings.ttsModelId,
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
      needMt: needLocalMt,
      needTts: needLocalTts,
    });
    try {
      let loaded: LoadedVoice | undefined;
      if (parallel) {
        [, loaded] = await Promise.all([loadAsr(), loadTranslation()]);
      } else if (needLocalAsr) {
        await loadAsr();
      }
      if (myDownloadToken !== this.downloadToken) return;
      if (needLocalAsr) {
        this.lastLoadedAsrId = settings.asrModelId;
      } else {
        this.engine.report.models.asr = {
          stage: 'asr',
          modelId: skipLocalAsr ? 'youtube-srt' : `${settings.asrProvider}-api`,
          status: 'ready',
          progress: 100,
        };
      }

      if (needLocalMt || needLocalTts) {
        const info = loaded ?? (await loadTranslation());
        if (myDownloadToken !== this.downloadToken) return;
        if (needLocalMt) {
          this.lastLoadedMtId = settings.mtModelId;
        }
        if (needLocalTts) {
          this.engine.voices.readyVoices.set(settings.ttsModelId, info.espeakVoice);
          if (info.neuralEzafeReady) {
            this.engine.report.log(
              'info',
              'g2p',
              'Neural Persian Ezafe ONNX (persian-ezafe-albert) active'
            );
          }
        }
      }
      if (!needLocalMt) {
        this.engine.report.models.mt = {
          stage: 'mt',
          modelId: `${settings.mtProvider}-api`,
          status: 'ready',
          progress: 100,
        };
      }
      if (!needLocalTts && this.engine.shouldDub()) {
        this.engine.report.models.tts = {
          stage: 'tts',
          modelId: `${settings.ttsProvider}-api`,
          status: 'ready',
          progress: 100,
        };
      }
      const storage = await inspectModelCache();
      if (myDownloadToken !== this.downloadToken) return;
      this.engine.modelMemory.storage = storage;
      this.modelsReadyForRun = true;
      this.loadedSignature = sig;
      this.engine.report.lastError = null;
      this.engine.report.updateTelemetry({
        modelsMemoryState: 'warm-ram',
        step: this.engine.isRunning ? 'hearing' : 'idle',
      });
      this.engine.logs.recorder?.addModelLoad(performance.now() - t0);
      this.engine.report.log('info', 'models', 'All local models ready', {
        loadMs: Math.round(performance.now() - t0),
        cachedMB: Math.round(this.engine.modelMemory.storage.totalCachedBytes / (1024 * 1024)),
      });
      this.engine.report.emitState({ storage: this.engine.modelMemory.storage, lastError: null });
      if (!this.engine.isRunning) {
        this.engine.report.setStatus('idle', '');
      }
    } catch (err) {
      if (myDownloadToken !== this.downloadToken) {
        return;
      }
      // Stop the sibling immediately. Its late progress cannot revive a failed start.
      if (parallel) this.discardWorkers();
      const msg = err instanceof Error ? err.message : String(err);
      this.engine.report.lastError = msg;
      this.modelsReadyForRun = false;
      const storage = await inspectModelCache();
      if (myDownloadToken !== this.downloadToken) return;
      this.engine.modelMemory.storage = storage;
      this.engine.report.log('error', 'models', msg);
      this.engine.report.status = 'error';
      this.engine.report.statusDetail = msg;
      this.engine.report.emitState({
        storage: this.engine.modelMemory.storage,
        models: { ...this.engine.report.models },
        lastError: msg,
        status: 'error',
        statusDetail: msg,
      });
      throw err;
    }
  }

  /** Loads newly chosen models. Lines that are already prepared are spoken meanwhile. */
  async reloadModels(): Promise<void> {
    this.modelsReadyForRun = false;
    const sessionToken = this.engine.activeSessionToken;
    try {
      await this.preloadModels(this.engine.settings);
    } catch {
      return; // preloadModels already reported the error
    }
    if (!this.engine.isRunning || sessionToken !== this.engine.activeSessionToken) return;
    this.engine.report.setStatus('listening');
    void this.engine.preparer.lookAheadLoop(sessionToken);
  }

  async cancelDownload(): Promise<void> {
    this.cancelCount += 1;
    this.stopLoading();
    if (!this.engine.isRunning) this.engine.voices.speakerWorker.reset();
    const token = this.downloadToken;
    const storage = await inspectModelCache();
    if (token !== this.downloadToken) return;
    this.engine.modelMemory.storage = storage;
    this.engine.report.lastError = null;
    this.engine.report.log('info', 'models', 'Model download cancelled by user');
    if (!this.engine.isRunning) this.engine.report.updateTelemetry({ step: 'idle' });
    this.engine.report.setStatus(this.engine.isRunning ? this.engine.report.status : 'idle', '');
    this.engine.report.emitState({
      isDownloading: false,
      models: { ...this.engine.report.models },
      storage: this.engine.modelMemory.storage,
      lastError: null,
    });
  }

  private stopLoading(): void {
    this.downloadToken += 1;
    this.isDownloading = false;
    this.activePreloadPromise = null;
    this.discardWorkers();
  }

  private discardWorkers(): void {
    this.modelsReadyForRun = false;
    this.loadedSignature = null;
    this.lastLoadedAsrId = '';
    this.lastLoadedMtId = '';
    this.engine.voices.forgetLoadedVoices();

    // Terminating active workers immediately aborts all in-flight HF / WebLLM / Piper HTTP fetches
    this.asrWorker.reset();
    this.mtWorker.reset();

    for (const stage of ['asr', 'mt', 'tts'] as const) {
      if (
        this.engine.report.models[stage].status === 'downloading' ||
        this.engine.report.models[stage].status === 'loading' ||
        this.engine.report.models[stage].status === 'ready'
      ) {
        this.engine.report.models[stage] = {
          stage,
          modelId: this.engine.report.models[stage].modelId,
          status: 'idle',
          progress: 0,
        };
      }
    }
    this.engine.report.updateTelemetry({ modelsMemoryState: 'unloaded' });
  }

  private getLocalModels(settings: AvaDubSettings, skipLocalAsr: boolean): string[] {
    return [
      ...(!skipLocalAsr && settings.asrProvider === 'local' ? [settings.asrModelId] : []),
      ...(settings.mtProvider === 'local' ? [settings.mtModelId] : []),
      ...(this.engine.shouldDub() && settings.ttsProvider === 'local' ? [settings.ttsModelId] : []),
    ];
  }

  releaseAsrForCaptions(): void {
    if (!this.asrWorker.isReady) return;
    this.asrWorker.reset();
    this.lastLoadedAsrId = '';
    // Late captions may arrive after a full preload. The warm signature must no
    // longer promise that a subsequent audio-only session has a live recognizer.
    if (this.loadedSignature === this.getModelSignature(this.engine.settings)) {
      this.loadedSignature = this.getModelSignature(this.engine.settings, true);
    }
    if (this.engine.preparer.scheduler.isActive) {
      this.engine.report.models.asr = {
        stage: 'asr', modelId: 'youtube-srt', status: 'ready', progress: 100,
      };
      this.engine.report.emitState({ models: { ...this.engine.report.models } });
    }
    this.engine.report.log('info', 'models', 'Freed ASR worker RAM (YouTube SRT mode active)');
  }

  private getModelSignature(settings: AvaDubSettings, skipLocalAsr = false): string {
    return [
      skipLocalAsr
        ? 'srt-no-asr'
        : settings.asrProvider === 'local'
          ? settings.asrModelId
          : `api-asr:${settings.asrProvider}`,
      settings.mtProvider === 'local' ? settings.mtModelId : `api-mt:${settings.mtProvider}`,
      this.engine.shouldDub()
        ? settings.ttsProvider === 'local'
          ? settings.ttsModelId
          : `api-tts:${settings.ttsProvider}`
        : 'no-tts',
      settings.targetLang,
    ].join('|');
  }

  async checkModelLink(link: string): Promise<unknown> {
    await this.asrWorker.ensure();
    return this.asrWorker.call({ type: 'CHECK_MODEL_LINK', link });
  }
}
