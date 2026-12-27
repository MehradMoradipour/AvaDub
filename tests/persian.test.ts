import { describe, expect, it } from 'vitest';
import {
  cleanAsrTranscript,
  detectTextDirection,
  isRtlLanguage,
  normalizePersianText,
  preparePersianForTts,
} from '../src/shared/persian';
import {
  numberToPersianWords,
  stripPersianDiacritics,
  transliterateLatinToPersianPhonetic,
  vocalizePersianForTts,
} from '../src/shared/persian-g2p';
import { buildTtsTranslationSystemPrompt } from '../src/shared/prompts';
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
    expect(out).toContain('دَه برابر');
    expect(out).toContain('پَنجاه دلار');
    expect(out).toContain('پَنجاه درصد');
  });

  it('expands years/numbers, clarifies connectors (و، به، که), and transliterates unknown English words for ALL models', () => {
    expect(numberToPersianWords(2027)).toBe('دو هِزار وَ بیست وَ هَفت');
    expect(transliterateLatinToPersianPhonetic('SDK')).toBe('اِس دی کِی');
    expect(transliterateLatinToPersianPhonetic('Cursor')).toMatch(/^[\u0600-\u06FF\u064B-\u0652]+$/);

    const out = preparePersianForTts('در سال 2027 به Cursor که SDK دارد بروید');
    expect(out).toContain('دو هِزار وَ بیست وَ هَفت');
    expect(out).toContain('بِه');
    expect(out).toContain('کِه');
    expect(out).toContain('اِس دی کِی');
    expect(out).not.toMatch(/[A-Za-z]/);

    const prompt = buildTtsTranslationSystemPrompt('fa', {
      title: 'Shopify Tutorial',
      glossary: ['Shopify', 'Claude'],
    });
    expect(prompt).toContain('Short vowel diacritics');
    expect(prompt).toContain('Ezafe');
    expect(prompt).toContain('Shopify');
  });

  it('adds accurate Persian short vowels and grammatical Ezafe (-e / -ye) for Piper TTS', () => {
    const v1 = vocalizePersianForTts('ساخت فروشگاه آنلاین برای حل مشکل واقعی');
    expect(v1).toContain('فُروشگاهِ');
    expect(v1).toContain('بَرایِ');
    expect(v1).toContain('مُشکِلِ');
    expect(v1).toContain('واقِعی');

    const v2 = vocalizePersianForTts('صفحه اصلی و دکمه زیر را بزنید');
    expect(v2).toContain('صَفحه\u200Cیِ');
    expect(v2).toContain('دُکمه\u200Cیِ');

    // Visual subtitles can cleanly strip diacritics back out
    expect(stripPersianDiacritics(v1)).toBe('ساخت فروشگاه آنلاین برای حل مشکل واقعی');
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
