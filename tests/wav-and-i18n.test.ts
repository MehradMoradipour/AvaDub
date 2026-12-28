import { describe, expect, it } from 'vitest';
import { wrapPcm16ToWav } from '../src/engines/gemini-engine';
import { pcmToWavBuffer } from '../src/engines/local-tts';
import { getDirection, getTranslations, I18N } from '../src/shared/i18n';
import { TIER_LIST } from '../src/shared/tiers';

describe('WAV encoder and FA/EN i18n integrity', () => {
  it('writes a valid RIFF/WAVE 16-bit PCM header and payload', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = pcmToWavBuffer(samples, 22050);
    const view = new DataView(wav);

    const ascii = (offset: number, len: number) =>
      String.fromCharCode(
        ...Array.from({ length: len }, (_, i) => view.getUint8(offset + i))
      );

    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint32(24, true)).toBe(22050);
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
    expect(wav.byteLength).toBe(44 + samples.length * 2);

    const gWav = wrapPcm16ToWav(new Uint8Array(480), 24000);
    const gView = new DataView(gWav);
    expect(gView.getUint32(24, true)).toBe(24000);
    expect(gView.getUint32(40, true)).toBe(480);
    expect(gWav.byteLength).toBe(524);
  });

  it('provides complete Persian (RTL) and English (LTR) translations for all tiers', () => {
    expect(getDirection('fa')).toBe('rtl');
    expect(getDirection('en')).toBe('ltr');

    for (const lang of ['fa', 'en'] as const) {
      const t = getTranslations(lang);
      expect(t.appName.length).toBeGreaterThan(0);
      expect(t.startDubbing.length).toBeGreaterThan(0);
      expect(t.logsTitle.length).toBeGreaterThan(0);
      expect(Object.keys(t.modeLabels)).toHaveLength(3);

      for (const tier of TIER_LIST) {
        expect(t.tiers[tier.id].name.length).toBeGreaterThan(0);
        expect(t.tiers[tier.id].subtitle.length).toBeGreaterThan(0);
      }
    }

    expect(Object.keys(I18N.fa).sort()).toEqual(Object.keys(I18N.en).sort());
  });
});
