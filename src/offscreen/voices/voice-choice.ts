import { resolveVoiceId } from '../../engines/local/local-tts';
import { isPersianLanguage, type TargetLanguageCode } from '../../shared/languages';
import { isModelInstalled } from '../../shared/models/model-needs';
import { getVoicePool, pickSubstitute } from '../../shared/models/speaker-voices';
import type { TtsProvider } from '../../shared/settings';
import type { Engine } from '../engine';
import { WorkerChannel } from '../models/worker-channel';
import { VoiceDirector } from './voice-director';

const VOICE_RETRY_MS = 60000;

/** Decides which voice speaks, and gets further voices and the speaker model ready. */
export class VoiceChoice {
  speakerWorker = new WorkerChannel(
    'speaker-worker',
    () => {},
    (l, s, m) => this.engine.report.log(l, s, m),
    'speaker-worker.js',
    () => { this.speakerModel = 'failed'; }
  );

  // A voice for each speaker
  director = new VoiceDirector({ makeVoicePrint: (pcm) => this.makeVoicePrint(pcm) });
  private speakerModel: 'off' | 'loading' | 'ready' | 'failed' = 'off';
  private speakerModelLoads = 0;
  /** Local voices that can speak right away, with their eSpeak language. */
  readyVoices = new Map<string, string>();
  private voiceLoads = new Map<string, Promise<void>>();
  /** When a voice could not be loaded, by its id. */
  private failedVoices = new Map<string, number>();

  constructor(private readonly engine: Engine) {}

  /** The provider that speaks now. The local voice takes over at the daily limit of Gemini. */
  get voiceProvider(): TtsProvider {
    return this.engine.settings.ttsProvider === 'gemini' && this.engine.limits.geminiTtsDailyBlocked
      ? 'local'
      : this.engine.settings.ttsProvider;
  }

  /** A quota error is not permission to download a voice the user never chose. */
  hasOfflineVoice(id = resolveVoiceId('', this.engine.settings.targetLang)): boolean {
    return this.readyVoices.has(id) || isModelInstalled(id, this.engine.modelMemory.storage);
  }

  get usesSystemVoice(): boolean {
    return (
      this.engine.settings.ttsProvider === 'local' &&
      this.engine.settings.ttsModelId === 'browser-speech-synthesis'
    );
  }

  get matchesSpeakers(): boolean {
    return this.engine.settings.autoGenderVoice && this.engine.shouldDub() && !this.usesSystemVoice;
  }

  /** The voice for every line when the dub does not follow the speakers. */
  getFixedVoice(): string {
    const { settings } = this.engine;
    const isPersian = isPersianLanguage(settings.targetLang);
    switch (this.voiceProvider) {
      case 'azure':
        return settings.azureVoiceName || (isPersian ? 'fa-IR-DilaraNeural' : 'en-US-JennyNeural');
      case 'gemini':
        return settings.geminiVoiceName || 'Aoede';
      case 'openai':
        return settings.openaiVoiceName || 'nova';
      case 'elevenlabs':
        return settings.elevenlabsVoiceId || '21m00Tcm4TlvDq8ikWAM';
      default:
        return settings.ttsProvider === 'local'
          ? settings.ttsModelId
          : resolveVoiceId('', settings.targetLang);
    }
  }

  /** Voices to prepare for the next lines, the most likely one first. */
  getWantedVoices(): string[] {
    if (!this.engine.shouldDub()) return [];
    if (!this.matchesSpeakers) return [this.getFixedVoice()];
    const likely = this.director.getLikelyVoices();
    // Every clip of an online voice costs money, so a line gets only one in advance
    if (this.voiceProvider !== 'local') return likely.slice(0, 1);
    for (const voiceId of likely) this.loadVoiceInBackground(voiceId);
    const ready = likely.filter((voiceId) => this.readyVoices.has(voiceId));
    return ready.length > 0 ? ready : [this.getFixedVoice()];
  }

  /** The wanted voice, or the closest one that can speak right now. */
  getAvailableVoice(voiceId: string | null): string {
    if (!voiceId || !this.matchesSpeakers) return this.getFixedVoice();
    if (this.voiceProvider !== 'local' || this.readyVoices.has(voiceId)) return voiceId;
    this.loadVoiceInBackground(voiceId);
    const pool = getVoicePool(this.engine.settings, 'local');
    return pickSubstitute(pool, voiceId, [...this.readyVoices.keys()]) ?? this.getFixedVoice();
  }

  /** Gemini and ElevenLabs speak at their own speed. */
  getClipRate(): number {
    return ['gemini', 'elevenlabs'].includes(this.voiceProvider)
      ? 1
      : Math.max(0.75, Math.min(1.5, this.engine.settings.dubRate * this.engine.video.currentPlaybackRate));
  }

  loadLocalVoice(voiceId: string, targetLang: TargetLanguageCode, quiet = false): Promise<void> {
    if (this.readyVoices.has(voiceId)) return Promise.resolve();
    let load = this.voiceLoads.get(voiceId);
    if (!load) {
      load = this.engine.loader.mtWorker
        .ensure()
        .then(() =>
          this.engine.loader.mtWorker.call<{ espeakVoice: string }>({
            type: 'INIT_TTS_ONLY',
            ttsModelId: voiceId,
            targetLang,
            quiet,
          })
        )
        .then((info) => {
          this.readyVoices.set(voiceId, info.espeakVoice);
        })
        .finally(() => this.voiceLoads.delete(voiceId));
      this.voiceLoads.set(voiceId, load);
    }
    return load;
  }

  /** Gets a further voice ready while the dub goes on with the voices it has. */
  private loadVoiceInBackground(voiceId: string): void {
    if (this.engine.settings.ttsProvider === 'gemini' && !this.hasOfflineVoice(voiceId)) return;
    if (
      this.readyVoices.has(voiceId) ||
      this.voiceLoads.has(voiceId) ||
      Date.now() - (this.failedVoices.get(voiceId) ?? 0) < VOICE_RETRY_MS
    ) {
      return;
    }
    this.engine.report.log('info', 'voice', `Loading another voice: ${voiceId}`);
    void this.loadLocalVoice(voiceId, this.engine.settings.targetLang, true)
      .then(() => {
        this.engine.report.log('info', 'voice', `Voice ready: ${voiceId}`);
        void this.engine.preparer.lookAheadLoop(this.engine.activeSessionToken);
      })
      .catch((err: unknown) => {
        this.failedVoices.set(voiceId, Date.now());
        const reason = err instanceof Error ? err.message : String(err);
        this.engine.report.log('warn', 'voice', `Voice not available: ${voiceId} (${reason})`);
      });
  }

  /** The local voices are gone together with the worker that held them. */
  forgetLoadedVoices(): void {
    this.readyVoices.clear();
    this.voiceLoads.clear();
  }

  /** Follows the settings that decide which person gets which voice. */
  updateDirector(): void {
    this.director.configure(
      getVoicePool(this.engine.settings, this.voiceProvider),
      this.engine.settings.speakerCount
    );
    if (this.engine.isRunning && this.matchesSpeakers) this.loadSpeakerModel();
    else this.unloadSpeakerModel();
    this.emitSpeakers();
  }

  private loadSpeakerModel(): void {
    if (this.speakerModel === 'loading' || this.speakerModel === 'ready') return;
    this.speakerModel = 'loading';
    const load = ++this.speakerModelLoads;
    void this.speakerWorker
      .ensure()
      .then(() => {
        if (load !== this.speakerModelLoads) return;
        this.speakerModel = 'ready';
        this.engine.report.log('info', 'voice', 'Speaker recognition ready');
      })
      .catch((err: unknown) => {
        if (load !== this.speakerModelLoads) return;
        this.speakerModel = 'failed';
        this.speakerWorker.reset();
        const reason = err instanceof Error ? err.message : String(err);
        this.engine.report.log(
          'warn',
          'voice',
          `Speaker recognition not available, using the pitch: ${reason}`
        );
      });
  }

  unloadSpeakerModel(): void {
    this.speakerModel = 'off';
    this.speakerModelLoads += 1;
    this.speakerWorker.reset();
  }

  private async makeVoicePrint(pcm16k: Float32Array): Promise<Float32Array | null> {
    if (this.speakerModel !== 'ready') return null;
    try {
      return await this.speakerWorker.call<Float32Array>({ type: 'MAKE_VOICE_PRINT', pcm16k });
    } catch {
      return null;
    }
  }

  /** Finds the voice for a finished piece of speech, when there are no captions. */
  async identifyVoice(pcm16k: Float32Array): Promise<string | null> {
    const voiceId = await this.director.identify(pcm16k);
    this.emitSpeakers();
    return voiceId;
  }

  emitSpeakers(): void {
    const speakers = this.matchesSpeakers ? this.director.getSpeakers() : [];
    const detectedGender = this.director.currentGender ?? 'unknown';
    if (
      detectedGender === this.engine.report.telemetry.detectedGender &&
      JSON.stringify(speakers) === JSON.stringify(this.engine.report.telemetry.speakers)
    ) {
      return;
    }
    this.engine.report.updateTelemetry({ detectedGender, speakers });
  }

  mergeSpeakers([a, b]: [number, number]): void {
    if (!this.director.merge(a, b)) return;
    this.engine.report.log('info', 'voice', `Speakers ${a} and ${b} are the same person`);
    this.emitSpeakers();
    void this.engine.preparer.lookAheadLoop(this.engine.activeSessionToken);
  }
}
