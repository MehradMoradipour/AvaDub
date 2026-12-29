/** Developer tools and models that people add by themselves. */
import { expect, test } from '../fixtures';

test('writes the translation log and compares two models with it', async ({ app }) => {
  const { settings } = app;
  const getFiles = () =>
    app.browser.background.evaluate(async () =>
      (await chrome.downloads.search({})).map(({ state, fileSize }) => ({ state, fileSize }))
    );
  await app.openSettings('activity');
  await expect(settings.locator('#comparison')).toBeHidden();
  await settings.locator('#developer-mode').check();
  await expect(settings.locator('#compare-text')).toHaveText(
    'First run AvaDub on a video while the log is on.'
  );
  await expect(settings.locator('#compare-start')).toBeDisabled();

  await app.openVideo();
  await app.startDub(3);
  await settings.locator('#stop').click();
  await expect.poll(async () => (await getFiles()).length).toBeGreaterThan(0);
  const { length } = await getFiles();

  await expect(settings.locator('#compare-text')).toContainText('Ready');
  await settings.locator('#compare-start').click();
  await expect(settings.locator('#compare-text')).toHaveText(
    'Done. The result is in Downloads/AvaDub.',
    { timeout: 60_000 }
  );
  await expect.poll(async () => (await getFiles()).length).toBeGreaterThan(length);
  // The download appears before the browser finishes writing it, especially on Windows.
  await expect.poll(async () => (await getFiles()).every(file => file.state === 'complete')).toBe(true);
  for (const { state, fileSize } of await getFiles()) {
    expect(state).toBe('complete');
    expect(fileSize).toBeGreaterThan(100);
  }
});

test('adds a model by its link, uses it and removes it', async ({ app }) => {
  const { settings } = app;
  const model = settings.locator('[data-setting="asrModelId"]');
  const answer = settings.locator('#own-answer');
  await app.openSettings('models');
  await settings.locator('#own-link').fill('https://example.com/model');
  await settings.locator('#own-check').click();
  await expect(answer.locator('.warning')).toHaveText(/./);

  await settings.locator('#own-link').fill('https://huggingface.co/onnx-community/whisper-tiny.en');
  // Hugging Face sometimes asks to try again a little later
  await expect(async () => {
    await settings.locator('#own-check').click();
    await expect(answer).toContainText('Speech Recognition');
  }).toPass({ timeout: 60_000 });
  await answer.getByRole('button', { name: 'Add' }).click();
  await expect(model).toHaveValue('onnx-community/whisper-tiny.en');

  await app.openVideo('no-captions');
  await app.startDub(1);
  const { state } = await app.getState();
  expect(state.models.asr.modelId).toBe('onnx-community/whisper-tiny.en');
  expect(state.recentSubtitles[0].sourceText).toMatch(/[a-z]{3}/i);
  await app.send({ type: 'AVADUB_STOP' });

  await settings.locator('#own-models button').click();
  await settings.locator('#confirm').getByRole('button', { name: 'Delete' }).click();
  await expect(settings.locator('#own-models')).toBeHidden();
  await expect(model).toHaveValue('onnx-community/whisper-base');
});
