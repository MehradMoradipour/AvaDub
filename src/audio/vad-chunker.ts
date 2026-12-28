export interface VadChunkerConfig {
  sampleRate: number;
  rmsThreshold: number;
  speechProbStart: number;
  speechProbEnd: number;
  minSpeechMs: number;
  minSilenceMs: number;
  softMaxChunkMs: number;
  microPauseMs: number;
  maxChunkMs: number;
  preRollMs: number;
}

export const DEFAULT_VAD_CONFIG: VadChunkerConfig = {
  sampleRate: 16000,
  rmsThreshold: 0.015,
  speechProbStart: 0.48,
  speechProbEnd: 0.30,
  minSpeechMs: 550,
  minSilenceMs: 520,
  softMaxChunkMs: 3800,
  microPauseMs: 160,
  maxChunkMs: 6200,
  preRollMs: 300,
};

export interface AutoFitRateParams {
  baseRate: number;
  sourceDurationMs: number;
  phonemeCount: number;
  avgPhonemesPerSec?: number;
  queueDepth?: number;
  maxRate?: number;
}

/**
 * Computes a pitch-preserving Piper speaking rate (via length_scale) so longer
 * Persian translations stay naturally synchronized with the video without constant pausing.
 */
export function computeAutoFitRate(params: AutoFitRateParams): number {
  const baseRate = Math.max(0.75, Math.min(1.5, params.baseRate || 1.0));
  const maxRate = Math.max(baseRate, Math.min(1.45, params.maxRate ?? Math.min(1.35, baseRate * 1.3)));
  const avgPps = Math.max(6, params.avgPhonemesPerSec ?? 13.5);
  const queueDepth = Math.max(0, params.queueDepth ?? 0);

  if (params.phonemeCount <= 0 || params.sourceDurationMs <= 0) {
    return baseRate;
  }

  // Estimated duration at baseRate
  const estimatedMs = ((params.phonemeCount / avgPps) * 1000) / baseRate;
  // Allow slight breathing room; tighten budget when items are already queued
  const targetWindowMs = Math.max(
    900,
    params.sourceDurationMs * (queueDepth > 0 ? 0.82 : 0.96)
  );

  let neededRate = baseRate;
  if (estimatedMs > targetWindowMs) {
    neededRate = baseRate * (estimatedMs / targetWindowMs);
  }
  if (queueDepth > 0) {
    neededRate = Math.max(neededRate, baseRate * (1 + Math.min(0.18, queueDepth * 0.09)));
  }

  const clamped = Math.max(baseRate, Math.min(maxRate, neededRate));
  return Math.round(clamped * 100) / 100;
}

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Downsamples mono PCM audio from any browser sample rate (e.g. 48kHz / 44.1kHz) to 16kHz.
 */
export function downsampleTo16k(
  input: Float32Array,
  inputSampleRate: number
): Float32Array {
  const targetRate = 16000;
  if (inputSampleRate === targetRate || input.length === 0) {
    return input;
  }

  const ratio = inputSampleRate / targetRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    if (end <= start) {
      output[i] = input[Math.min(start, input.length - 1)];
      continue;
    }
    let acc = 0;
    for (let j = start; j < end; j++) {
      acc += input[j];
    }
    output[i] = acc / (end - start);
  }

  return output;
}

/**
 * Hybrid Neural + Energy Voice Activity Detection (VAD) chunker:
 * - Accepts optional Silero VAD neural speech probability (with start/end hysteresis)
 *   and falls back seamlessly to RMS energy when neural VAD isn't available.
 * - Uses pre-roll so word onsets are never clipped.
 * - Uses soft-max clause-boundary cutting (brief micro-pause between softMaxChunkMs
 *   and maxChunkMs) to avoid slicing sentences mid-word.
 */
export class VadSpeechChunker {
  private config: VadChunkerConfig;
  private preRollChunks: Float32Array[] = [];
  private preRollSamples = 0;
  private speechChunks: Float32Array[] = [];
  private speechSamples = 0;
  private silenceSamples = 0;
  private inSpeech = false;
  private maxPreRollSamples = 0;
  private minSpeechSamples = 0;
  private minSilenceSamples = 0;
  private softMaxSamples = 0;
  private microPauseSamples = 0;
  private maxChunkSamples = 0;

  constructor(config: Partial<VadChunkerConfig> = {}) {
    this.config = { ...DEFAULT_VAD_CONFIG, ...config };
    this.recomputeSampleThresholds();
  }

  private recomputeSampleThresholds(): void {
    const sr = this.config.sampleRate;
    this.maxPreRollSamples = Math.floor((this.config.preRollMs / 1000) * sr);
    this.minSpeechSamples = Math.floor((this.config.minSpeechMs / 1000) * sr);
    this.minSilenceSamples = Math.floor((this.config.minSilenceMs / 1000) * sr);
    this.softMaxSamples = Math.floor((this.config.softMaxChunkMs / 1000) * sr);
    this.microPauseSamples = Math.floor((this.config.microPauseMs / 1000) * sr);
    this.maxChunkSamples = Math.floor((this.config.maxChunkMs / 1000) * sr);
  }

  updateConfig(patch: Partial<VadChunkerConfig>): void {
    this.config = { ...this.config, ...patch };
    if (this.config.softMaxChunkMs >= this.config.maxChunkMs) {
      this.config.softMaxChunkMs = Math.max(
        1800,
        Math.round(this.config.maxChunkMs * 0.72)
      );
    }
    this.recomputeSampleThresholds();
  }

  reset(): void {
    this.preRollChunks = [];
    this.preRollSamples = 0;
    this.speechChunks = [];
    this.speechSamples = 0;
    this.silenceSamples = 0;
    this.inSpeech = false;
  }

  /**
   * Pushes a 16kHz PCM frame with optional neural speech probability [0..1].
   * Returns a completed speech utterance when a pause, clause micro-pause,
   * or hard max-duration boundary is reached, otherwise null.
   */
  push(
    frame: Float32Array,
    speechProb?: number
  ): { rms: number; isVoice: boolean; speechProb?: number; segment: Float32Array | null } {
    const rms = computeRms(frame);
    const isVoice =
      typeof speechProb === 'number'
        ? this.inSpeech
          ? speechProb >= this.config.speechProbEnd
          : speechProb >= this.config.speechProbStart
        : rms >= this.config.rmsThreshold;

    const copy = new Float32Array(frame);

    if (!this.inSpeech) {
      if (isVoice) {
        this.inSpeech = true;
        this.silenceSamples = 0;
        // Prepend pre-roll so word onset isn't cut off
        this.speechChunks = [...this.preRollChunks, copy];
        this.speechSamples = this.preRollSamples + copy.length;
        this.preRollChunks = [];
        this.preRollSamples = 0;
      } else {
        this.preRollChunks.push(copy);
        this.preRollSamples += copy.length;
        while (this.preRollSamples > this.maxPreRollSamples && this.preRollChunks.length > 1) {
          const removed = this.preRollChunks.shift();
          if (removed) this.preRollSamples -= removed.length;
        }
      }
      return { rms, isVoice, speechProb, segment: null };
    }

    // Currently inside a speech segment
    this.speechChunks.push(copy);
    this.speechSamples += copy.length;

    if (isVoice) {
      this.silenceSamples = 0;
    } else {
      this.silenceSamples += copy.length;
    }

    const activeSpeechSamples = this.speechSamples - this.silenceSamples;
    const reachedPause =
      this.silenceSamples >= this.minSilenceSamples &&
      activeSpeechSamples >= this.minSpeechSamples;
    const reachedClauseBreak =
      this.speechSamples >= this.softMaxSamples &&
      this.silenceSamples >= this.microPauseSamples &&
      activeSpeechSamples >= this.minSpeechSamples;
    const reachedMax = this.speechSamples >= this.maxChunkSamples;

    if (reachedPause || reachedClauseBreak || reachedMax) {
      const segment = this.flush();
      return { rms, isVoice, speechProb, segment };
    }

    return { rms, isVoice, speechProb, segment: null };
  }

  flush(): Float32Array | null {
    const activeSpeechSamples = this.speechSamples - this.silenceSamples;
    if (this.speechSamples === 0 || activeSpeechSamples < this.minSpeechSamples) {
      this.reset();
      return null;
    }

    const merged = new Float32Array(this.speechSamples);
    let offset = 0;
    for (const chunk of this.speechChunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }

    this.reset();
    return merged;
  }
}
