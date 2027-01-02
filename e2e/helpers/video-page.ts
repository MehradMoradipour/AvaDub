/** A page that looks like YouTube to the extension. The address is answered here, not on the web. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext } from '@playwright/test';

export const YOUTUBE = 'https://www.youtube.com';
const RATE = 16000;
const VIDEO_SECONDS = 120;
const PAUSE_BYTES = RATE * 2;

export const LINES = [
  'Hello everyone, and welcome back to the channel.',
  'Today I will show you how to build a small web server.',
  'First we need to install the tools on your computer.',
  'Open the terminal and type the following command.',
  'If you see an error, do not worry about it.',
  'The server is running now on your own machine.',
  'You can change the color of the page in this file.',
  'My friend asked me why the page is so slow.',
  'The answer is that the images are too large.',
  'We can make them smaller and save a lot of time.',
  'Next week I will talk about the database.',
  'Please write your questions in the comments below.',
  'Thank you for watching and see you soon.',
  'This part shows the last step of the project.',
  'I hope that this video was useful for you.',
];

/**
 * The start of a speech from 1961 (public domain), again and again with short breaks. The speaker
 * calls loudly, at about 240 Hz. Played more slowly, the voice is clearly the voice of a man.
 */
function createVideo(speed = 1): Buffer {
  const speech = readFileSync(path.join(import.meta.dirname, '../assets/speech.wav'));
  const [header, sound] = [Buffer.from(speech.subarray(0, 44)), speech.subarray(44)];
  const video = Buffer.alloc(44 + VIDEO_SECONDS * RATE * 2);
  header.writeUInt32LE(video.length - 8, 4);
  header.writeUInt32LE(video.length - 44, 40);
  header.writeUInt32LE(RATE * speed, 24);
  header.writeUInt32LE(RATE * speed * 2, 28);
  header.copy(video);
  for (let at = 44; at < video.length; at += sound.length + PAUSE_BYTES) sound.copy(video, at);
  return video;
}

const PAGE = `<!doctype html>
<title>How to build a web server - YouTube</title>
<body style="margin: 0; background: #222">
  <div id="movie_player" style="width: 900px; height: 500px">
    <video style="width: 900px; height: 500px" controls></video>
    <button class="ytp-subtitles-button" aria-pressed="false">CC</button>
    <div class="ytp-caption-window-container">native</div>
  </div>
  <script>
    const params = new URLSearchParams(location.search);
    document.querySelector('video').src = '/video.wav' + location.search;
    const button = document.querySelector('.ytp-subtitles-button');
    button.onclick = () =>
      button.setAttribute('aria-pressed', button.getAttribute('aria-pressed') !== 'true');
    window.captionRequests = [];
    Object.assign(document.getElementById('movie_player'), {
      loadModule() {},
      getPlayerResponse: () => ({ videoDetails: { title: 'How to build a web server' } }),
      getOption: () =>
        params.get('v') === 'no-captions' ? [] : [{ languageCode: 'en' }, { languageCode: 'de' }],
      setOption(module, name, { languageCode }) {
        if (!languageCode) return;
        window.captionRequests.push(languageCode);
        const request = new XMLHttpRequest();
        request.open('GET', '/api/timedtext?fmt=json3&v=' + params.get('v') + '&lang=' + languageCode);
        request.send();
      },
    });
  </script>`;

function createCaptions(lang: string | null): string {
  return JSON.stringify({
    events: LINES.map((line, index) => ({
      tStartMs: 1000 + index * 5000,
      dDurationMs: 4200,
      segs: [{ utf8: lang === 'de' ? `Deutsch: ${line}` : line }],
    })),
  });
}

export async function serveVideoPage(context: BrowserContext): Promise<void> {
  const usual = createVideo();
  const deep = createVideo(0.55);
  await context.route(`${YOUTUBE}/**`, (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/watch') return route.fulfill({ contentType: 'text/html', body: PAGE });
    if (pathname === '/api/timedtext') {
      return route.fulfill({
        contentType: 'application/json',
        body: createCaptions(searchParams.get('lang')),
      });
    }
    if (pathname !== '/video.wav') return route.fulfill({ status: 404, body: '' });

    const video = searchParams.get('v') === 'deep-voice' ? deep : usual;
    const [, from = '0', to = ''] =
      /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '') ?? [];
    const start = Number(from);
    const end = to ? Number(to) : video.length - 1;
    return route.fulfill({
      status: 206,
      headers: {
        'content-type': 'audio/wav',
        'accept-ranges': 'bytes',
        'content-range': `bytes ${start}-${end}/${video.length}`,
      },
      body: video.subarray(start, end + 1),
    });
  });
}
