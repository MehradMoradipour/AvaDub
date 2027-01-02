import { describe, expect, it } from 'vitest';
import {
  cleanAsrTranscript,
  detectTextDirection,
  isRtlLanguage,
  normalizePersianText,
  preparePersianForTts,
} from '../src/shared/persian/persian';
import {
  appendEzafe,
  numberToPersianWords,
  stripPersianDiacritics,
  transliterateLatinToPersianPhonetic,
  vocalizePersianForTts,
} from '../src/shared/persian/persian-g2p';
import { colloquializeIranianPersian } from '../src/shared/persian/spoken-persian';
import { buildTtsTranslationSystemPrompt } from '../src/shared/prompts';
import {
  exportSubtitlesToSrt,
  exportSubtitlesToVtt,
} from '../src/shared/captions/subtitles-export';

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
    expect(isRtlLanguage('prs')).toBe(true);
    expect(isRtlLanguage('fa-IR')).toBe(true);
    expect(isRtlLanguage('pes_Arab')).toBe(true);
    expect(isRtlLanguage('prs_Arab')).toBe(true);
    expect(isRtlLanguage('ar')).toBe(true);
    expect(isRtlLanguage('en')).toBe(false);
    expect(isRtlLanguage('de')).toBe(false);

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

  it('separates Iranian Persian (fa) vs Afghan Dari (prs) phonology, colloquialization, and multi-language prompts', () => {
    // Iranian spoken numbers use 'وُ' (-o), Afghan Dari uses 'وَ' (va)
    expect(numberToPersianWords(2027, 'fa')).toBe('دو هِزار وُ بیست وُ هَفت');
    expect(numberToPersianWords(2027, 'prs')).toBe('دو هِزار وَ بیست وُ هَفت'.replace('وُ', 'وَ'));
    expect(transliterateLatinToPersianPhonetic('SDK')).toBe('اِس دی کِی');
    expect(transliterateLatinToPersianPhonetic('Cursor')).toMatch(/^[\u0600-\u06FF\u064B-\u0652]+$/);

    // Iranian colloquialization converts formal/Dari verbs & lexical forms into everyday Tehran speech
    expect(colloquializeIranianPersian('این بسیار خوب می‌شود و می‌توانید شروع کنید')).toBe(
      'این خیلی خوب می‌شه و می‌تونید شروع کنید'
    );

    const iranianOut = preparePersianForTts('در سال 2027 به Cursor که SDK دارد بروید', 'fa');
    expect(iranianOut).toContain('دو هِزار وُ بیست وُ هَفت');
    expect(iranianOut).toContain('بِه');
    expect(iranianOut).toContain('کِه');
    expect(iranianOut).toContain('اِس دی کِی');
    expect(iranianOut).toContain('برید');
    expect(iranianOut).not.toMatch(/[A-Za-z]/);

    // Dari preserves Dari diphthongs (دَوره) while Iranian uses دُوره
    expect(vocalizePersianForTts('موضوع این دوره بسیار مهم است', 'fa')).toContain('دُوره');
    expect(vocalizePersianForTts('موضوع این دوره بسیار مهم است', 'prs')).toContain('دَوره');

    const irPrompt = buildTtsTranslationSystemPrompt('fa', {
      sourceLang: 'de',
      title: 'Shopify Tutorial',
      glossary: ['Shopify', 'Claude'],
    });
    expect(irPrompt).toContain('German');
    expect(irPrompt).toContain('Iranian Persian');
    expect(irPrompt).toContain('NOT Afghan Dari');
    expect(irPrompt).toContain('Shopify');

    const dariPrompt = buildTtsTranslationSystemPrompt('prs', {
      sourceLang: 'fr',
    });
    expect(dariPrompt).toContain('French');
    expect(dariPrompt).toContain('Afghan Dari');
    expect(dariPrompt).toContain('NOT use Iranian Tehrani slang');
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
      },
      {
        id: '1',
        timestamp: 1000,
        sourceText: 'First line',
        translatedText: 'خط اول',
        sourceLang: 'en',
        targetLang: 'fa',
        latencyMs: 800,
      },
    ];
    const srt = exportSubtitlesToSrt(sample, true);
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:02,900\nخط اول\nFirst line');
    expect(srt).toContain('2\n00:00:03,000 --> 00:00:06,900\nخط دوم\nSecond line');

    const vtt = exportSubtitlesToVtt(sample, false);
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);
    expect(vtt).toContain('00:00:00.000 --> 00:00:02.900\nخط اول');
  });

  it('reads نه as "no" and the digit 9 as نُه', () => {
    expect(vocalizePersianForTts('نه، ممنون')).toContain('نَه');
    expect(preparePersianForTts('9 نفر')).toContain('نُه');
  });

  it('reads یک as yek inside a sentence', () => {
    expect(vocalizePersianForTts('این یک کتاب است')).toContain(' یِک ');
  });

  it('adds the Ezafe after به نظر only when a person or thing follows', () => {
    const withEzafe = 'نَظَرِ';
    for (const text of ['به نظر من خوب است', 'به نظر من خوب میاد', 'به نظر کارشناس این درست است']) {
      expect(vocalizePersianForTts(text)).toContain(withEzafe);
    }
    for (const text of ['به نظر می‌رسد', 'به نظر می‌رسه', 'به نظر خوب میاد', 'به نظر نمی‌آید']) {
      const spoken = vocalizePersianForTts(text);
      expect(spoken).toContain('نَظَر ');
      expect(spoken).not.toContain(withEzafe);
    }
  });

  it('keeps the short vowels of words that the neural model marked with an Ezafe', () => {
    for (const [word, vowels] of [
      ['مشکل', 'مُشکِل'],
      ['صفحه', 'صَفحه'],
    ]) {
      const marked = appendEzafe(word, word);
      expect(vocalizePersianForTts(marked)).toBe(appendEzafe(vowels, word));
    }
  });
});
