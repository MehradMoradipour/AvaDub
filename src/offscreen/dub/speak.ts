import { DubPlaybackQueue } from '../../audio/playback-queue';
import { computeAutoFitRate } from '../../audio/vad-chunker';
import { getWavDurationMs } from '../../audio/wav';
import { resolveVoiceId } from '../../engines/local/local-tts';
import {
  azureSynthesizeSpeech,
  elevenlabsSynthesizeSpeech,
  openaiSynthesizeSpeech,
} from '../../engines/online/cloud-providers';
import { geminiSynthesizeSpeech } from '../../engines/online/gemini-engine';
import { applyGlossaryPronunciation } from '../../shared/glossary';
import { isPersianLanguage, type TargetLanguageCode } from '../../shared/languages';
import { isAvaVoice } from '../../shared/models/find-model';
import { preparePersianForReading, preparePersianForTts } from '../../shared/persian/persian';
import { stripPersianDiacritics } from '../../shared/persian/persian-g2p';
import type { Engine } from '../engine';
import { phonemizeText } from './phonemes';

const MAX_PHONEME_ENTRIES = 60;

/** Turns one line into sound with the chosen voice, and plays the sound. */
export class Speech {
  /** Phonemes per second at normal speed, measured for each voice. */
  private voicePace = new Map<string, number>();
  private phonemes = new Map<string, number[]>();
  playbackQueue = new DubPlaybackQueue({
    maxQueueSize: 2,
    onSpeakingChange: (speaking) => this.onSpeakingChange(speaking),
  });
  isSpeakingDub = false;

  constructor(private readonly engine: Engine) {}

  private onSpeakingChange(speaking: boolean): void {
    this.isSpeakingDub = speaking;
    this.engine.tabSound.applyDuckingVolume();
    if (this.engine.isRunning && this.engine.loader.modelsReadyForRun) {
      this.engine.report.setStatus(speaking ? 'speaking' : 'listening');
      this.engine.report.updateTelemetry({ step: speaking ? 'speaking' : 'hearing' });
      if (
        this.engine.settings.smartSyncPause &&
        this.engine.shouldDub() &&
        !this.engine.preparer.scheduler.isActive
      ) {
        const heavilyBackedUp =
          this.playbackQueue.pendingCount >= 2 ||
          this.engine.liveDub.pendingTranslations.length >= 2;
        if (speaking && heavilyBackedUp) {
          this.engine.video.controlVideo('pause');
        } else if (
          !speaking &&
          !this.engine.liveDub.isMtBusy &&
          this.engine.liveDub.pendingTranslations.length === 0
        ) {
          this.engine.video.controlVideo('play');
        }
      }
    }
  }

  async runSynthesizeWav(
    translatedText: string,
    targetLang: TargetLanguageCode,
    voiceId: string,
    baseRate: number,
    sourceDurationMs = 0,
    queueDepth = 0,
    maxRate = 1.35
  ): Promise<{ wavBuffer: ArrayBuffer | null; effectiveRate: number }> {
    const hasEnded = this.engine.preparer.watchLine();
    const cancelled = { wavBuffer: null, effectiveRate: baseRate };
    const isPersian = isPersianLanguage(targetLang);
    const textWithGlossary = applyGlossaryPronunciation(
      translatedText,
      this.engine.settings.customGlossaryText
    );
    const cleanForCloud = isPersian ? stripPersianDiacritics(textWithGlossary) : textWithGlossary;

    if (
      this.engine.settings.ttsProvider === 'gemini' &&
      !this.engine.limits.geminiTtsDailyBlocked
    ) {
      const ttsModel = this.engine.settings.geminiTtsModelId;
      if (Date.now() < this.engine.limits.geminiTextCooldownUntil) return cancelled;
      try {
        this.engine.limits.recordApiCall('gemini', ttsModel);
        const wav = await geminiSynthesizeSpeech(
          this.engine.settings.geminiApiKey,
          cleanForCloud,
          targetLang,
          voiceId,
          ttsModel
        );
        return { wavBuffer: wav, effectiveRate: 1.0 };
      } catch (err) {
        if (hasEnded()) return cancelled;
        const msg = err instanceof Error ? err.message : String(err);
        if (this.engine.limits.handleGeminiFailure('tts', msg)) {
          // Daily limit hit -> fall through immediately to the local voice below!
          if (!this.engine.limits.geminiTtsDailyBlocked) {
            return { wavBuffer: null, effectiveRate: baseRate };
          }
        } else {
          throw err;
        }
      }
    }
    if (this.engine.settings.ttsProvider === 'azure') {
      this.engine.limits.recordApiCall('azure', voiceId);
      const mp3 = await azureSynthesizeSpeech(
        this.engine.settings.azureSpeechKey,
        this.engine.settings.azureSpeechRegion,
        cleanForCloud,
        voiceId,
        baseRate
      );
      return { wavBuffer: mp3, effectiveRate: 1.0 };
    }
    if (this.engine.settings.ttsProvider === 'openai') {
      this.engine.limits.recordApiCall('openai', 'tts-1');
      const wav = await openaiSynthesizeSpeech(
        this.engine.settings.openaiApiKey,
        cleanForCloud,
        voiceId,
        baseRate
      );
      return { wavBuffer: wav, effectiveRate: 1.0 };
    }
    if (this.engine.settings.ttsProvider === 'elevenlabs') {
      this.engine.limits.recordApiCall('elevenlabs', 'eleven_multilingual_v2');
      const mp3 = await elevenlabsSynthesizeSpeech(
        this.engine.settings.elevenlabsApiKey,
        cleanForCloud,
        voiceId,
        this.engine.settings.elevenlabsCustomVoiceId
      );
      return { wavBuffer: mp3, effectiveRate: 1.0 };
    }

    if (voiceId === 'browser-speech-synthesis') {
      return { wavBuffer: null, effectiveRate: baseRate };
    }

    // The daily limit of Gemini can also be reached with this line
    const localVoice = resolveVoiceId(voiceId, targetLang);
    if (this.engine.settings.ttsProvider === 'gemini' && !this.engine.voices.hasOfflineVoice(localVoice)) {
      return cancelled;
    }
    await this.engine.voices.loadLocalVoice(localVoice, targetLang);
    if (hasEnded()) return cancelled;
    const phonemeIds = await this.getPhonemes(textWithGlossary, targetLang, localVoice);
    if (phonemeIds.length === 0 || hasEnded()) return { wavBuffer: null, effectiveRate: baseRate };

    const effectiveRate =
      sourceDurationMs > 0
        ? computeAutoFitRate({
            baseRate,
            sourceDurationMs,
            phonemeCount: phonemeIds.length,
            avgPhonemesPerSec: this.voicePace.get(localVoice),
            queueDepth,
            maxRate,
          })
        : baseRate;

    const wavBuffer = await this.engine.loader.mtWorker.call<ArrayBuffer>({
      type: 'SYNTHESIZE_PHONEMES',
      ttsModelId: localVoice,
      targetLang,
      phonemeIds,
      rate: effectiveRate,
    });

    const wavSec = getWavDurationMs(wavBuffer) / 1000;
    if (wavSec > 0.2) {
      const observedPace = phonemeIds.length / (wavSec * effectiveRate);
      if (observedPace > 5 && observedPace < 30) {
        const pace = this.voicePace.get(localVoice) ?? observedPace;
        this.voicePace.set(localVoice, pace * 0.75 + observedPace * 0.25);
      }
    }

    return { wavBuffer, effectiveRate };
  }

  /** The sounds of a line, kept because another voice may speak the same line. */
  private async getPhonemes(
    text: string,
    targetLang: TargetLanguageCode,
    voiceId: string
  ): Promise<number[]> {
    const readsItself = isAvaVoice(voiceId);
    const key = `${targetLang}|${readsItself}|${text}`;
    const known = this.phonemes.get(key);
    if (known) return known;

    const dialect = targetLang === 'prs' ? 'prs' : 'fa';
    let prepared = text;
    if (readsItself) {
      prepared = preparePersianForReading(text, dialect);
    } else if (isPersianLanguage(targetLang)) {
      // Layer 1: Real neural Persian Ezafe ONNX (abreza/persian-ezafe-albert, ~75 ms)
      const withNeuralEzafe = await this.engine.loader.mtWorker.call<string>({
        type: 'ADD_NEURAL_EZAFE',
        text,
      });
      // Layer 2: Dialect-aware Iranian/Dari phonology, colloquialization & spoken numbers
      prepared = preparePersianForTts(withNeuralEzafe, dialect);
    }
    if (!prepared) return [];
    const phonemeIds = readsItself
      ? await this.engine.loader.mtWorker.call<number[]>({ type: 'READ_TEXT', text: prepared })
      : await phonemizeText(
          prepared,
          this.engine.voices.readyVoices.get(voiceId) ??
            (isPersianLanguage(targetLang) ? 'fa' : 'en-us')
        );
    this.phonemes.set(key, phonemeIds);
    if (this.phonemes.size > MAX_PHONEME_ENTRIES) {
      this.phonemes.delete(this.phonemes.keys().next().value!);
    }
    return phonemeIds;
  }

  speakWithSystemVoice(text: string): void {
    if (typeof speechSynthesis === 'undefined') return;
    const { targetLang, dubRate, dubVolume } = this.engine.settings;
    const utterance = new SpeechSynthesisUtterance(
      isPersianLanguage(targetLang)
        ? preparePersianForTts(text, targetLang === 'prs' ? 'prs' : 'fa')
        : text
    );
    utterance.lang = { fa: 'fa-IR', prs: 'fa-AF', en: 'en-US' }[targetLang];
    utterance.rate = dubRate * this.engine.video.currentPlaybackRate;
    utterance.volume = Math.min(1, dubVolume);
    speechSynthesis.speak(utterance);
  }
}
