import { describe, expect, it } from 'vitest';
import {
  computeAutoFitRate,
  computeRms,
  downsampleTo16k,
  VadSpeechChunker,
} from '../src/audio/vad-chunker';

function toneFrame(length: number, amplitude: number): Float32Array {
  const arr = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    arr[i] = Math.sin((i / length) * Math.PI * 8) * amplitude;
  }
  return arr;
}

describe('VAD audio chunker and 16kHz resampler', () => {
  it('computes accurate RMS energy', () => {
    expect(computeRms(new Float32Array(0))).toBe(0);
    expect(computeRms(new Float32Array(100))).toBe(0);
    expect(computeRms(new Float32Array(100).fill(0.5))).toBeCloseTo(0.5, 5);
  });

  it('downsamples 48kHz audio to 16kHz (3:1 ratio)', () => {
    const input = new Float32Array(4800).fill(0.25);
    const out = downsampleTo16k(input, 48000);
    expect(out.length).toBe(1600);
    expect(out[0]).toBeCloseTo(0.25, 5);
  });

  it('emits a speech segment with pre-roll after a natural silence pause', () => {
    const chunker = new VadSpeechChunker({
      sampleRate: 16000,
      rmsThreshold: 0.02,
      minSpeechMs: 300,
      minSilenceMs: 200,
      maxChunkMs: 4000,
      preRollMs: 100,
    });

    const silence = new Float32Array(1600); // 100ms
    const speech = toneFrame(1600, 0.25); // 100ms

    // Pre-roll silence
    expect(chunker.push(silence).segment).toBeNull();

    // 400ms of speech
    for (let i = 0; i < 4; i++) {
      expect(chunker.push(speech).segment).toBeNull();
    }

    // 100ms pause (not enough yet)
    expect(chunker.push(silence).segment).toBeNull();

    // 200ms pause triggers emission with pre-roll included
    const emitted = chunker.push(silence).segment;
    expect(emitted).not.toBeNull();
    // 100ms pre-roll + 400ms speech + 200ms trailing silence = 700ms = 11200 samples
    expect(emitted!.length).toBe(11200);
  });

  it('forces emission when continuous speech hits maxChunkMs', () => {
    const chunker = new VadSpeechChunker({
      sampleRate: 16000,
      rmsThreshold: 0.02,
      minSpeechMs: 200,
      minSilenceMs: 500,
      maxChunkMs: 1000,
      preRollMs: 0,
    });

    const speech = toneFrame(3200, 0.3); // 200ms
    let emitted: Float32Array | null = null;
    for (let i = 0; i < 5; i++) {
      const res = chunker.push(speech);
      if (res.segment) emitted = res.segment;
    }
    expect(emitted).not.toBeNull();
    expect(emitted!.length).toBe(16000);
  });

  it('ignores short transient clicks below minSpeechMs', () => {
    const chunker = new VadSpeechChunker({
      sampleRate: 16000,
      rmsThreshold: 0.02,
      minSpeechMs: 400,
      minSilenceMs: 200,
      maxChunkMs: 3000,
      preRollMs: 0,
    });

    chunker.push(toneFrame(1600, 0.4)); // 100ms click
    expect(chunker.flush()).toBeNull();
  });

  it('ignores loud background music when Silero neural speechProb is low', () => {
    const chunker = new VadSpeechChunker({
      sampleRate: 16000,
      rmsThreshold: 0.015,
      speechProbStart: 0.48,
      speechProbEnd: 0.30,
      minSpeechMs: 200,
      minSilenceMs: 200,
      maxChunkMs: 2000,
      preRollMs: 0,
    });

    const loudMusic = toneFrame(1600, 0.5);
    for (let i = 0; i < 6; i++) {
      const res = chunker.push(loudMusic, 0.08);
      expect(res.isVoice).toBe(false);
      expect(res.segment).toBeNull();
    }
    expect(chunker.flush()).toBeNull();
  });

  it('cuts cleanly at a micro-pause once past softMaxChunkMs', () => {
    const chunker = new VadSpeechChunker({
      sampleRate: 16000,
      speechProbStart: 0.48,
      speechProbEnd: 0.30,
      minSpeechMs: 200,
      minSilenceMs: 500,
      softMaxChunkMs: 600,
      microPauseMs: 100,
      maxChunkMs: 2000,
      preRollMs: 0,
    });

    const frame = toneFrame(1600, 0.25); // 100ms
    for (let i = 0; i < 6; i++) {
      expect(chunker.push(frame, 0.9).segment).toBeNull();
    }
    // Single 100ms micro-pause triggers clean clause cut without waiting 500ms
    const cut = chunker.push(new Float32Array(1600), 0.1).segment;
    expect(cut).not.toBeNull();
    expect(cut!.length).toBe(11200); // 700ms
  });

  it('auto-fits Piper speaking rate smoothly when Persian dub exceeds English window', () => {
    // Short Persian (20 phonemes ~ 1.5s) in a 3.0s window -> keeps baseRate 1.0
    expect(
      computeAutoFitRate({
        baseRate: 1.0,
        sourceDurationMs: 3000,
        phonemeCount: 20,
        avgPhonemesPerSec: 13.5,
        queueDepth: 0,
      })
    ).toBe(1.0);

    // Long Persian (60 phonemes ~ 4.4s) in a 3.0s window -> speeds up cleanly, capped at 1.3
    const boosted = computeAutoFitRate({
      baseRate: 1.0,
      sourceDurationMs: 3000,
      phonemeCount: 60,
      avgPhonemesPerSec: 13.5,
      queueDepth: 0,
    });
    expect(boosted).toBeGreaterThan(1.15);
    expect(boosted).toBeLessThanOrEqual(1.3);
  });
});
