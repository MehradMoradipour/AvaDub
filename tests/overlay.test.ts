import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SubtitleOverlay } from '../src/content/subtitle-box';
import { controlActiveVideo } from '../src/content/video';
import type { RuntimeMessage } from '../src/shared/messages';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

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

  it('shows the original of the current line when it is switched on during the line', () => {
    const overlay = new SubtitleOverlay();
    const line = {
      id: 'sub-4',
      timestamp: Date.now(),
      sourceText: 'Second line',
      translatedText: 'خط دوم',
      sourceLang: 'en',
      targetLang: 'fa',
      latencyMs: 1,
    };
    const hidden = { ...DEFAULT_SETTINGS, showSourceSubtitle: false };
    overlay.show({ ...line, sourceText: 'First line' }, { ...hidden, showSourceSubtitle: true });
    overlay.show(line, hidden);
    const shadow = document.getElementById('avadub-subtitle-overlay-host')!.shadowRoot!;
    const source = shadow.querySelector('.avadub-source') as HTMLDivElement;
    expect(source.style.display).toBe('none');
    overlay.updateSettings({ ...hidden, showSourceSubtitle: true });
    expect(source.style.display).toBe('block');
    expect(source.textContent).toBe('Second line');
  });

  it('goes back to the mode before when the voice is switched on again', () => {
    const sent: RuntimeMessage[] = [];
    vi.stubGlobal('chrome', {
      runtime: { sendMessage: async (message: RuntimeMessage) => void sent.push(message) },
    });
    for (const mode of ['dub-only', 'dub-and-subtitles'] as const) {
      document.documentElement.innerHTML = '<head></head><body></body>';
      sent.length = 0;
      const overlay = new SubtitleOverlay();
      overlay.updateSettings({
        ...DEFAULT_SETTINGS,
        outputMode: mode,
        enableSubtitles: mode !== 'dub-only',
      });
      overlay.showStatus('listening', '', true);
      const shadow = document.getElementById('avadub-subtitle-overlay-host')!.shadowRoot!;
      const mute = shadow.querySelector('.avadub-ctrl') as HTMLButtonElement;
      mute.click();
      mute.click();
      expect(sent.map((message) => 'settings' in message && message.settings)).toEqual([
        { enableDubbing: false, enableSubtitles: true, outputMode: 'subtitles' },
        { enableDubbing: true, enableSubtitles: mode !== 'dub-only', outputMode: mode },
      ]);
    }
    vi.unstubAllGlobals();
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
