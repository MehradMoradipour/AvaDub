import { describe, expect, it } from 'vitest';
import { YouTubeCaptionDeduplicator } from '../src/content/yt-captions';
import { formatBytes } from '../src/engines/files/model-cache';
import { preparePersianForTts } from '../src/shared/persian/persian';

describe('YouTube caption deduplicator, Persian TTS prep, and storage formatting', () => {
  it('formats byte counts cleanly for storage display', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(63.2 * 1024 * 1024)).toBe('63.2 MB');
    expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB');
  });

  it('normalizes Persian symbols, digits, ZWNJ plurals, and acronyms for TTS', () => {
    const out = preparePersianForTts('هوش مصنوعی AI بیش از ۵۰% سریع تر است و کتاب ها را می خواند.');
    expect(out).toContain('اِی آی');
    expect(out).toContain('پَنجاه درصد');
    expect(out).toContain('کتاب‌ها');
    expect(out).toContain('می‌خونه');
  });

  it('emits YouTube live caption sentences once without repeating rolling words', () => {
    const dedup = new YouTubeCaptionDeduplicator();
    expect(dedup.feed('Welcome to', 1000)).toBeNull();
    expect(dedup.feed('Welcome to AvaDub today.', 1200)).toBe(
      'Welcome to AvaDub today.'
    );
    // Repeated poll of the same visible text does not re-emit
    expect(dedup.feed('Welcome to AvaDub today.', 1500)).toBeNull();
    // Incremental tail after previous sentence emits only the new phrase
    expect(
      dedup.feed('Welcome to AvaDub today. Let us test Persian dubbing!', 2000)
    ).toBe('Let us test Persian dubbing!');
  });
});
