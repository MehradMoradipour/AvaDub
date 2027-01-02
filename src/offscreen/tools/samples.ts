import { inspectModelCache } from '../../engines/files/model-cache';
import {
  isPersianLanguage,
  type LanguageCode,
  type TargetLanguageCode,
} from '../../shared/languages';
import { preparePersianForTts } from '../../shared/persian/persian';
import { stripPersianDiacritics } from '../../shared/persian/persian-g2p';
import type { AvaDubSettings } from '../../shared/settings';
import type { Engine } from '../engine';

/** The voice sample and the example of the settings page. */
export class Samples {
  constructor(private readonly engine: Engine) {}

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

    this.engine.report.log('info', 'tts', 'Previewing voice', {
      provider: this.engine.settings.ttsProvider,
      voiceId,
      targetLang,
    });

    if (this.engine.settings.ttsProvider !== 'local') {
      const synth = await this.engine.speech.runSynthesizeWav(
        rawSample,
        targetLang,
        this.engine.voices.getFixedVoice(),
        rate
      );
      if (synth.wavBuffer && synth.wavBuffer.byteLength > 44) {
        this.engine.speech.playbackQueue.enqueue({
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
        utt.lang = targetLang === 'fa' ? 'fa-IR' : targetLang === 'prs' ? 'fa-AF' : 'en-US';
        utt.rate = Math.max(0.75, Math.min(1.5, rate));
        utt.volume = Math.max(0, Math.min(1, volume));
        speechSynthesis.speak(utt);
      }
      return;
    }

    await this.engine.voices.loadLocalVoice(voiceId, targetLang);
    this.engine.modelMemory.storage = await inspectModelCache();
    this.engine.report.emitState({ storage: this.engine.modelMemory.storage });

    const synth = await this.engine.speech.runSynthesizeWav(rawSample, targetLang, voiceId, rate);
    if (synth.wavBuffer && synth.wavBuffer.byteLength > 44) {
      this.engine.speech.playbackQueue.enqueue({
        id: `preview-${Date.now()}`,
        wavBuffer: synth.wavBuffer,
        rate: 1.0,
        volume,
      });
    }
  }

  async runBuiltInDemo(settings: AvaDubSettings): Promise<{ translatedText: string }> {
    this.engine.session.useSettings({ ...settings });
    const isFaTarget = isPersianLanguage(settings.targetLang);
    const persianDialect = settings.targetLang === 'prs' ? 'prs' : 'fa';
    const sampleEn =
      'Welcome to AvaDub. Today we are going to build a Shopify store using Claude AI.';
    const sampleFa = 'سلام! به آواداب خوش اومدید. امروز قراره یه فروشگاه آنلاین بسازیم.';
    const sourceText = isFaTarget ? sampleEn : sampleFa;
    const effectiveSource: Exclude<LanguageCode, 'auto'> = isFaTarget ? 'en' : 'fa';

    this.engine.report.log('info', 'demo', 'Running built-in 3s pipeline demo', {
      mt: settings.mtProvider,
      tts: settings.ttsProvider,
      targetLang: settings.targetLang,
    });
    const hw = this.engine.modelMemory.hardware ?? (await this.engine.modelMemory.detectHardware());
    const needLocalMt = settings.mtProvider === 'local';
    const needLocalTts = settings.ttsProvider === 'local';
    if (needLocalMt || needLocalTts) {
      await this.engine.loader.mtWorker.ensure();
      const info = await this.engine.loader.mtWorker.call<{ espeakVoice: string }>({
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
        this.engine.voices.readyVoices.set(settings.ttsModelId, info.espeakVoice);
      }
      this.engine.modelMemory.storage = await inspectModelCache();
      this.engine.report.emitState({ storage: this.engine.modelMemory.storage });
    }

    const mtStart = performance.now();
    this.engine.report.updateTelemetry({ step: 'translating', heardText: sourceText });
    const translatedText = await this.engine.translator.runTranslate(
      sourceText,
      effectiveSource,
      settings.targetLang,
      {
        title: 'AvaDub Demo — Build a Shopify Store using Claude AI',
        glossary: ['AvaDub', 'Shopify', 'Claude AI'],
      }
    );
    const mtMs = Math.round(performance.now() - mtStart);
    const displayText = isFaTarget ? stripPersianDiacritics(translatedText) : translatedText;
    this.engine.report.updateTelemetry({
      translatedText: displayText,
      lastMtMs: mtMs,
      step: 'speaking',
    });

    if (translatedText) {
      const ttsStart = performance.now();
      const synth = await this.engine.speech.runSynthesizeWav(
        translatedText,
        settings.targetLang,
        this.engine.voices.getFixedVoice(),
        settings.dubRate
      );
      if (synth.wavBuffer && synth.wavBuffer.byteLength > 44) {
        this.engine.report.updateTelemetry({ lastTtsMs: Math.round(performance.now() - ttsStart) });
        this.engine.speech.playbackQueue.enqueue({
          id: `demo-${Date.now()}`,
          wavBuffer: synth.wavBuffer,
          rate: 1.0,
          volume: settings.dubVolume,
        });
      } else if (this.engine.voices.usesSystemVoice && typeof speechSynthesis !== 'undefined') {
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

    this.engine.report.updateTelemetry({ step: 'idle' });
    return { translatedText: displayText };
  }
}
