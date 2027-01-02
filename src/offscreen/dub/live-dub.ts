import { openaiTranscribeAudio } from '../../engines/online/cloud-providers';
import { geminiTranscribeAudio } from '../../engines/online/gemini-engine';
import { isPersianLanguage, type LanguageCode } from '../../shared/languages';
import type { RuntimeMessage } from '../../shared/messages';
import { preparePersianForTts } from '../../shared/persian/persian';
import { stripPersianDiacritics } from '../../shared/persian/persian-g2p';
import type { SubtitlePayload } from '../../shared/types';
import type { Engine } from '../engine';
import { WorkerResetError } from '../models/worker-channel';
import { guessScriptLang } from './source-language';

/** The dub of a video without captions: listens, translates and speaks, one piece of speech after the other. */
export class LiveDub {
  pendingAudioSegments: Array<{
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
  private turn = 0;
  private lastYtCaptionAt = 0;
  private recentSpoken: Array<{ text: string; ts: number }> = [];

  constructor(private readonly engine: Engine) {}

  /** Retire pending speech even if the same tab and capture session stay open. */
  reset(): void {
    // Old loops must not clear the busy flags of the new ones in their finally blocks.
    this.turn++;
    this.engine.preparer.preparedVersion++;
    this.engine.loader.asrWorker.finishLineFirst();
    if (this.isMtBusy) this.engine.loader.mtWorker.finishLineFirst();
    this.isAsrBusy = false;
    this.isMtBusy = false;
    this.pendingAudioSegments = [];
    this.pendingTranslations = [];
    this.recentSpoken = [];
    this.engine.tabSound.resetSpeechDetection();
  }

  maybeEnqueueSegment(segment: Float32Array | null): void {
    if (!segment || !this.engine.loader.modelsReadyForRun || this.engine.session.captionsPending)
      return;
    // When Hybrid YouTube Look-Ahead is active, pre-rendered full sentences handle dubbing with 0s lag
    if (this.engine.preparer.scheduler.isActive) return;
    // Tab capture never hears our offscreen dub playback; only gate mic mode to prevent echo
    if (this.engine.settings.audioSource === 'mic' && this.engine.speech.isSpeakingDub) return;
    const ytActive =
      this.engine.settings.useYoutubeCaptions && Date.now() - this.lastYtCaptionAt < 6500;
    const canListen =
      this.engine.settings.asrProvider !== 'local' ||
      this.engine.loader.lastLoadedAsrId === this.engine.settings.asrModelId;
    if (!ytActive && canListen) {
      this.enqueueSegment(segment);
    }
  }

  enqueueSegment(segment: Float32Array): void {
    // Bounded queue (max 2) keeps latency low while allowing ASR + MT/TTS to overlap
    while (this.pendingAudioSegments.length >= 2) {
      this.pendingAudioSegments.shift();
    }
    const durationMs = Math.round((segment.length / 16000) * 1000);
    this.pendingAudioSegments.push({
      pcm16k: segment,
      durationMs,
      voice: this.engine.voices.matchesSpeakers
        ? this.engine.voices.identifyVoice(segment)
        : undefined,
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
    const turn = this.turn;
    this.isAsrBusy = true;

    try {
      while (
        this.engine.isRunning &&
        turn === this.turn &&
        this.engine.loader.modelsReadyForRun &&
        this.pendingAudioSegments.length > 0
      ) {
        const next = this.pendingAudioSegments.shift();
        if (!next) continue;
        await this.transcribeSegment(next.pcm16k, next.durationMs, next.voice);
      }
    } finally {
      if (turn === this.turn) {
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
    const hasEnded = this.engine.preparer.watchLine();
    const startedAt = performance.now();
    if (!this.engine.speech.isSpeakingDub) {
      this.engine.report.setStatus('processing');
      this.engine.report.updateTelemetry({ step: 'transcribing' });
    }

    try {
      const asrStart = performance.now();
      let heard = '';
      if (this.engine.settings.asrProvider === 'gemini') {
        if (Date.now() < this.engine.limits.geminiTextCooldownUntil) {
          return;
        }
        const model = this.engine.settings.geminiModelId || 'gemini-2.5-flash-lite';
        this.engine.limits.recordApiCall('gemini', model);
        try {
          heard = await geminiTranscribeAudio(
            this.engine.settings.geminiApiKey,
            pcm16k,
            this.engine.settings.sourceLang,
            model
          );
        } catch (asrErr) {
          if (hasEnded()) return;
          const asrMsg = asrErr instanceof Error ? asrErr.message : String(asrErr);
          if (this.engine.limits.handleGeminiFailure('asr', asrMsg)) return;
          throw asrErr;
        }
      } else if (this.engine.settings.asrProvider === 'openai') {
        this.engine.limits.recordApiCall('openai', 'whisper-1');
        heard = await openaiTranscribeAudio(
          this.engine.settings.openaiApiKey,
          pcm16k,
          this.engine.settings.sourceLang
        );
      } else {
        const copy = new Float32Array(pcm16k);
        const asrResult = await this.engine.loader.asrWorker.call<{ text: string }>(
          {
            type: 'TRANSCRIBE',
            pcm16k: copy,
            sourceLang: this.engine.settings.sourceLang,
          },
          [copy.buffer]
        );
        heard = asrResult.text;
      }
      const asrMs = Math.round(performance.now() - asrStart);

      if (!heard || !this.engine.isRunning || hasEnded())
        return;
      if (this.isDuplicateRecentPhrase(heard)) {
        this.engine.report.log('info', 'pipeline', 'Skipped duplicate phrase', { asrMs });
        return;
      }

      this.engine.report.updateTelemetry({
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
      if (err instanceof WorkerResetError || hasEnded())
        return;
      const msg = err instanceof Error ? err.message : String(err);
      this.engine.report.lastError = msg;
      this.engine.report.log('error', 'asr', msg);
      this.engine.report.emitState({ lastError: msg });
    }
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
      this.engine.settings.smartSyncPause &&
      this.engine.shouldDub() &&
      !this.engine.preparer.scheduler.isActive &&
      this.engine.speech.isSpeakingDub &&
      this.pendingTranslations.length >= 2
    ) {
      this.engine.video.controlVideo('pause');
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
    const turn = this.turn;
    this.isMtBusy = true;

    try {
      while (
        this.engine.isRunning &&
        turn === this.turn &&
        this.engine.loader.modelsReadyForRun &&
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
      if (turn === this.turn) {
        this.isMtBusy = false;
        this.syncIdleState();
      }
    }
  }

  private async translateAndSpeak(
    sourceText: string,
    startedAt = performance.now(),
    asrMs = 0,
    sourceDurationMs = 0,
    voice?: Promise<string | null>
  ): Promise<{ translatedText: string; audioBytes: number; effectiveRate: number } | null> {
    const hasEnded = this.engine.preparer.watchLine();
    if (!this.engine.speech.isSpeakingDub) {
      this.engine.report.setStatus('processing');
    }

    try {
      if (
        this.engine.settings.mtProvider === 'local' ||
        this.engine.settings.ttsProvider === 'local'
      ) {
        await this.engine.loader.mtWorker.ensure();
        if (hasEnded()) return null;
      }
      const effectiveSource: Exclude<LanguageCode, 'auto'> =
        this.engine.settings.sourceLang === 'auto'
          ? guessScriptLang(sourceText)
          : this.engine.settings.sourceLang;

      const pack = this.engine.preparer.scheduler.getPack();
      const mtStart = performance.now();
      this.engine.report.updateTelemetry({ step: 'translating', heardText: sourceText });
      const translatedText = await this.engine.translator.runTranslate(
        sourceText,
        effectiveSource,
        this.engine.settings.targetLang,
        pack ? { title: pack.title, glossary: pack.glossary } : undefined
      );
      const mtMs = Math.round(performance.now() - mtStart);

      if (!translatedText || hasEnded()) return null;

      const displayText = isPersianLanguage(this.engine.settings.targetLang)
        ? stripPersianDiacritics(translatedText)
        : translatedText;

      this.engine.report.updateTelemetry({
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
        targetLang: this.engine.settings.targetLang,
        latencyMs,
      };

      if (this.engine.activeTabId !== null) {
        void chrome.runtime.sendMessage({
          type: 'OFFSCREEN_SUBTITLE_EVENT',
          tabId: this.engine.activeTabId,
          subtitle,
        } satisfies RuntimeMessage);
      }

      let audioBytes = 0;
      let ttsMs = 0;
      let effectiveRate = this.engine.settings.dubRate;
      if (this.engine.shouldDub()) {
        this.engine.report.updateTelemetry({ step: 'speaking' });
        const ttsStart = performance.now();
        const speakerVoice = (await voice) ?? null;
        if (hasEnded()) return null;
        const synth = await this.engine.speech.runSynthesizeWav(
          translatedText,
          this.engine.settings.targetLang,
          this.engine.voices.getAvailableVoice(speakerVoice),
          this.engine.settings.dubRate,
          sourceDurationMs,
          this.engine.speech.playbackQueue.pendingCount +
            this.pendingTranslations.length +
            (this.engine.speech.isSpeakingDub ? 1 : 0)
        );
        if (hasEnded()) return null;
        effectiveRate = synth.effectiveRate;

        if (synth.wavBuffer && synth.wavBuffer.byteLength > 44) {
          audioBytes = synth.wavBuffer.byteLength;
          ttsMs = Math.round(performance.now() - ttsStart);
          if (this.engine.isRunning) {
            this.engine.speech.playbackQueue.enqueue({
              id: subtitle.id,
              wavBuffer: synth.wavBuffer,
              rate: 1.0,
              volume: this.engine.settings.dubVolume,
            });
          }
        } else if (this.engine.voices.usesSystemVoice && typeof speechSynthesis !== 'undefined') {
          const isFa = isPersianLanguage(this.engine.settings.targetLang);
          const ttsText = isFa
            ? preparePersianForTts(
                translatedText,
                this.engine.settings.targetLang === 'prs' ? 'prs' : 'fa'
              )
            : translatedText;
          await new Promise<void>((resolve) => {
            const utt = new SpeechSynthesisUtterance(ttsText);
            utt.lang =
              this.engine.settings.targetLang === 'fa'
                ? 'fa-IR'
                : this.engine.settings.targetLang === 'prs'
                  ? 'fa-AF'
                  : 'en-US';
            utt.rate = effectiveRate;
            utt.volume = Math.min(1, this.engine.settings.dubVolume);
            utt.onend = () => resolve();
            utt.onerror = () => resolve();
            speechSynthesis.speak(utt);
          });
          ttsMs = Math.round(performance.now() - ttsStart);
        }
      }

      if (hasEnded()) return null;
      this.engine.report.updateTelemetry({ lastTtsMs: ttsMs });
      this.engine.logs.recorder?.addLine({
        hearingMs: asrMs,
        translationMs: mtMs,
        voiceMs: ttsMs,
        speechMs: sourceDurationMs,
        speedUp: effectiveRate,
      });
      this.engine.logs.recorder?.addSpoken();
      this.engine.report.log('info', 'pipeline', 'Utterance completed', {
        vad: this.engine.tabSound.vadMode,
        asrMs,
        mtMs,
        ttsMs,
        rate: effectiveRate,
        totalMs: Math.round(performance.now() - startedAt),
        audioBytes,
      });

      return { translatedText, audioBytes, effectiveRate };
    } catch (err) {
      if (err instanceof WorkerResetError || hasEnded())
        return null;
      const msg = err instanceof Error ? err.message : String(err);
      this.engine.report.lastError = msg;
      this.engine.report.log('error', 'pipeline', msg);
      this.engine.report.emitState({ lastError: msg });
      return null;
    }
  }

  private syncIdleState(): void {
    if (
      this.engine.isRunning &&
      this.engine.loader.modelsReadyForRun &&
      !this.isAsrBusy &&
      !this.isMtBusy &&
      !this.engine.speech.isSpeakingDub &&
      this.pendingAudioSegments.length === 0 &&
      this.pendingTranslations.length === 0
    ) {
      this.engine.report.setStatus('listening');
      this.engine.report.updateTelemetry({ step: 'hearing' });
      if (this.engine.settings.smartSyncPause && this.engine.video.pausedVideoForSync) {
        this.engine.video.controlVideo('play');
      }
    }
  }

  async handleYoutubeCaption(_text: string): Promise<void> {
    // Legacy 2-word DOM caption scraper intentionally disabled (replaced by 45s Look-Ahead Engine)
    return;
  }
}
