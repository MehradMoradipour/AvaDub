import type { TimedSentenceCue, VideoContextPack } from '../../shared/captions/transcript';
import type { RuntimeMessage, VideoSyncPayload } from '../../shared/messages';
import { getVoicePool, pickSubstitute } from '../../shared/models/speaker-voices';
import { STATUS_DETAIL } from '../../shared/status-text';
import type { DeviceMemory, SubtitlePayload } from '../../shared/types';
import type { Engine } from '../engine';
import { DECIDE_MS, type HeardLine } from '../voices/voice-director';
import { type RenderedLookAheadCue } from './lookahead-scheduler';
import { resolveCaptionLang } from './source-language';

/** How far the dub may run into the next line before the video waits for it. */
const MAX_OVERLAP_MS = 1200;
/** After the person starts a waiting video again, it does not wait for this long. */
const NO_HOLD_MS = 15000;
/** An online voice may take this long before another prepared voice speaks the line. */
const ONLINE_CLIP_WAIT_MS = 2500;

/** The dub of a video with captions, second half: speaks every line on time, or lets the video wait. */
export class LinePlayer {
  /** The video waits until the dub has finished the last line. */
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  noHoldBeforeMs = 0;
  /** Lines wait for each other here while the app listens who speaks. */
  private lineTurn: Promise<void> = Promise.resolve();
  /** Increases when the lines that still wait must not be spoken any more. */
  private lineToken = 0;
  waitingCues = new Set<number>();

  constructor(private readonly engine: Engine) {}

  handleVideoTranscript(pack: VideoContextPack): void {
    if (!this.engine.isRunning) return;
    // Respect explicit user choice: if user selected Live Audio mode, ignore SRT transcript!
    if (this.engine.settings.translationSourceMode === 'live-audio') return;
    const { scheduler } = this.engine.preparer;
    const prev = scheduler.getPack();
    const change = scheduler.updatePack(pack, this.engine.video.currentVideoTimeMs);
    if (change === 'same') return;

    if (!prev) {
      // A late transcript can take over from a live dub on the same tab.
      this.engine.liveDub.reset();
      if (this.engine.loader.modelsReadyForRun && !this.engine.loader.isDownloading) {
        this.engine.loader.releaseAsrForCaptions();
      }
    }
    if (change === 'replace') this.silence();
    this.engine.logs.recorder?.addLate(scheduler.takeMissedCount());
    this.engine.logs.beginTranslationLog(pack);
    this.engine.preparer.dropLinesInWork();
    this.engine.report.log('info', 'lookahead', 'YouTube full-sentence transcript loaded', {
      cues: pack.cues.length,
      glossaryTerms: pack.glossary.length,
    });
    this.engine.tabSound.applyDuckingVolume();

    if (this.engine.loader.modelsReadyForRun) {
      if (change === 'refresh') void this.engine.preparer.lookAheadLoop(this.engine.activeSessionToken);
      else this.engine.preparer.startLookAhead();
    }
  }

  handleVideoSync(sync: VideoSyncPayload, memory: DeviceMemory | null = null): void {
    if (!this.engine.isRunning) return;
    const prevTime = this.engine.video.currentVideoTimeMs;
    this.engine.video.currentVideoTimeMs = sync.currentTimeMs;
    this.engine.video.videoTimeSeenAt = performance.now();
    this.engine.video.currentPlaybackRate = Math.max(0.5, Math.min(2.5, sync.playbackRate || 1.0));
    this.engine.speech.playbackQueue.setCaptionRate(
      this.engine.settings.dubRate * this.engine.video.currentPlaybackRate
    );
    this.engine.video.videoPausedByUser = sync.paused;
    this.engine.tabSound.applyDuckingVolume();

    if (sync.event === 'navigate') {
      this.engine.liveDub.reset();
      this.dropWaitingLines();
      this.engine.speech.playbackQueue.clear();
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
      this.engine.preparer.dropCaptions();
      this.engine.voices.director.reset();
      this.engine.voices.emitSpeakers();
      this.engine.preparer.waitingForInitialBuffer = false;
      this.engine.video.pausedVideoForSync = false;
      this.noHoldBeforeMs = 0;
      this.engine.report.log('info', 'video', 'Detected next video navigation — reset buffer');
      this.engine.modelMemory.memory = memory;
      const limited = this.engine.modelMemory.limitToMemory(this.engine.settings);
      if (limited !== this.engine.settings) {
        this.engine.settings = limited;
        this.engine.loader.modelsReadyForRun = false;
      }
      if (this.engine.settings.translationSourceMode !== 'live-audio') {
        this.engine.session.captionsPending = true;
        this.engine.session.prepareSourceInBackground(this.engine.loader.modelsReadyForRun);
      }
      return;
    }

    if (sync.event === 'pause') {
      if (!this.engine.preparer.scheduler.isActive) this.engine.liveDub.reset();
      this.engine.preparer.waitingForInitialBuffer = false;
      this.engine.video.pausedVideoForSync = false;
      this.dropWaitingLines();
      this.engine.speech.playbackQueue.clear();
      this.engine.voices.director.forgetSound();
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
      this.engine.report.setStatus('listening', STATUS_DETAIL.paused);
      return;
    }

    if (sync.event === 'play' && this.engine.video.pausedVideoForSync) {
      // The person started the video while it waited for the dub
      this.engine.video.pausedVideoForSync = false;
      this.engine.preparer.waitingForInitialBuffer = false;
      this.stopHold();
      this.noHoldBeforeMs = sync.currentTimeMs + NO_HOLD_MS;
    }

    if (sync.event === 'seeked' || Math.abs(sync.currentTimeMs - prevTime) > 2500) {
      if (sync.event === 'seeked' && !this.engine.preparer.scheduler.isActive) {
        this.engine.liveDub.reset();
      }
      this.silence();
      this.engine.voices.director.forgetSound();
      this.engine.preparer.scheduler.handleSeek(sync.currentTimeMs);
      this.noHoldBeforeMs = 0;
    }

    if (!sync.paused && this.engine.preparer.scheduler.isActive) {
      this.playDueCue();
      void this.engine.preparer.lookAheadLoop(this.engine.activeSessionToken);
    }
  }

  /** Speaks the line that starts now, or lets the video wait when the dub is behind. */
  playDueCue(): void {
    if (
      this.engine.video.videoPausedByUser ||
      this.engine.preparer.waitingForInitialBuffer ||
      this.holdTimer !== null
    )
      return;
    const cue = this.engine.preparer.scheduler.findDueCue(this.engine.video.currentVideoTimeMs);
    // The video does not wait for a model that still loads, but prepared lines are spoken
    if (
      !cue ||
      (!this.engine.loader.modelsReadyForRun && !this.engine.preparer.scheduler.isReady(cue))
    )
      return;
    if (this.holdVideoFor(cue)) return;
    const due = this.engine.preparer.scheduler.popDueCue(this.engine.video.currentVideoTimeMs);
    if (due) this.playRenderedLookAheadCue(due);
  }

  private holdVideoFor(cue: TimedSentenceCue): boolean {
    if (
      !this.engine.settings.smartSyncPause ||
      !this.engine.shouldDub() ||
      this.engine.video.currentVideoTimeMs < this.noHoldBeforeMs ||
      this.engine.preparer.scheduler.waitingToRetry ||
      Date.now() < this.engine.limits.geminiTextCooldownUntil
    ) {
      return false;
    }
    if (!this.engine.preparer.scheduler.isReady(cue)) {
      this.waitForLines(2);
      return this.engine.preparer.waitingForInitialBuffer;
    }
    // While the app listens who speaks, the last line may finish
    const freeMs =
      this.engine.voices.matchesSpeakers &&
      this.engine.voices.director.mustListenFirst(this.toHeardLine(cue))
        ? DECIDE_MS
        : 0;
    const behindMs = this.engine.speech.playbackQueue.remainingMs - freeMs;
    if (behindMs <= MAX_OVERLAP_MS) return false;
    this.engine.video.controlVideo('pause');
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      this.engine.video.videoTimeSeenAt = performance.now();
      this.engine.video.controlVideo('play');
      this.playDueCue();
    }, behindMs);
    return true;
  }

  private stopHold(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
  }

  /** Holds the video until the next lines are ready. */
  waitForLines(count: number): void {
    // The first timeupdate can report a stopped player even though Start owns the
    // loading pause. An explicit pause event above gives that control back.
    const { videoPausedByUser, pausedVideoForSync } = this.engine.video;
    if (videoPausedByUser && !pausedVideoForSync) return;
    if (this.engine.video.currentVideoTimeMs < this.noHoldBeforeMs) return;
    if (this.engine.preparer.hasInitialLines(count)) return;
    this.engine.preparer.waitingForInitialBuffer = true;
    this.engine.preparer.linesToWaitFor = count;
    this.engine.video.controlVideo('pause');
    this.engine.report.setStatus('processing', STATUS_DETAIL.preparing);
    void this.engine.preparer.lookAheadLoop(this.engine.activeSessionToken);
  }

  /** When the line starts and ends, on the clock of the captured sound. */
  private toHeardLine({ startMs, endMs, newSpeaker }: TimedSentenceCue): HeardLine {
    const toClock = (videoMs: number) =>
      this.engine.video.videoTimeSeenAt +
      (videoMs - this.engine.video.currentVideoTimeMs) / this.engine.video.currentPlaybackRate;
    return { startMs: toClock(startMs), endMs: toClock(endMs), newSpeaker };
  }

  private playRenderedLookAheadCue(item: RenderedLookAheadCue): void {
    this.engine.logs.recorder?.addSpoken();
    const pack = this.engine.preparer.scheduler.getPack();
    const subtitle: SubtitlePayload = {
      id: `la-${item.cue.index}-${Date.now()}`,
      timestamp: Date.now(),
      sourceText: item.cue.text,
      translatedText: item.translatedText,
      sourceLang:
        this.engine.settings.sourceLang === 'auto'
          ? resolveCaptionLang(pack?.lang)
          : this.engine.settings.sourceLang,
      targetLang: this.engine.settings.targetLang,
      latencyMs: 0, // Pre-rendered ahead of playhead -> 0ms live lag!
    };

    this.engine.report.updateTelemetry({
      heardText: item.cue.text,
      translatedText: item.translatedText,
      step: this.engine.shouldDub() ? 'speaking' : 'hearing',
    });

    if (this.engine.activeTabId !== null) {
      void chrome.runtime.sendMessage({
        type: 'OFFSCREEN_SUBTITLE_EVENT',
        tabId: this.engine.activeTabId,
        subtitle,
      } satisfies RuntimeMessage);
    }

    if (this.engine.shouldDub() && !this.engine.video.videoPausedByUser) this.speakLine(item);
  }

  /** Listens who speaks if that is not clear yet, then plays the line in that voice. */
  private speakLine(item: RenderedLookAheadCue): void {
    const token = this.lineToken;
    const isDropped = () => token !== this.lineToken;
    const line = this.toHeardLine(item.cue);
    this.waitingCues.add(item.cue.index);
    this.engine.tabSound.applyDuckingVolume();
    this.lineTurn = this.lineTurn
      .then(async () => {
        if (isDropped()) return;
        let voiceId: string | null = null;
        if (this.engine.voices.matchesSpeakers) {
          voiceId = this.engine.voices.director.mustListenFirst(line)
            ? await this.engine.voices.director.chooseVoice(line)
            : this.engine.voices.director.currentVoiceId;
          if (isDropped()) return;
        }
        await this.playLine(item, voiceId ?? this.engine.voices.getFixedVoice(), isDropped);
        if (isDropped()) return;
        this.waitingCues.delete(item.cue.index);
        if (this.engine.voices.matchesSpeakers) {
          await this.engine.voices.director.learn(line);
          if (!isDropped()) this.engine.voices.emitSpeakers();
        }
      })
      .catch((err: unknown) => {
        if (isDropped()) return;
        this.waitingCues.delete(item.cue.index);
        this.engine.report.log('warn', 'voice', err instanceof Error ? err.message : String(err));
      });
  }

  private async playLine(
    item: RenderedLookAheadCue,
    voiceId: string,
    isDropped: () => boolean
  ): Promise<void> {
    if (this.engine.voices.usesSystemVoice) {
      this.engine.speech.speakWithSystemVoice(item.translatedText);
      return;
    }
    const isSpoken = (id: string) => (item.clips.get(id)?.wavBuffer?.byteLength ?? 0) > 44;
    if (!isSpoken(voiceId) && this.engine.voices.voiceProvider !== 'local') {
      await Promise.race([
        this.engine.preparer.addClip(item, voiceId),
        new Promise((resolve) => setTimeout(resolve, ONLINE_CLIP_WAIT_MS)),
      ]);
      if (isDropped()) return;
    }
    const pool = getVoicePool(this.engine.settings, this.engine.voices.voiceProvider);
    const spoken = isSpoken(voiceId)
      ? voiceId
      : pickSubstitute(pool, voiceId, [...item.clips.keys()].filter(isSpoken));
    if (spoken !== voiceId) {
      this.engine.report.log(
        'info',
        'voice',
        `Line #${item.cue.index} was not ready in ${voiceId}`
      );
    }
    const clip = spoken ? item.clips.get(spoken) : null;
    if (!clip?.wavBuffer) return;
    // PlaybackQueue copies safely via slice(0) so cached ArrayBuffer stays reusable on rewind
    this.engine.speech.playbackQueue.enqueue({
      id: `la-${item.cue.index}`,
      wavBuffer: clip.wavBuffer,
      rate: { renderedAt: clip.baseRate },
      volume: this.engine.settings.dubVolume,
    });
  }

  /** Lines that wait for their voice are not spoken after a jump, a pause or a stop. */
  dropWaitingLines(): void {
    this.lineToken += 1;
    this.waitingCues.clear();
    this.lineTurn = Promise.resolve();
    this.stopHold();
  }

  /** Stops the voice at once. A video that waited for its end goes on. */
  silence(): void {
    const wasHeld = this.holdTimer !== null;
    this.dropWaitingLines();
    this.engine.speech.playbackQueue.clear();
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    if (wasHeld) this.engine.video.controlVideo('play');
  }
}
