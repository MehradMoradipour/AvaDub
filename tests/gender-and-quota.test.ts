import { describe, expect, it } from 'vitest';
import { detectSpeakerGender } from '../src/audio/voice-gender';
import {
  AZURE_TTS_VOICES,
  buildAzureSsml,
  ELEVENLABS_VOICES,
} from '../src/engines/online/cloud-providers';
import { parseGeminiRateLimit } from '../src/engines/online/gemini-engine';

function synthVoiceWave(f0Hz: number, durationSec = 0.5, sampleRate = 16000): Float32Array {
  const len = Math.round(durationSec * sampleRate);
  const pcm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    // Fundamental + harmonics simulating voiced vocal tract
    pcm[i] =
      0.5 * Math.sin(2 * Math.PI * f0Hz * t) +
      0.25 * Math.sin(2 * Math.PI * f0Hz * 2 * t) +
      0.1 * Math.sin(2 * Math.PI * f0Hz * 3 * t);
  }
  return pcm;
}

describe('Speaker gender pitch detector & Gemini 429 quota parser', () => {
  it('accurately detects male (115 Hz), female (215 Hz), and silent audio', () => {
    const male = detectSpeakerGender(synthVoiceWave(115), 16000);
    expect(male.gender).toBe('male');
    expect(male.f0Hz).toBeGreaterThanOrEqual(105);
    expect(male.f0Hz).toBeLessThanOrEqual(125);

    const female = detectSpeakerGender(synthVoiceWave(215), 16000);
    expect(female.gender).toBe('female');
    expect(female.f0Hz).toBeGreaterThanOrEqual(200);
    expect(female.f0Hz).toBeLessThanOrEqual(230);

    const silence = detectSpeakerGender(new Float32Array(8000), 16000);
    expect(silence.gender).toBe('unknown');
  });

  it('distinguishes Gemini Free Tier daily TTS cap (10/day) from per-minute RPM cap (15/min)', () => {
    const dailyErr = `You exceeded your current quota.
* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 10, model: gemini-2.5-flash-tts, description: Generate content requests per day limit exceeded on Free Tier.
Please retry in 7h24m28.703846072s.`;
    const daily = parseGeminiRateLimit(dailyErr);
    expect(daily.isRateLimit).toBe(true);
    expect(daily.isDailyLimit).toBe(true);
    expect(daily.limitNum).toBe(10);
    expect(daily.model).toBe('gemini-2.5-flash-tts');
    expect(daily.retryAfterSec).toBeGreaterThan(26000);

    const rpmErr = `You exceeded your current quota.
* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 15, model: gemini-2.5-flash-lite, description: Generate content requests per minute limit exceeded on Free Tier.
Please retry in 18.204429428s.`;
    const rpm = parseGeminiRateLimit(rpmErr);
    expect(rpm.isRateLimit).toBe(true);
    expect(rpm.isDailyLimit).toBe(false);
    expect(rpm.limitNum).toBe(15);
    expect(rpm.retryAfterSec).toBe(19);
  });

  it('builds safe Iranian Persian Azure SSML for Dilara/Farid and includes custom ElevenLabs voice option', () => {
    const ssml = buildAzureSsml('سلام & خوش اومدید <تست>!', 'fa-IR-DilaraNeural', 1.15);
    expect(ssml).toContain('xml:lang="fa-IR"');
    expect(ssml).toContain('name="fa-IR-DilaraNeural"');
    expect(ssml).toContain('rate="+15%"');
    expect(ssml).toContain('سلام &amp; خوش اومدید &lt;تست&gt;!');

    const maleSsml = buildAzureSsml('تست صدای فرید', 'fa-IR-FaridNeural', 0.9);
    expect(maleSsml).toContain('name="fa-IR-FaridNeural"');
    expect(maleSsml).toContain('rate="-10%"');

    expect(AZURE_TTS_VOICES.some((v) => v.id === 'fa-IR-DilaraNeural')).toBe(true);
    expect(AZURE_TTS_VOICES.some((v) => v.id === 'fa-IR-FaridNeural')).toBe(true);
    expect(ELEVENLABS_VOICES.some((v) => v.id === 'custom')).toBe(true);
  });
});
