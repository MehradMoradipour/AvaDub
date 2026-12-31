import { expect, test } from '../fixtures';
import { sleep } from '../helpers/target';
import { LINES } from '../helpers/video-page';

test('the popup starts and stops a dub with the captions of the video', async ({ app }) => {
  await app.openVideo();
  const popup = await app.openPopup();
  await popup.click('#toggle');
  await expect.poll(() => popup.evaluate(() => document.getElementById('toggle')!.textContent)).toBe('Stop');
  await app.waitForLines(2);

  const overlay = await app.getOverlay();
  expect(overlay.isBoxVisible).toBe(true);
  expect(overlay.translated).toMatch(/[\u0600-\u06FF]{3}/);
  expect(LINES).toContain(overlay.source);
  expect((await app.getRecording()).clips.length).toBeGreaterThan(0);
  // The captions were used, so no model listened
  expect(await app.getCalls('TRANSCRIBE')).toHaveLength(0);

  await popup.click('#toggle');
  await expect.poll(async () => (await app.getState()).state.isRunning).toBe(false);
  expect((await app.getOverlay()).isBoxVisible).toBe(false);
  expect((await app.getOverlay()).isBarVisible).toBe(false);
  const { length } = (await app.getRecording()).clips;
  await sleep(6000);
  expect((await app.getRecording()).clips).toHaveLength(length);
});

test('uses the captions when the popup closes right after the click', async ({ app }) => {
  // An open page asks for the state again and again, which can hide a lost message
  await app.openVideo();
  await app.settings.goto('about:blank');
  const popup = await app.openPopup();
  await popup.evaluate(() => {
    document.getElementById('toggle')!.click();
    setTimeout(() => window.close(), 50);
  });
  popup.close();
  await expect
    .poll(async () => (await app.getOverlay().catch(() => null))?.source, { timeout: 25_000 })
    .toBe(LINES[1]);
  expect(await app.getCalls('TRANSCRIBE')).toHaveLength(0);
});

test('listens to the video when it has no captions', async ({ app }) => {
  await app.openVideo('no-captions');
  await app.startDub(1);
  expect((await app.getCalls('TRANSCRIBE')).length).toBeGreaterThan(0);
  const { state } = await app.getState();
  expect(['wasm', 'webgpu']).toContain(state.models.asr.device);
  expect(state.models.mt).toMatchObject({ modelId: 'firefox-en-fa', device: 'wasm' });
  expect(state.recentSubtitles.map(({ sourceText }) => sourceText).join(' ')).toMatch(
    /americans|country/i
  );
  await app.waitForClips();
});

// Chromium may keep stopped entries. Pending and error entries still matter.
function capturedTabs(): Promise<string[]> {
  return new Promise(resolve =>
    chrome.tabCapture.getCapturedTabs(tabs =>
      resolve(tabs.map(tab => tab.status).filter(status => status !== 'stopped'))
    )
  );
}

test('cancelling the fallback listening model releases the tab and the automatic pause', async ({ app }) => {
  await app.openVideo('no-captions');
  await app.video.evaluate(() => document.querySelector('video')!.play());
  // Hold just this request so the test is independent of model cache and GPU speed.
  await app.engine.evaluate(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, message, ...rest: unknown[]) {
      if (message?.type === 'PRELOAD_ASR') {
        Worker.prototype.postMessage = send;
        Object.assign(globalThis, { listeningHeld: true });
        return;
      }
      (send as (...args: unknown[]) => void).call(this, message, ...rest);
    };
  });
  await app.startDub(0);
  await expect.poll(() => app.engine.evaluate(() => Reflect.get(globalThis, 'listeningHeld')),
    { timeout: 40_000 }).toBe(true);
  expect(await app.isVideoPaused()).toBe(true);
  await app.send({ type: 'AVADUB_CANCEL_DOWNLOAD' });
  await expect.poll(async () => (await app.getState()).state).toMatchObject({
    isRunning: false, isDownloading: false, activeTabId: null,
  });
  await expect.poll(() => app.browser.background.evaluate(capturedTabs)).toEqual([]);
  await expect.poll(() => app.isVideoPaused()).toBe(false);
  await expect.poll(() => app.browser.background.evaluate(() => chrome.action.getBadgeText({}))).toBe('');
  await expect.poll(() => app.getOverlay()).toMatchObject({
    isBoxVisible: false, isBarVisible: false,
  });
});

test('a quick change to another tab brings no line of the last dub and keeps the models', async ({ app }) => {
  // Without captions, a line is nearly always in work when the dub stops
  await app.openVideo('no-captions');
  await app.startDub(1);
  const lastVideo = app.video;
  const { length: started } = await app.getCalls('INIT_ENV');

  await app.openVideo();
  await Promise.all([app.send({ type: 'AVADUB_STOP' }), app.startDub(3)]);
  const { state } = await app.getState();
  expect(state).toMatchObject({ isRunning: true, lastError: null });
  for (const { sourceText } of state.recentSubtitles) expect(LINES).toContain(sourceText);
  await app.waitForClips();
  // A model that is loaded again needs a new worker
  expect(await app.getCalls('INIT_ENV')).toHaveLength(started);

  const isShown = await lastVideo.evaluate(() => {
    const { shadowRoot } = document.getElementById('avadub-subtitle-overlay-host')!;
    return ['box', 'pill'].map(
      (name) => getComputedStyle(shadowRoot!.querySelector(`.avadub-${name}`)!).display !== 'none'
    );
  });
  expect(isShown).toEqual([false, false]);
});

test('ends in the last state after many quick clicks on Stop and Start', async ({ app }) => {
  await app.openVideo();
  await app.startDub(1);
  for (let i = 0; i < 4; i++) {
    void app.send({ type: 'AVADUB_STOP' });
    void app.startDub(0);
    await sleep(i * 60);
  }
  await app.waitForLines(2);
  expect((await app.getState()).state).toMatchObject({ isRunning: true, lastError: null });

  void app.startDub(0);
  await sleep(50);
  await app.send({ type: 'AVADUB_STOP' });
  await sleep(3000);
  expect((await app.getState()).state.isRunning).toBe(false);
  // Recovering a busy tab capture may have replaced the offscreen document.
  // Observe the same live document for the whole silence check.
  await app.attachRecorder();
  const { length } = (await app.getRecording()).clips;
  await sleep(4000);
  expect((await app.getRecording()).clips).toHaveLength(length);
  expect((await app.getState()).state.isRunning).toBe(false);
});

test('cleans up a lost offscreen document without a popup and can start again', async ({ app }) => {
  await app.openVideo();
  await app.startDub(1);
  const badge = () => app.browser.background.evaluate(() => chrome.action.getBadgeText({}));
  const captures = () => app.browser.background.evaluate(capturedTabs);
  expect(await captures()).toEqual(['active']);
  expect(await badge()).toBe('LIVE');
  expect((await app.getOverlay()).isBarVisible).toBe(true);
  // Neither settings nor the popup should have to poll for the loss to be noticed.
  await app.settings.goto('about:blank');
  await app.video.evaluate(() => document.querySelector('video')!.pause());
  await app.browser.background.evaluate(() => chrome.offscreen.closeDocument());
  await expect.poll(badge).toBe('');
  await expect.poll(captures).toEqual([]);
  await expect.poll(() => app.getOverlay()).toMatchObject({
    isBoxVisible: false,
    isBarVisible: false,
  });
  expect(await app.isVideoPaused()).toBe(true);

  await app.openSettings();
  expect((await app.getState()).state).toMatchObject({
    isRunning: false,
    activeTabId: null,
    audioLevel: 0,
  });
  await app.video.evaluate(() => document.querySelector('video')!.play());
  await app.startDub(1);
  await app.attachRecorder();
  await app.waitForClips();
  expect(await captures()).toEqual(['active']);
  expect((await app.getOverlay()).translated).toMatch(/[\u0600-\u06FF]{3}/);
  await app.send({ type: 'AVADUB_STOP' });
  await expect.poll(captures).toEqual([]);
  expect(await badge()).toBe('');
});

test('goes on after the browser stopped the background worker', async ({ app }) => {
  await app.openVideo();
  await app.startDub(1);
  const stopper = await app.browser.context.newCDPSession(app.settings);
  await stopper.send('ServiceWorker.enable');
  await stopper.send('ServiceWorker.stopAllWorkers');
  await app.waitForClips(2);
  const { state } = await app.getState();
  expect(state.isRunning).toBe(true);
  expect((await app.getOverlay()).isBoxVisible).toBe(true);
  await app.settings.locator('nav a[href="#activity"]').click();
  await app.settings.locator('#stop').click();
  await expect.poll(async () => (await app.getOverlay()).isBarVisible).toBe(false);
});

test('the switch “Pause While Loading” decides whether the video waits for the models', async ({ app }) => {
  await app.openVideo();
  const watch = () =>
    app.video.evaluate(() => {
      const scope = window as unknown as { pauses: number };
      scope.pauses = 0;
      document.querySelector('video')!.addEventListener('pause', () => scope.pauses++);
    });
  const getPauses = () => app.video.evaluate(() => (window as unknown as { pauses: number }).pauses);
  await app.video.evaluate(() => document.querySelector('video')!.play());
  await watch();
  await app.startDub(1);
  expect(await getPauses()).toBeGreaterThan(0);
  await expect.poll(() => app.isVideoPaused()).toBe(false);
  await app.send({ type: 'AVADUB_STOP' });

  await app.settings.locator('[data-setting="smartSyncPause"]').uncheck();
  await app.settings.locator('[data-setting="autoPauseVideo"]').uncheck();
  await app.video.reload();
  await app.video.evaluate(() => document.querySelector('video')!.play());
  await watch();
  await app.startDub(1);
  expect(await getPauses()).toBe(0);
});
