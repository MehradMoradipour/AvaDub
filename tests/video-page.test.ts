// @vitest-environment-options { "url": "https://www.youtube.com/watch?v=first" }
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubtitleOverlay } from '../src/content/subtitle-box';
import type { RuntimeMessage } from '../src/shared/messages';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

const HOST = 'avadub-subtitle-overlay-host';
let sent: RuntimeMessage[];
let tell: (message: RuntimeMessage) => void;
let Overlay: typeof SubtitleOverlay;
const listen = window.addEventListener.bind(window);
let removeListeners: Array<() => void> = [];

const getSyncs = () => sent.flatMap((m) => (m.type === 'CONTENT_VIDEO_SYNC' ? [m.sync] : []));
const getCaptions = () => sent.flatMap((m) => (m.type === 'CONTENT_VIDEO_TRANSCRIPT' ? [m.pack] : []));

/** YouTube changes the address and the page without loading the page again. */
function openNextVideo(videoId: string) {
  history.pushState({}, '', `/watch?v=${videoId}`);
  window.dispatchEvent(new Event('yt-navigate-finish'));
}

/** What the bridge on the page side of YouTube sends. */
function deliverCaptions(videoId: string, lang = 'en', origin = location.origin, nonce?: string) {
  const request = vi.mocked(window.postMessage).mock.calls.at(-1)?.[0];
  const rawJson = JSON.stringify({
    events: [{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: `This is ${videoId}.` }] }],
  });
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window,
      origin,
      data: { source: 'avadub-yt-bridge', type: 'TIMEDTEXT_CAPTURED', videoId, lang, title: 'T', rawJson,
        nonce: nonce ?? request?.nonce },
    })
  );
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubGlobal('__avadubOverlayInstalled', false);
  // Every import listens to the window again, so the listeners of the last test have to go
  for (const remove of removeListeners.splice(0)) remove();
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
    listen(type, listener!, options);
    removeListeners.push(() => window.removeEventListener(type, listener!, options));
  });
  history.replaceState({}, '', '/watch?v=first');
  localStorage.clear();
  sent = [];
  document.documentElement.innerHTML = '<head></head><body><video></video></body>';
  const video = document.querySelector('video')!;
  Object.defineProperty(video, 'paused', { value: false });
  video.currentTime = 12;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'avadub',
      onMessage: { addListener: (fn: typeof tell) => (tell = fn) },
      sendMessage: async (message: RuntimeMessage) => void sent.push(message),
    },
  });
  await import('../src/content/content');
  ({ SubtitleOverlay: Overlay } = await import('../src/content/subtitle-box'));
});

describe('The page side on YouTube', () => {
  const startDub = () => {
    tell({ type: 'CONTENT_SHOW_STATUS', status: 'listening', detail: '', isRunning: true });
    tell({ type: 'CONTENT_REQUEST_TRANSCRIPT', sourceLang: 'en' });
  };

  it('only follows the current video after switching, removing and restoring players', async () => {
    startDub();
    const first = document.querySelector('video')!;
    const second = document.createElement('video');
    second.currentTime = 31;
    first.replaceWith(second);
    await vi.advanceTimersByTimeAsync(350);
    first.dispatchEvent(new Event('seeked'));
    second.dispatchEvent(new Event('seeked'));
    second.remove();
    await vi.advanceTimersByTimeAsync(350);
    second.dispatchEvent(new Event('seeked'));
    document.body.append(first);
    await vi.advanceTimersByTimeAsync(350);
    first.dispatchEvent(new Event('seeked'));
    tell({ type: 'CONTENT_CLEAR_SUBTITLE' });
    startDub();
    first.dispatchEvent(new Event('seeked'));
    expect(getSyncs().filter(s => s.event === 'seeked').map(s => s.currentTimeMs))
      .toEqual([31000, 12000, 12000]);
  });

  it('tells the engine about the next video once, and asks for its captions', async () => {
    const asked = vi.spyOn(window, 'postMessage');
    startDub();
    expect(asked).toHaveBeenCalledTimes(1);
    openNextVideo('second');
    openNextVideo('second');
    await vi.advanceTimersByTimeAsync(1000);
    const navigations = getSyncs().filter(({ event }) => event === 'navigate');
    expect(navigations.map(({ videoId }) => videoId)).toEqual(['second']);
    expect(asked).toHaveBeenCalledTimes(2);
    expect(asked).toHaveBeenLastCalledWith(
      { source: 'avadub-content', type: 'REQUEST_TRANSCRIPT', lang: 'en', nonce: expect.any(String) },
      location.origin
    );
  });

  it('says nothing about the next video while no dub runs', async () => {
    startDub();
    tell({ type: 'CONTENT_CLEAR_SUBTITLE' });
    sent.length = 0;
    openNextVideo('second');
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toEqual([]);
  });

  it('passes on the captions of this video, not those of an advert or another language', () => {
    vi.spyOn(window, 'postMessage');
    startDub();
    deliverCaptions('first', 'en', 'https://another.invalid');
    deliverCaptions('first', 'en', location.origin, 'wrong-request');
    deliverCaptions('advert');
    deliverCaptions('first', 'de');
    expect(getCaptions()).toEqual([]);
    deliverCaptions('first', 'en-US');
    deliverCaptions('first', 'en-US');
    expect(getCaptions()).toMatchObject([
      { videoId: 'first', lang: 'en-us', cues: [{ text: 'This is first.', startMs: 1000 }] },
    ]);
  });

  it('hides the captions of YouTube only while the dub runs', () => {
    const isHidden = () => document.getElementById('avadub-hide-yt-cc') !== null;
    startDub();
    expect(isHidden()).toBe(true);
    tell({ type: 'CONTENT_CLEAR_SUBTITLE' });
    expect(isHidden()).toBe(false);
  });

  it('tells the position of the video while it plays', async () => {
    startDub();
    sent.length = 0;
    await vi.advanceTimersByTimeAsync(1000);
    expect(getSyncs().length).toBeGreaterThanOrEqual(3);
    expect(getSyncs()[0]).toMatchObject({ currentTimeMs: 12000, paused: false, playbackRate: 1 });
  });

  it('follows what the person does with the player', () => {
    startDub();
    const video = document.querySelector('video')!;
    for (const event of ['seeked', 'ratechange', 'pause', 'play'] as const) {
      sent.length = 0;
      video.dispatchEvent(new Event(event));
      expect(getSyncs().map((sync) => sync.event)).toEqual([event]);
    }
    // A pause by AvaDub is not a pause by the person
    video.dataset.avadubPaused = '1';
    sent.length = 0;
    video.dispatchEvent(new Event('pause'));
    expect(sent).toEqual([]);
  });
});

describe('The place of the subtitles', () => {
  const show = () => {
    document.getElementById(HOST)?.remove();
    const overlay = new Overlay();
    overlay.updateSettings(DEFAULT_SETTINGS);
    overlay.showStatus('listening', '', true);
    const host = document.getElementById(HOST)!;
    host.getBoundingClientRect = () =>
      ({ left: parseFloat(host.style.left), top: parseFloat(host.style.top) || 0 }) as DOMRect;
    return host;
  };
  const point = (target: EventTarget, type: string, clientX: number, clientY: number, button = 0) =>
    target.dispatchEvent(
      Object.assign(new MouseEvent(type, { clientX, clientY, button }), {
        pointerId: 1,
        pointerType: 'mouse',
      })
    );

  it('follows the mouse, and is the same on the next video', () => {
    const host = show();
    expect(host.style.bottom).toBe('54px');
    host.style.left = '100px';
    host.style.top = '200px';
    const box = host.shadowRoot!.querySelector('.avadub-box')!;
    point(box, 'pointerdown', 10, 10);
    point(window, 'pointermove', 60, 40);
    expect([host.style.left, host.style.top]).toEqual(['150px', '230px']);
    point(window, 'pointerup', 60, 40);
    // Without the button, the mouse moves nothing
    point(window, 'pointermove', 300, 300);
    expect([host.style.left, host.style.top]).toEqual(['150px', '230px']);

    const next = show();
    expect([next.style.left, next.style.top, next.style.bottom]).toEqual(['150px', '230px', 'auto']);
  });

  it('stays inside the window', () => {
    const host = show();
    host.style.left = '100px';
    host.style.top = '100px';
    const box = host.shadowRoot!.querySelector('.avadub-box')!;
    point(box, 'pointerdown', 0, 0);
    point(window, 'pointermove', -5000, 5000);
    expect([host.style.left, host.style.top]).toEqual(['8px', `${innerHeight - 50}px`]);
    point(window, 'pointerup', 0, 0);
    localStorage.setItem('avadub_overlay_pos_v1', JSON.stringify({ left: 9999, top: -40 }));
    const next = show();
    expect([next.style.left, next.style.top]).toEqual([`${innerWidth - 120}px`, '8px']);
  });

  it('does not move with the right mouse button', () => {
    const host = show();
    point(host.shadowRoot!.querySelector('.avadub-box')!, 'pointerdown', 10, 10, 2);
    point(window, 'pointermove', 60, 40);
    expect(host.style.bottom).toBe('54px');
  });
});
