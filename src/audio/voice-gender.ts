import type { SpeakerGender } from '../shared/types';
import { computeRms } from './vad-chunker';

export interface GenderDetectionResult {
  gender: SpeakerGender;
  f0Hz: number;
  confidence: number;
}

/**
 * Estimates speaker vocal gender ('male' | 'female' | 'unknown') from 16 kHz mono speech
 * using frame-wise normalized autocorrelation fundamental-frequency (F0) estimation.
 * Runs in <1 ms on CPU with zero external models.
 *
 * Typical adult speech fundamental frequencies:
 *   - Male:   80 Hz – 152 Hz
 *   - Female: 168 Hz – 280 Hz
 *   - 152–168 Hz is kept as an ambiguous hysteresis zone ('unknown') to avoid flickering.
 */
export function detectSpeakerGender(
  pcm: Float32Array,
  sampleRate = 16000
): GenderDetectionResult {
  const frameSize = Math.round(sampleRate * 0.04); // 40 ms window (640 samples @ 16k)
  const hopSize = Math.round(sampleRate * 0.02); // 20 ms hop
  if (pcm.length < frameSize) {
    return { gender: 'unknown', f0Hz: 0, confidence: 0 };
  }

  const minLag = Math.max(20, Math.floor(sampleRate / 300)); // ~300 Hz max F0
  const maxLag = Math.min(frameSize - 1, Math.ceil(sampleRate / 75)); // ~75 Hz min F0

  // Relative to the whole piece, so a video with low volume works too
  const minRms = Math.max(0.001, computeRms(pcm) * 0.6);
  const pitches: number[] = [];
  const confidences: number[] = [];

  // Sample up to 35 frames evenly across the speech utterance for <1 ms runtime
  const totalFrames = Math.floor((pcm.length - frameSize) / hopSize) + 1;
  const stepFrames = Math.max(1, Math.floor(totalFrames / 35));

  // Reusable scratch buffers eliminate 35 Float32Array allocations and ~50k mean subtractions
  const centered = new Float32Array(frameSize);
  const corrs = new Float32Array(maxLag + 1);

  for (let f = 0; f < totalFrames; f += stepFrames) {
    const start = f * hopSize;
    let mean = 0;
    for (let i = 0; i < frameSize; i++) mean += pcm[start + i];
    mean /= frameSize;

    let energy = 0;
    for (let i = 0; i < frameSize; i++) {
      const v = pcm[start + i] - mean;
      centered[i] = v;
      energy += v * v;
    }
    const rms = Math.sqrt(energy / frameSize);
    if (rms < minRms) continue;

    corrs.fill(0);
    let globalMaxCorr = 0;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let sum = 0;
      let normA = 0;
      let normB = 0;
      const limit = frameSize - lag;
      for (let i = 0; i < limit; i++) {
        const a = centered[i];
        const b = centered[i + lag];
        sum += a * b;
        normA += a * a;
        normB += b * b;
      }
      const denom = Math.sqrt(normA * normB);
      if (denom <= 1e-8) continue;
      const corr = sum / denom;
      corrs[lag] = corr;
      if (corr > globalMaxCorr) {
        globalMaxCorr = corr;
      }
    }

    // Pick the FIRST strong local peak (prevents octave-halving errors on female voices)
    let bestLag = -1;
    let bestCorr = 0;
    const peakThreshold = Math.max(0.55, globalMaxCorr * 0.9);
    for (let lag = minLag + 1; lag < maxLag; lag++) {
      const c = corrs[lag];
      if (c >= peakThreshold && c >= corrs[lag - 1] && c >= corrs[lag + 1]) {
        bestLag = lag;
        bestCorr = c;
        break;
      }
    }

    // Voiced speech frames have strong periodic autocorrelation (>= 0.55)
    if (bestLag > 0 && bestCorr >= 0.55) {
      const f0 = sampleRate / bestLag;
      if (f0 >= 75 && f0 <= 300) {
        pitches.push(f0);
        confidences.push(bestCorr);
      }
    }
  }

  if (pitches.length < 3) {
    return { gender: 'unknown', f0Hz: 0, confidence: 0 };
  }

  pitches.sort((a, b) => a - b);
  const medianF0 = pitches[Math.floor(pitches.length / 2)];
  const avgConf = confidences.reduce((a, b) => a + b, 0) / confidences.length;

  if (medianF0 <= 152) {
    return { gender: 'male', f0Hz: Math.round(medianF0), confidence: Number(avgConf.toFixed(2)) };
  }
  if (medianF0 >= 168) {
    return { gender: 'female', f0Hz: Math.round(medianF0), confidence: Number(avgConf.toFixed(2)) };
  }
  return { gender: 'unknown', f0Hz: Math.round(medianF0), confidence: Number(avgConf.toFixed(2)) };
}
