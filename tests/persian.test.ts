import { describe, expect, it } from 'vitest';
import {
  cleanAsrTranscript,
  detectTextDirection,
  isRtlLanguage,
  normalizePersianText,
} from '../src/shared/persian';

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
});
