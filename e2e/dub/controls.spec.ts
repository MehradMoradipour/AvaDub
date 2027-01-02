/** Every control that a person can use while a dub runs, from the click to the result. */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { sleep } from '../helpers/target';

/** Moves a slider to a percentage, as the keyboard and the mouse do. */
async function setSlider(page: Page, setting: string, percent: number): Promise<void> {
  await page.locator(`section:not([hidden]) [data-setting="${setting}"]`).fill(String(percent));
}

test('volume, speed and voice change the sound', async ({ app }) => {
  const { settings } = app;
  await app.openVideo();
  await app.startDub(1);
  await settings.locator('nav a[href="#sound"]').click();

  await setSlider(settings, 'dubVolume', 30);
  await setSlider(settings, 'originalVolume', 60);
  await expect
    .poll(async () => (await app.getRecording()).volumes)
    .toEqual(expect.arrayContaining([0.3, 0.6]));

  await setSlider(settings, 'dubRate', 150);
  await app.waitForClips(2);
  const fast = await app.getCalls('SYNTHESIZE_PHONEMES');
  expect(fast.at(-1)?.rate).toBeGreaterThanOrEqual(1.5);

  await settings.locator('nav a[href="#models"]').click();
  await settings.locator('[data-setting="ttsModelId"]').selectOption('ava-man');
  await app.waitForClips(2);
  const spoken = (await app.getRecording()).calls.filter(({ ttsModelId }) => ttsModelId);
  expect(spoken.at(-1)?.ttsModelId).toBe('ava-man');
});

test('the output mode decides about voice and subtitles', async ({ app }) => {
  const output = app.settings.locator('#output');
  await app.openVideo();
  await app.startDub(1);

  await output.selectOption('subtitles');
  await sleep(1000);
  const { length } = (await app.getRecording()).clips;
  await sleep(6000);
  expect((await app.getRecording()).clips).toHaveLength(length);
  expect((await app.getOverlay()).isBoxVisible).toBe(true);

  await output.selectOption('dub-only');
  await app.waitForClips();
  expect((await app.getOverlay()).isBoxVisible).toBe(false);

  await output.selectOption('dub-and-subtitles');
  await app.waitForClips();
  expect((await app.getOverlay()).isBoxVisible).toBe(true);
});

test('text size, font and original text change the subtitles at once', async ({ app }) => {
  const { settings } = app;
  await app.openVideo();
  await app.startDub(2);

  for (const [size, pixels] of [['compact', '17px'], ['large', '26px']]) {
    await settings.locator(`[data-setting="uiFontSize"][value="${size}"]`).check({ force: true });
    await expect.poll(async () => (await app.getOverlay()).fontSize).toBe(pixels);
  }
  await settings.locator('#font').selectOption('mono');
  await expect.poll(async () => (await app.getOverlay()).fontFamily).toMatch(/mono/i);

  const original = settings.locator('[data-setting="showSourceSubtitle"]');
  await original.uncheck();
  await expect.poll(async () => (await app.getOverlay()).isSourceVisible).toBe(false);
  await app.waitForClips();
  await original.check();
  await expect.poll(async () => (await app.getOverlay()).isSourceVisible).toBe(true);
  // The original belongs to the line that is shown now, not to an older one
  const overlay = await app.getOverlay();
  const { state } = await app.getState();
  const shown = state.recentSubtitles.find(({ sourceText }) => sourceText === overlay.source);
  expect(shown?.translatedText).toBe(overlay.translated);
});

test('the buttons on the video work and the settings page follows', async ({ app }) => {
  await app.settings.locator('#output').selectOption('dub-only');
  await app.openVideo();
  await app.startDub(1);
  await app.waitForClips();

  await app.clickOverlay('🔊');
  await expect(app.settings.locator('#output')).toHaveValue('subtitles');
  await sleep(1000);
  const { length } = (await app.getRecording()).clips;
  await sleep(6000);
  expect((await app.getRecording()).clips).toHaveLength(length);
  // Back to the mode before, which showed no subtitles
  await app.clickOverlay('🔇');
  await expect(app.settings.locator('#output')).toHaveValue('dub-only');
  await app.waitForClips();
  await app.settings.locator('#output').selectOption('dub-and-subtitles');

  await app.clickOverlay('A+');
  await expect.poll(async () => (await app.getOverlay()).fontSize).toBe('22px');
  await app.clickOverlay('A-');
  await expect.poll(async () => (await app.getOverlay()).fontSize).toBe('20px');
  await app.clickOverlay('CC');
  await expect(app.settings.locator('[data-setting="showSourceSubtitle"]')).not.toBeChecked();

  const download = app.video.waitForEvent('download');
  await app.clickOverlay('SRT');
  expect(readFileSync(await (await download).path(), 'utf8')).toMatch(
    /^1\n\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}\n.*[\u0600-\u06FF]/
  );
  await app.clickOverlay('Stop');
  await expect.poll(async () => (await app.getState()).state.isRunning).toBe(false);
});

test('a word list entered during the dub changes the next lines', async ({ app }) => {
  await app.openVideo();
  await app.startDub(1);
  await app.settings.locator('nav a[href="#words"]').click();
  await app.settings.locator('#word-list').fill('terminal = پایانه\nserver = خدمتگزار\npage = برگه');
  await expect(app.settings.locator('#words-count')).toHaveText('Words: 3');
  await app.waitForLines(7);

  const { state } = await app.getState();
  const getLine = (word: string) =>
    state.recentSubtitles.find(({ sourceText }) => sourceText.includes(word))?.translatedText;
  expect(getLine('terminal')).toContain('پایانه');
  expect(getLine('server is running')).toContain('خدمتگزار');
  expect(getLine('color of the page')).toContain('برگه');
  // The voice says the same words
  const spoken = (await app.getCalls('READ_TEXT')).map(({ text }) => String(text)).join(' ');
  expect(spoken).toMatch(/خ[^ ]*د[^ ]*م[^ ]*ت[^ ]*گ[^ ]*ز[^ ]*ا[^ ]*ر/);
});

test('another language of the video loads its captions', async ({ app }) => {
  await app.openVideo();
  await app.startDub(1);
  await app.settings.locator('#source-lang').selectOption('de');
  await expect
    .poll(
      async () => (await app.getState()).state.recentSubtitles.some(({ sourceText }) => sourceText.startsWith('Deutsch')),
      { timeout: 40_000 }
    )
    .toBe(true);
  const requests = await app.video.evaluate(
    () => (window as unknown as { captionRequests: string[] }).captionRequests
  );
  expect(requests).toContain('de');
});

test('changes between the captions and the sound of the video', async ({ app }) => {
  const captions = app.settings.locator('[data-setting="translationSourceMode"]');
  await app.openVideo();
  await app.startDub(1);
  await captions.uncheck();
  await expect
    .poll(async () => (await app.getCalls('TRANSCRIBE')).length, { timeout: 60_000 })
    .toBeGreaterThan(0);

  await captions.check();
  await app.waitForClips(2);
  const { length } = await app.getCalls('TRANSCRIBE');
  await app.waitForClips(2);
  expect(await app.getCalls('TRANSCRIBE')).toHaveLength(length);
  expect((await app.getState()).state.models.asr.modelId).toBe('youtube-srt');
});

test('another translation model takes over without a break', async ({ app }) => {
  test.slow();
  const model = app.settings.locator('[data-setting="mtModelId"]');
  await app.openVideo();
  await app.startDub(2);
  await app.settings.locator('nav a[href="#models"]').click();
  await model.selectOption('Xenova/nllb-200-distilled-600M');
  // The prepared lines go on while the new model loads. The video has a line every 5 seconds.
  await app.waitForClips(2, 14_000);
  expect(await app.isVideoPaused()).toBe(false);
  await model.selectOption('firefox-en-fa');
  await app.waitForClips(2);
  expect((await app.getState()).state.lastError).toBeNull();
});

test.describe('with a voice for each person', () => {
  test.use({ startSettings: { autoGenderVoice: true } });

  for (const [video, gender, voice] of [
    ['deep-voice', 'Male voice', 'ava-mana'],
    ['high-voice', 'Female voice', 'ava-man'],
  ]) {
    test(`speaks with the chosen voice for a ${video}`, async ({ app }) => {
      // The other way round than usual, so the test sees that the choice counts
      await app.openSettings('sound');
      await app.settings.locator('#male-voice').selectOption('ava-mana');
      await app.settings.locator('#female-voice').selectOption('ava-man');
      await app.openVideo(video);
      await app.startDub();
      // The first lines are prepared in both voices, later ones only in the voice of this person
      const getLastVoices = async () =>
        (await app.getCalls('SYNTHESIZE_PHONEMES')).slice(-2).map(({ ttsModelId }) => ttsModelId);
      await expect.poll(getLastVoices, { timeout: 60_000 }).toEqual([voice, voice]);
      await expect
        .poll(async () => (await app.getState()).state.telemetry.speakers, { timeout: 20_000 })
        .toHaveLength(1);
      await app.settings.locator('nav a[href="#activity"]').click();
      await expect(app.settings.locator('#speaker')).toHaveText(gender);
    });
  }
});
