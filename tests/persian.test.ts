import { describe, expect, it } from 'vitest';
import {
  cleanAsrTranscript,
  detectTextDirection,
  isRtlLanguage,
  normalizePersianText,
  preparePersianForTts,
} from '../src/shared/persian';
import {
  exportSubtitlesToSrt,
  exportSubtitlesToVtt,
} from '../src/shared/subtitles-export';

describe('Persian text normalization & ASR transcript cleaning', () => {
  it('converts Arabic Yeh and Kaf to standard Persian characters', () => {
    expect(normalizePersianText('سلام ، اين كتاب خيلي خوب است .')).toBe(
      'سلام، این کتاب خیلی خوب است.'
    );
  });

  it('adds ZWNJ half-space for Persian verb prefixes می and نمی', () => {
    expect(normalizePersianText('من می روم و او نمی آید')).toBe(
      'من می‌روم و او نمی‌آید'
    );
  });

  it('filters out common Whisper silence/music hallucinations', () => {
    expect(cleanAsrTranscript('[Music]')).toBe('');
    expect(cleanAsrTranscript('(applause)')).toBe('');
    expect(cleanAsrTranscript('Thank you for watching.')).toBe('');
    expect(cleanAsrTranscript('you you you you you')).toBe('');
    expect(cleanAsrTranscript('[Music] Hello everyone, welcome back.')).toBe(
      'Hello everyone, welcome back.'
    );
  });

  it('detects RTL vs LTR languages and text direction accurately', () => {
    expect(isRtlLanguage('fa')).toBe(true);
    expect(isRtlLanguage('fa-IR')).toBe(true);
    expect(isRtlLanguage('pes_Arab')).toBe(true);
    expect(isRtlLanguage('en')).toBe(false);

    expect(detectTextDirection('سلام دنیا')).toBe('rtl');
    expect(detectTextDirection('Hello world')).toBe('ltr');
  });

  it('transliterates common English tech terms & formats numbers/currency for Persian TTS', () => {
    const out = preparePersianForTts(
      'با Shopify و Claude روی YouTube فروشگاه 10x سریع‌تر بسازید با $50 و ۵۰% تخفیف!'
    );
    expect(out).toContain('شاپیفای');
    expect(out).toContain('کلود');
    expect(out).toContain('یوتیوب');
    expect(out).toContain('10 برابر');
    expect(out).toContain('50 دلار');
    expect(out).toContain('50 درصد');
  });

  it('exports chronological session subtitles to SRT and WebVTT', () => {
    const sample = [
      {
        id: '2',
        timestamp: 4000,
        sourceText: 'Second line',
        translatedText: 'خط دوم',
        sourceLang: 'en',
        targetLang: 'fa',
        latencyMs: 900,
        tier: 'balanced' as const,
      },
      {
        id: '1',
        timestamp: 1000,
        sourceText: 'First line',
        translatedText: 'خط اول',
        sourceLang: 'en',
        targetLang: 'fa',
        latencyMs: 800,
        tier: 'balanced' as const,
      },
    ];
    const srt = exportSubtitlesToSrt(sample, true);
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:02,900\nخط اول\nFirst line');
    expect(srt).toContain('2\n00:00:03,000 --> 00:00:06,900\nخط دوم\nSecond line');

    const vtt = exportSubtitlesToVtt(sample, false);
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);
    expect(vtt).toContain('00:00:00.000 --> 00:00:02.900\nخط اول');
  });
});
