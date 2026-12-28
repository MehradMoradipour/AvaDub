const SAMPLE_RATE = 16000;
const FRAME_SAMPLES = 400; // 25 ms
const HOP_SAMPLES = 160; // 10 ms
const FFT_SIZE = 512;
const MIN_FREQUENCY = 20;
const PREEMPHASIS = 0.97;
const MEL_FLOOR = 1.192092955078125e-7;
export const MEL_BINS = 80;

const toMel = (hz: number) => 1127 * Math.log(1 + hz / 700);

/** Weights of each mel band for the FFT bins, the way Kaldi builds them. */
function buildMelFilters(): Array<{ from: number; weights: Float32Array }> {
  const lowest = toMel(MIN_FREQUENCY);
  const step = (toMel(SAMPLE_RATE / 2) - lowest) / (MEL_BINS + 1);
  return Array.from({ length: MEL_BINS }, (_, band) => {
    const left = lowest + band * step;
    const weights: number[] = [];
    let from = -1;
    for (let bin = 0; bin < FFT_SIZE / 2; bin++) {
      const mel = toMel((bin * SAMPLE_RATE) / FFT_SIZE);
      const weight = Math.min((mel - left) / step, (left + 2 * step - mel) / step);
      if (weight <= 0) continue;
      if (from < 0) from = bin;
      weights.push(weight);
    }
    return { from: Math.max(0, from), weights: Float32Array.from(weights) };
  });
}

const melFilters = buildMelFilters();
const hamming = Float64Array.from(
  { length: FRAME_SAMPLES },
  (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME_SAMPLES - 1))
);
const cosines = Float64Array.from({ length: FFT_SIZE / 2 }, (_, i) =>
  Math.cos((2 * Math.PI * i) / FFT_SIZE)
);
const sines = Float64Array.from({ length: FFT_SIZE / 2 }, (_, i) =>
  Math.sin((2 * Math.PI * i) / FFT_SIZE)
);

/** In-place radix-2 FFT. */
function fft(real: Float64Array, imag: Float64Array): void {
  for (let i = 1, j = 0; i < FFT_SIZE; i++) {
    let bit = FFT_SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }
  for (let size = 2; size <= FFT_SIZE; size *= 2) {
    const half = size / 2;
    const stride = FFT_SIZE / size;
    for (let start = 0; start < FFT_SIZE; start += size) {
      for (let k = 0; k < half; k++) {
        const cos = cosines[k * stride];
        const sin = sines[k * stride];
        const a = start + k;
        const b = a + half;
        const re = real[b] * cos + imag[b] * sin;
        const im = imag[b] * cos - real[b] * sin;
        real[b] = real[a] - re;
        imag[b] = imag[a] - im;
        real[a] += re;
        imag[a] += im;
      }
    }
  }
}

/**
 * Log-mel features of 16 kHz speech for the speaker model, `frames` rows of 80 bands.
 * The average of each band is removed, so the volume of the video does not matter.
 */
export function computeSpeakerFeatures(pcm16k: Float32Array): {
  data: Float32Array;
  frames: number;
} {
  const frames = Math.max(0, 1 + Math.floor((pcm16k.length - FRAME_SAMPLES) / HOP_SAMPLES));
  const data = new Float32Array(frames * MEL_BINS);
  const real = new Float64Array(FFT_SIZE);
  const imag = new Float64Array(FFT_SIZE);

  for (let frame = 0; frame < frames; frame++) {
    const start = frame * HOP_SAMPLES;
    let mean = 0;
    for (let i = 0; i < FRAME_SAMPLES; i++) mean += pcm16k[start + i];
    mean /= FRAME_SAMPLES;

    real.fill(0);
    imag.fill(0);
    let previous = pcm16k[start] - mean;
    for (let i = 0; i < FRAME_SAMPLES; i++) {
      const sample = pcm16k[start + i] - mean;
      // Kaldi models expect 16-bit sample values
      real[i] = (sample - PREEMPHASIS * previous) * hamming[i] * 32768;
      previous = sample;
    }
    fft(real, imag);

    for (let band = 0; band < MEL_BINS; band++) {
      const { from, weights } = melFilters[band];
      let energy = 0;
      for (let i = 0; i < weights.length; i++) {
        const bin = from + i;
        energy += weights[i] * (real[bin] * real[bin] + imag[bin] * imag[bin]);
      }
      data[frame * MEL_BINS + band] = Math.log(Math.max(MEL_FLOOR, energy));
    }
  }

  for (let band = 0; band < MEL_BINS; band++) {
    let mean = 0;
    for (let frame = 0; frame < frames; frame++) mean += data[frame * MEL_BINS + band];
    mean /= Math.max(1, frames);
    for (let frame = 0; frame < frames; frame++) data[frame * MEL_BINS + band] -= mean;
  }
  return { data, frames };
}
