import { beforeEach, describe, expect, it } from 'vitest';
import { SubtitleOverlay } from '../src/content/overlay';
import { DEFAULT_SETTINGS } from '../src/shared/types';

describe('Floating Shadow DOM subtitle overlay', () => {
  beforeEach(() => {
    document.documentElement.innerHTML = '<head></head><body></body>';
  });

  it('renders Persian subtitles with RTL direction and English source as LTR', () => {
    const overlay = new SubtitleOverlay();
    overlay.show(
      {
        id: 'sub-1',
        timestamp: Date.now(),
        sourceText: 'Hello world',
        translatedText: 'سلام دنیا',
        sourceLang: 'en',
        targetLang: 'fa',
        latencyMs: 1200,
        tier: 'balanced',
      },
      { ...DEFAULT_SETTINGS, enableSubtitles: true, showSourceSubtitle: true }
    );

    const host = document.getElementById('avadub-subtitle-overlay-host');
    expect(host).not.toBeNull();
    const shadow = host!.shadowRoot!;
    const translated = shadow.querySelector('.avadub-translated') as HTMLDivElement;
    const source = shadow.querySelector('.avadub-source') as HTMLDivElement;

    expect(translated.textContent).toBe('سلام دنیا');
    expect(translated.dir).toBe('rtl');
    expect(source.textContent).toBe('Hello world');
    expect(source.dir).toBe('ltr');
    expect(shadow.querySelector('.avadub-box')!.classList.contains('visible')).toBe(true);
  });

  it('hides overlay cleanly when subtitles are disabled or cleared', () => {
    const overlay = new SubtitleOverlay();
    overlay.show(
      {
        id: 'sub-2',
        timestamp: Date.now(),
        sourceText: 'Test line',
        translatedText: 'خط آزمایشی',
        sourceLang: 'en',
        targetLang: 'fa',
        latencyMs: 900,
        tier: 'ultra-light',
      },
      { ...DEFAULT_SETTINGS, enableSubtitles: true }
    );

    overlay.clear();
    const host = document.getElementById('avadub-subtitle-overlay-host');
    const box = host!.shadowRoot!.querySelector('.avadub-box')!;
    expect(box.classList.contains('visible')).toBe(false);
  });
});
