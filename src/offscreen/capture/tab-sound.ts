import { SILERO_FRAME_SAMPLES, SileroVadEngine } from '../../audio/silero-vad';
import { computeRms, downsampleTo16k, VadSpeechChunker } from '../../audio/vad-chunker';
import type { Engine } from '../engine';

/** The original sound stays low between lines that follow each other this closely. */
const DUCK_GAP_MS = 4000;

/** Records the sound of the tab, finds the speech in it, and lowers the original sound during the dub. */
export class TabSound {
  private mediaStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private passThroughGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private lastPassThroughGain = -1;

  chunker = new VadSpeechChunker();
  private sileroVad = new SileroVadEngine();
  vadMode: 'silero-v5' | 'energy-rms' = 'energy-rms';
  private pcmScratch = new Float32Array(8192);
  private pcmScratchLen = 0;
  private vadFrameQueue: Float32Array[] = [];
  private isRunningVad = false;

  constructor(private readonly engine: Engine) {}

  /** Finds speech with the simple rule at first, and with the small speech model once it is loaded. */
  startSpeechDetection(sessionToken: number): void {
    this.configureChunker();
    this.pcmScratchLen = 0;
    this.vadFrameQueue = [];

    // Warm up lightweight 639 KB Silero neural VAD in background (energy RMS runs seamlessly until ready)
    void this.sileroVad
      .init(chrome.runtime.getURL('wasm/'))
      .then((ok) => {
        if (ok && sessionToken === this.engine.activeSessionToken) {
          this.sileroVad.resetState();
          this.vadMode = 'silero-v5';
          this.engine.report.log(
            'info',
            'vad',
            'Silero neural VAD v5 active (filters music & noise)'
          );
        }
      })
      .catch(() => {
        if (sessionToken === this.engine.activeSessionToken) this.vadMode = 'energy-rms';
      });
  }

  resetSpeechDetection(): void {
    this.pcmScratchLen = 0;
    this.vadFrameQueue = [];
    this.sileroVad.resetState();
    this.chunker.reset();
  }

  /** Records the tab and plays its sound on. Ends early when the session is over meanwhile. */
  async open(streamId: string, sessionToken: number): Promise<void> {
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
    this.mediaStream = stream;

    this.captureCtx = new AudioContext();
    if (this.captureCtx.state === 'suspended') {
      await this.captureCtx.resume();
      if (sessionToken !== this.engine.activeSessionToken) return;
    }
    this.engine.speech.playbackQueue.attachAudioContext(this.captureCtx);

    const source = this.captureCtx.createMediaStreamSource(this.mediaStream);
    this.passThroughGain = this.captureCtx.createGain();
    this.passThroughGain.gain.value = 1.0;
    this.lastPassThroughGain = 1;
    source.connect(this.passThroughGain);
    this.passThroughGain.connect(this.captureCtx.destination);

    const processorUrl = chrome.runtime.getURL('audio-processor.js');
    await this.captureCtx.audioWorklet.addModule(processorUrl);
    if (sessionToken !== this.engine.activeSessionToken) return;
    this.workletNode = new AudioWorkletNode(this.captureCtx, 'avadub-audio-processor');

    const inputSampleRate = this.captureCtx.sampleRate;
    this.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (!this.engine.isRunning || sessionToken !== this.engine.activeSessionToken) return;
      const pcm16k = downsampleTo16k(event.data, inputSampleRate);
      this.handleIncomingPcm16k(pcm16k, sessionToken);
    };

    source.connect(this.workletNode);
  }

  async close(): Promise<void> {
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
    try {
      await ctx?.close();
    } catch {
      // Ignore close errors
    }
  }

  configureChunker(): void {
    const { vadThreshold, minSilenceMs, maxChunkSeconds } = this.engine.settings;
    this.chunker.updateConfig({
      rmsThreshold: vadThreshold,
      minSilenceMs,
      maxChunkMs: Math.max(4000, Math.round(maxChunkSeconds * 1000)),
    });
  }

  private handleIncomingPcm16k(pcm16k: Float32Array, sessionToken: number): void {
    // Captions already tell when somebody speaks, so skip neural VAD & chunking (>90% less CPU!)
    if (this.engine.preparer.scheduler.isActive) {
      if (this.engine.voices.matchesSpeakers) this.engine.voices.director.hear(pcm16k);
      const now = Date.now();
      if (now - this.engine.report.lastLevelEmit > 150) {
        this.engine.report.emitAudioLevel(computeRms(pcm16k));
      }
      return;
    }

    if (!this.sileroVad.isReady) {
      const { rms, segment } = this.chunker.push(pcm16k);
      this.engine.report.emitAudioLevel(rms);
      this.engine.liveDub.maybeEnqueueSegment(segment);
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
    const queue = this.vadFrameQueue;

    try {
      while (
        this.engine.isRunning &&
        sessionToken === this.engine.activeSessionToken &&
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
        if (sessionToken !== this.engine.activeSessionToken || queue !== this.vadFrameQueue) {
          // Silero updates its recurrent state asynchronously. Never overlap two runs.
          this.sileroVad.resetState();
          break;
        }
        const { rms, segment } = this.chunker.push(frame, speechProb);
        this.engine.report.emitAudioLevel(rms);
        this.engine.liveDub.maybeEnqueueSegment(segment);
      }
    } finally {
      this.isRunningVad = false;
      if (this.engine.isRunning && this.vadFrameQueue.length) {
        void this.drainVadQueue(this.engine.activeSessionToken);
      }
    }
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
    if (!this.engine.shouldDub()) return 1;
    const isTalking =
      this.engine.speech.isSpeakingDub ||
      this.engine.player.waitingCues.size > 0 ||
      this.engine.preparer.scheduler.hasLineWithin(
        this.engine.video.currentVideoTimeMs,
        DUCK_GAP_MS,
        !this.engine.loader.modelsReadyForRun
      );
    if (isTalking) return this.engine.settings.originalVolume;
    if (this.engine.preparer.scheduler.isActive || !this.engine.loader.modelsReadyForRun) return 1;
    return Math.max(this.engine.settings.originalVolume, 0.55);
  }
}
