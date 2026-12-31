import { CloudRequestError } from '../../engines/online/cloud-request';
import { geminiTranslateBatch } from '../../engines/online/gemini-engine';
import type { TimedSentenceCue } from '../../shared/captions/transcript';
import { mergeGlossaryTerms } from '../../shared/glossary';
import { isPersianLanguage, type LanguageCode } from '../../shared/languages';
import { stripPersianDiacritics } from '../../shared/persian/persian-g2p';
import type { Engine } from '../engine';
import { isWasmCrash } from '../models/model-memory';
import { WorkerResetError } from '../models/worker-channel';
import {
  type DubClip, LookAheadScheduler, type RenderedLookAheadCue, SAFE_BUFFER_MS,
} from './lookahead-scheduler';
import { resolveCaptionLang } from './source-language';

/** Extra clips and clips at a new speed are made for lines that start this soon. */
const CLIP_WINDOW_MS = 20000;
/** A waiting video starts when the lines of its next seconds have all likely voices. */
const FIRST_CLIPS_MS = 6000;

/** The dub of a video with captions, first half: translates and speaks the next lines in advance. */
export class LinePreparer {
  scheduler = new LookAheadScheduler({ lookAheadMs: 45000, maxCachedClips: 60 });
  private isLookAheadBusy = false;
  /** The video waits until the next lines are ready. */
  waitingForInitialBuffer = false;
  linesToWaitFor = 3;
  batchTranslations = new Map<number, string>();
  private batchShareMs = 0;
  /** Increases when lines that are being prepared no longer fit the settings. */
  preparedVersion = 0;

  constructor(private readonly engine: Engine) {}

  /** Captions or service settings can change without ending the dub. */
  watchLine(): () => boolean {
    const hasEnded = this.engine.watchSession();
    const pack = this.scheduler.getPack();
    const version = this.preparedVersion;
    return () => hasEnded() || pack !== this.scheduler.getPack() || version !== this.preparedVersion;
  }

  /** Renders the next captions, and holds the video until the first lines are ready. */
  startLookAhead(): void {
    this.engine.logs.recorder?.setSource('captions');
    if (this.engine.settings.autoPauseVideo) this.engine.player.waitForLines(3);
    void this.lookAheadLoop(this.engine.activeSessionToken);
  }

  async lookAheadLoop(sessionToken: number): Promise<void> {
    const activePack = this.scheduler.getPack();
    const isCurrent = () =>
      sessionToken === this.engine.activeSessionToken && activePack === this.scheduler.getPack();
    if (!activePack || !isCurrent() || this.isLookAheadBusy) return;
    this.isLookAheadBusy = true;

    try {
      while (
        this.engine.isRunning &&
        isCurrent() &&
        this.engine.loader.modelsReadyForRun &&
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
            this.engine.modelMemory.handleWasmCrash(
              err instanceof Error ? err.message : String(err)
            );
            break;
          }
          if (this.waitingForInitialBuffer) this.finishInitialBuffer(this.getBufferedSec());
          continue;
        }
        const nextCue = job.cue;
        const version = this.preparedVersion;

        // Release the initial pause. A later time update will resume preparation.
        if (
          this.engine.settings.mtProvider === 'gemini' &&
          Date.now() < this.engine.limits.geminiTextCooldownUntil
        ) break;

        // Batch-translate up to 5 upcoming cues in 1 single Gemini call (5x less API usage!)
        if (
          this.engine.settings.mtProvider === 'gemini' &&
          !this.batchTranslations.has(nextCue.index)
        ) {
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
                this.engine.settings.sourceLang === 'auto'
                  ? resolveCaptionLang(pack.lang)
                  : this.engine.settings.sourceLang;
              try {
                this.engine.limits.recordApiCall(
                  'gemini',
                  this.engine.settings.geminiModelId || 'gemini-2.5-flash-lite'
                );
                const batchStart = performance.now();
                const translatedLines = await geminiTranslateBatch(
                  this.engine.settings.geminiApiKey,
                  batchCues.map((c) => c.text),
                  effSrc,
                  this.engine.settings.targetLang,
                  {
                    title: pack.title,
                    glossary: mergeGlossaryTerms(
                      this.engine.settings.customGlossaryText,
                      pack.glossary
                    ),
                  },
                  this.engine.settings.geminiModelId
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
                if (version !== this.preparedVersion) continue;
                const bMsg = batchErr instanceof Error ? batchErr.message : String(batchErr);
                if (this.engine.limits.handleGeminiFailure('mt', bMsg)) break;
                // Only malformed batch output warrants another paid, single-line call.
                if (bMsg !== 'Batch response format mismatch') {
                  this.noteFailedCue(nextCue.index, batchErr);
                  break;
                }
              }
            }
          }
        }

        this.scheduler.markInFlight(nextCue.index);

        try {
          const rendered = await this.renderLookAheadCue(nextCue);
          // Another dub or video started meanwhile: this line belongs to the old one
          if (!isCurrent()) return;
          if (version !== this.preparedVersion) {
            this.scheduler.unmarkInFlight(nextCue.index);
            continue;
          }
          if (rendered) {
            this.scheduler.storeRendered(rendered);
            const bufSec = this.getBufferedSec();
            this.engine.logs.recorder?.addBufferSample(bufSec);
            if (this.waitingForInitialBuffer) {
              this.finishInitialBuffer(bufSec);
            } else if (!this.engine.video.videoPausedByUser) {
              this.engine.player.playDueCue();
              if (!this.engine.speech.isSpeakingDub && !this.waitingForInitialBuffer) {
                this.engine.report.setStatus('listening', bufSec > 0 ? `Buffered +${bufSec}s` : '');
              }
            }
          } else if (this.engine.settings.mtProvider === 'gemini' &&
              Date.now() < this.engine.limits.geminiTextCooldownUntil) {
            this.scheduler.unmarkInFlight(nextCue.index);
            break;
          } else {
            this.scheduler.markSkipped(nextCue.index);
            this.engine.logs.recorder?.addSkipped();
            this.engine.report.log('warn', 'lookahead', `Line #${nextCue.index} skipped: empty translation`);
            if (this.waitingForInitialBuffer) this.finishInitialBuffer(this.getBufferedSec());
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
            this.engine.modelMemory.handleWasmCrash(msg);
            break;
          }
          this.noteFailedCue(nextCue.index, err);
          break;
        }
      }
    } finally {
      if (isCurrent()) {
        this.isLookAheadBusy = false;
        if (this.waitingForInitialBuffer) {
          this.waitingForInitialBuffer = false;
          this.engine.video.controlVideo('play');
        }
      }
    }
  }

  /** Use the same playback clock to start a wait, prioritize work and release the pause. */
  hasInitialLines(count = this.linesToWaitFor): boolean {
    const { currentVideoTimeMs, currentPlaybackRate } = this.engine.video;
    return this.scheduler.hasInitialBufferReady(currentVideoTimeMs, count, currentPlaybackRate);
  }

  /** The next thing to prepare: a new line, or another clip of a line that starts soon. */
  private pickRenderJob():
    { cue: TimedSentenceCue } | { item: RenderedLookAheadCue; voiceId: string } | null {
    const now = this.engine.video.currentVideoTimeMs;
    const cue = this.scheduler.pickNextCueToRender(now);
    const isUrgent =
      cue &&
      (this.waitingForInitialBuffer
        ? !this.hasInitialLines()
        : cue.startMs < now + SAFE_BUFFER_MS);
    const clip =
      isUrgent || this.engine.voices.voiceProvider !== 'local'
        ? null
        : this.scheduler.pickNextClip(
            now,
            CLIP_WINDOW_MS,
            this.engine.voices.getWantedVoices(),
            this.engine.voices.getClipRate()
          );
    return clip ?? (cue ? { cue } : null);
  }

  private async renderLookAheadCue(cue: TimedSentenceCue): Promise<RenderedLookAheadCue | null> {
    const isStale = this.watchLine();
    const startedAt = performance.now();
    const pack = this.scheduler.getPack();
    const effectiveSource: Exclude<LanguageCode, 'auto'> =
      this.engine.settings.sourceLang === 'auto'
        ? resolveCaptionLang(pack?.lang)
        : this.engine.settings.sourceLang;

    const mtStart = performance.now();
    const cachedBatch = this.batchTranslations.get(cue.index);
    let batchShareMs = 0;
    let translatedText: string;
    if (cachedBatch) {
      translatedText = cachedBatch;
      batchShareMs = this.batchShareMs;
      this.batchTranslations.delete(cue.index);
    } else {
      translatedText = await this.engine.translator.runTranslate(
        cue.text,
        effectiveSource,
        this.engine.settings.targetLang,
        pack ? { title: pack.title, glossary: pack.glossary } : undefined
      );
    }
    const mtMs = Math.round(performance.now() - mtStart + batchShareMs);
    if (isStale() || !translatedText.trim()) return null;
    this.engine.logs.logTranslation(cue.startMs, cue.text, translatedText, mtMs);

    const clips: RenderedLookAheadCue['clips'] = new Map();
    let effectiveRate = this.engine.settings.dubRate;
    let ttsMs = 0;

    const [voiceId] = this.engine.voices.getWantedVoices();
    if (voiceId) {
      const ttsStart = performance.now();
      const clip = await this.makeClip({ spokenText: translatedText, cue }, voiceId);
      clips.set(voiceId, clip);
      effectiveRate = clip.effectiveRate;
      ttsMs = Math.round(performance.now() - ttsStart);
    }

    if (isStale()) return null;
    this.engine.report.updateTelemetry({ lastMtMs: mtMs, lastTtsMs: ttsMs });
    this.engine.logs.recorder?.addLine({
      translationMs: mtMs,
      voiceMs: ttsMs,
      speechMs: cue.endMs - cue.startMs,
      speedUp: effectiveRate,
    });
    const displayText = isPersianLanguage(this.engine.settings.targetLang)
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

  private async makeClip(
    { spokenText, cue }: Pick<RenderedLookAheadCue, 'spokenText' | 'cue'>,
    voiceId: string
  ): Promise<DubClip> {
    const baseRate = this.engine.voices.getClipRate();
    // With smart pause the video waits, so long lines don't have to be spoken so fast
    const maxRate = this.engine.settings.smartSyncPause ? baseRate * 1.35 : 1.4;
    const { wavBuffer, effectiveRate } = await this.engine.speech.runSynthesizeWav(
      spokenText,
      this.engine.settings.targetLang,
      voiceId,
      baseRate,
      Math.round((cue.endMs - cue.startMs) / this.engine.video.currentPlaybackRate),
      0,
      maxRate
    );
    return { wavBuffer, effectiveRate, baseRate };
  }

  /** Adds a clip to a prepared line. A voice that fails leaves the line as it is. */
  async addClip(item: RenderedLookAheadCue, voiceId: string): Promise<void> {
    const isStale = this.watchLine();
    const baseRate = this.engine.voices.getClipRate();
    const previous = item.clips.get(voiceId);
    try {
      const clip = await this.makeClip(item, voiceId);
      if (!isStale()) item.clips.set(voiceId, clip);
    } catch (err) {
      if (isStale()) return;
      const reason = err instanceof Error ? err.message : String(err);
      if (isWasmCrash(reason)) throw err;
      item.clips.set(voiceId, previous
        ? { ...previous, failedRate: baseRate }
        : { wavBuffer: null, effectiveRate: 1, baseRate });
      this.engine.report.log(
        'warn',
        'voice',
        `Line #${item.cue.index} has no clip in ${voiceId}: ${reason}`
      );
    }
  }

  /** Starts a waiting video once the next lines and their voices are ready. */
  private finishInitialBuffer(bufferedSec: number): void {
    const now = this.engine.video.currentVideoTimeMs;
    const isReady =
      this.hasInitialLines() &&
      (this.engine.voices.voiceProvider !== 'local' ||
        !this.scheduler.pickNextClip(
          now,
          FIRST_CLIPS_MS,
          this.engine.voices.getWantedVoices(),
          this.engine.voices.getClipRate()
        ));
    if (!isReady) {
      this.engine.report.setStatus('processing', `Preparing dub (+${bufferedSec}s)...`);
      return;
    }
    this.waitingForInitialBuffer = false;
    this.engine.report.setStatus('listening', `Buffered +${bufferedSec}s ahead`);
    this.engine.report.log('info', 'lookahead', 'Dub buffer ready — resuming video', {
      bufferedSec,
    });
    this.engine.video.videoTimeSeenAt = performance.now();
    this.engine.video.controlVideo('play');
    this.engine.player.playDueCue();
  }

  private getBufferedSec(): number {
    return Math.round(
      this.scheduler.getBufferedAheadMs(this.engine.video.currentVideoTimeMs) / 1000
    );
  }

  private noteFailedCue(index: number, error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error);
    const status = error instanceof CloudRequestError ? error.status : 0;
    if ([400, 401, 403, 404, 422].includes(status) || /(?:key|region) is missing/i.test(reason)) {
      this.scheduler.suspendRendering(index);
      const lastError = status ? `Caption service error (${status}). Check the key and model.` : reason;
      this.engine.report.lastError = lastError;
      this.engine.report.emitState({ lastError });
      this.engine.report.log('error', 'lookahead', lastError);
      return;
    }
    const retryAfter = error instanceof CloudRequestError ? error.retryAfterSec : undefined;
    const skipped = this.scheduler.markFailed(index, (retryAfter ?? 0) * 1000);
    if (skipped) this.engine.logs.recorder?.addSkipped();
    this.engine.report.log(
      'warn',
      'lookahead',
      `Line #${index} ${skipped ? 'skipped' : 'failed, trying once more'}: ${reason}`
    );
  }

  /** Forgets the captions, also the line of them that is being prepared. */
  dropCaptions(): void {
    this.scheduler.clear();
    this.dropLinesInWork();
  }

  dropLinesInWork(): void {
    this.batchTranslations.clear();
    this.isLookAheadBusy = false;
    this.engine.loader.mtWorker.finishLineFirst();
  }
}
