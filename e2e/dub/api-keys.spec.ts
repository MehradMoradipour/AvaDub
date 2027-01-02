/** The API keys cost money, so the part of AvaDub on the video page must never see them. */
import type { CDPSession } from '@playwright/test';
import { expect, test } from '../fixtures';
import type { AvaDub } from '../helpers/avadub';
import { EXTENSION_ID } from '../helpers/browser';

const KEYS = {
  geminiApiKey: 'secret-gemini',
  openaiApiKey: 'secret-openai',
  elevenlabsApiKey: 'secret-elevenlabs',
  azureSpeechKey: 'secret-azure',
};

type Evaluate = (expression: string) => Promise<unknown>;

/** Runs code in the same place as the subtitle box, with the same rights in the extension. */
async function enterPageSide(app: AvaDub): Promise<Evaluate> {
  // The overlay now loads on demand. Inject it before starting so the spy sees the first message.
  await app.browser.background.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: ['content.js'] });
  }, app.video.url());
  const session: CDPSession = await app.video.context().newCDPSession(app.video);
  const contexts: Array<{ id: number; origin: string }> = [];
  session.on('Runtime.executionContextCreated', ({ context }) => contexts.push(context));
  await session.send('Runtime.enable');
  await expect
    .poll(() => contexts.some(({ origin }) => origin.includes(EXTENSION_ID)))
    .toBe(true);
  const contextId = contexts.find(({ origin }) => origin.includes(EXTENSION_ID))!.id;
  return async (expression) => {
    const { result, exceptionDetails } = await session.send('Runtime.evaluate', {
      contextId,
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) return `Error: ${exceptionDetails.exception?.description}`;
    return result.value;
  };
}

/** Asks as a changed page side would. Without an answer it gives up after a second. */
const ask = (message: object) => `Promise.race([
  chrome.runtime.sendMessage(${JSON.stringify(message)}).catch((err) => String(err)),
  new Promise((resolve) => setTimeout(resolve, 1000, 'no answer')),
])`;

/** A refused message has no answer at all. */
const holdsKey = (value: unknown) => String(JSON.stringify(value)).includes('secret-');

test.use({ startSettings: KEYS });

test('the page with the video never gets an API key', async ({ app }) => {
  await app.openVideo();
  const evaluate = await enterPageSide(app);
  await evaluate(`
    globalThis.received = [];
    chrome.runtime.onMessage.addListener((message) => void received.push(message));
  `);
  await app.startDub(2);
  await app.change({ dubVolume: 0.5 });
  await app.clickOverlay('A+');
  await expect.poll(async () => (await app.getOverlay()).fontSize).toBe('22px');

  const messages = (await evaluate('received')) as Array<{ type: string }>;
  expect(messages.map(({ type }) => type)).toEqual(
    expect.arrayContaining(['CONTENT_UPDATE_SETTINGS', 'CONTENT_SHOW_SUBTITLE'])
  );
  expect(messages.filter(holdsKey).map(({ type }) => type)).toEqual([]);

  // The messages of the settings page and of the engine, sent from the wrong place
  const patch = { type: 'CONTENT_UPDATE_SETTING_PATCH', settings: { subtitleFontSize: 24 } };
  for (const message of [
    { type: 'AVADUB_GET_STATE' },
    { type: 'AVADUB_UPDATE_SETTINGS', settings: {} },
    { type: 'OFFSCREEN_GET_STATE' },
    patch,
  ]) {
    expect(holdsKey(await evaluate(ask(message))), message.type).toBe(false);
  }
  expect(holdsKey(await evaluate('chrome.storage.local.get(null)')), 'storage').toBe(false);

  // The engine does not listen to the page at all
  for (const message of [
    { type: 'OFFSCREEN_GET_STATE' },
    { type: 'OFFSCREEN_INSPECT_STORAGE' },
    { type: 'OFFSCREEN_STOP_CAPTURE' },
  ]) {
    const answer = await evaluate(ask(message));
    expect(answer, message.type).not.toEqual(expect.objectContaining({ ok: true }));
  }
  expect((await app.getState()).state.isRunning).toBe(true);

  // The keys are still there for the settings page and the engine
  expect((await app.getState()).settings).toMatchObject({ ...KEYS, subtitleFontSize: 24 });
});

test('the page with the video changes only what its buttons show', async ({ app }) => {
  await app.openVideo();
  const evaluate = await enterPageSide(app);
  await app.startDub(1);
  const settings = { mtProvider: 'gemini', geminiApiKey: 'stolen', subtitleFontSize: 500 };
  for (const type of ['CONTENT_UPDATE_SETTING_PATCH', 'AVADUB_UPDATE_SETTINGS']) {
    await evaluate(ask({ type, settings }));
  }
  expect((await app.getState()).settings).toMatchObject({
    ...KEYS,
    mtProvider: 'local',
    subtitleFontSize: 20,
  });
});
