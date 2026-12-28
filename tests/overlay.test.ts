import { beforeEach, describe, expect, it, vi } from 'vitest';
import { controlActiveVideo, SubtitleOverlay } from '../src/content/overlay';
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

  it('applies UI font family and size live to YouTube overlay subtitles and status pill', () => {
    const overlay = new SubtitleOverlay();
    overlay.show(
      {
        id: 'sub-3',
        timestamp: Date.now(),
        sourceText: 'Scaled text',
        translatedText: 'متن بزرگ',
        sourceLang: 'en',
        targetLang: 'fa',
        latencyMs: 500,
        tier: 'balanced',
      },
      { ...DEFAULT_SETTINGS, uiFontSize: 'large', subtitleFontSize: 26, uiFontFamily: 'tahoma' }
    );

    const shadow = document.getElementById('avadub-subtitle-overlay-host')!.shadowRoot!;
    const translated = shadow.querySelector('.avadub-translated') as HTMLDivElement;
    const source = shadow.querySelector('.avadub-source') as HTMLDivElement;
    const pill = shadow.querySelector('.avadub-pill') as HTMLDivElement;
    const box = shadow.querySelector('.avadub-box') as HTMLDivElement;

    expect(translated.style.fontSize).toBe('26px');
    expect(source.style.fontSize).toBe('17px');
    expect(pill.style.fontSize).toBe('14px');
    expect(box.style.fontFamily.toLowerCase()).toContain('tahoma');
  });

  it('starts a video again on stop only when AvaDub paused it', () => {
    const video = document.createElement('video');
    let paused = true;
    Object.defineProperty(video, 'paused', { get: () => paused });
    video.play = vi.fn(async () => {
      paused = false;
    });
    video.pause = vi.fn(() => {
      paused = true;
    });
    document.body.appendChild(video);

    // The user paused it
    controlActiveVideo('resume');
    expect(video.play).not.toHaveBeenCalled();

    // The dub is ready
    controlActiveVideo('play');
    expect(video.play).toHaveBeenCalledTimes(1);

    // AvaDub paused it
    controlActiveVideo('pause');
    controlActiveVideo('resume');
    expect(video.play).toHaveBeenCalledTimes(2);
  });
});
