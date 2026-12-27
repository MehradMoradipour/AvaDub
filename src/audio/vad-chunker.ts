export interface VadChunkerConfig {
  sampleRate: number;
  rmsThreshold: number;
  minSpeechMs: number;
  minSilenceMs: number;
  maxChunkMs: number;
  preRollMs: number;
}

export const DEFAULT_VAD_CONFIG: VadChunkerConfig = {
  sampleRate: 16000,
  rmsThreshold: 0.015,
  minSpeechMs: 550,
  minSilenceMs: 550,
  maxChunkMs: 5500,
  preRollMs: 300,
};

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
 * Energy-based Voice Activity Detection (VAD) chunker with pre-roll buffer
 * so the first syllable of speech is never clipped.
 */
export class VadSpeechChunker {
  private config: VadChunkerConfig;
  private preRollChunks: Float32Array[] = [];
  private preRollSamples = 0;
  private speechChunks: Float32Array[] = [];
  private speechSamples = 0;
  private silenceSamples = 0;
  private inSpeech = false;

  constructor(config: Partial<VadChunkerConfig> = {}) {
    this.config = { ...DEFAULT_VAD_CONFIG, ...config };
  }

  updateConfig(patch: Partial<VadChunkerConfig>): void {
    this.config = { ...this.config, ...patch };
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
   * Pushes a 16kHz PCM frame. Returns a completed speech utterance when a pause
   * or max-duration boundary is reached, otherwise null.
   */
  push(frame: Float32Array): { rms: number; segment: Float32Array | null } {
    const rms = computeRms(frame);
    const isVoice = rms >= this.config.rmsThreshold;
    const maxPreRollSamples = Math.floor(
      (this.config.preRollMs / 1000) * this.config.sampleRate
    );
    const minSpeechSamples = Math.floor(
      (this.config.minSpeechMs / 1000) * this.config.sampleRate
    );
    const minSilenceSamples = Math.floor(
      (this.config.minSilenceMs / 1000) * this.config.sampleRate
    );
    const maxChunkSamples = Math.floor(
      (this.config.maxChunkMs / 1000) * this.config.sampleRate
    );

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
        while (this.preRollSamples > maxPreRollSamples && this.preRollChunks.length > 1) {
          const removed = this.preRollChunks.shift();
          if (removed) this.preRollSamples -= removed.length;
        }
      }
      return { rms, segment: null };
    }

    // Currently inside a speech segment
    this.speechChunks.push(copy);
    this.speechSamples += copy.length;

    if (isVoice) {
      this.silenceSamples = 0;
    } else {
      this.silenceSamples += copy.length;
    }

    const reachedPause =
      this.silenceSamples >= minSilenceSamples &&
      this.speechSamples - this.silenceSamples >= minSpeechSamples;
    const reachedMax = this.speechSamples >= maxChunkSamples;

    if (reachedPause || reachedMax) {
      const segment = this.flush();
      return { rms, segment };
    }

    return { rms, segment: null };
  }

  flush(): Float32Array | null {
    if (this.speechSamples === 0) {
      this.reset();
      return null;
    }

    const minSpeechSamples = Math.floor(
      (this.config.minSpeechMs / 1000) * this.config.sampleRate
    );
    const voiceSamples = this.speechSamples - this.silenceSamples;

    if (voiceSamples < minSpeechSamples) {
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
