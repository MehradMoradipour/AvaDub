/** Auto, samples, downloads and deletions with real models. */
import { expect, test } from '../fixtures';

test.describe('Auto', () => {
  test.use({
    startSettings: { autoMode: false, mtModelId: 'Xenova/nllb-200-distilled-600M' },
  });

  test('tests the computer, says what changed and what to do next, every time', async ({ app }) => {
    const { settings } = app;
    await app.openSettings('models');
    await expect(settings.locator('#auto-card')).toBeHidden();
    await settings.locator('[data-preset="auto"] input').click();
    await expect(settings.locator('#auto-progress')).toBeVisible();
    await expect(settings.locator('#auto-title')).toHaveText('Auto chose “Light”.', {
      timeout: 60_000,
    });
    const result = settings.locator('#auto-result');
    await expect(result).toContainText('processor cores');
    await expect(result).toContainText(/times faster than people speak|seconds for one second/);
    await expect(result).toContainText('NLLB-200 600M → Mozilla');
    await expect(result).toContainText('What You Can Do');
    await expect(settings.locator('[data-setting="mtModelId"]')).toHaveValue('firefox-en-fa');

    await settings.locator('#auto-start').click();
    // The old answer goes away while the second test runs
    await expect(result).toBeHidden();
    await expect(settings.locator('#auto-progress')).toBeVisible();
    await expect(result).toContainText('Nothing. You already used the setup', { timeout: 60_000 });
  });
});

test('plays a sample of the chosen voice', async ({ app }) => {
  await app.openSettings('sound');
  await app.settings.locator('#play-sample').click();
  await expect(app.settings.locator('#play-sample')).toHaveText('Playing…');
  await app.waitForClips();
  const [woman] = (await app.getRecording()).clips;
  await expect(app.settings.locator('#play-sample')).toBeEnabled({ timeout: 20_000 });

  await app.settings.locator('nav a[href="#models"]').click();
  await app.settings.locator('[data-setting="ttsModelId"]').selectOption('ava-man');
  await app.settings.locator('nav a[href="#sound"]').click();
  await expect(app.settings.locator('#voice-name')).toContainText('Man');
  await app.settings.locator('#play-sample').click();
  await app.waitForClips();
  const man = (await app.getRecording()).clips.at(-1)!;
  expect(man.crossings).not.toBe(woman.crossings);
});

test('downloads, cancels and deletes models', async ({ app }) => {
  const { settings } = app;
  await app.openSettings('models');
  const row = settings.locator('[data-stage="asr"]');
  const start = settings.locator('#download-start');
  await expect(row.locator('.status')).toHaveText(/Installed/);
  await expect(start).toBeHidden();

  await settings.locator('#experimental').check();
  await settings.locator('[data-setting="asrModelId"]').selectOption('onnx-community/moonshine-tiny-ONNX');
  await expect(row.locator('.status')).toHaveText('Not installed');
  await expect(row.locator('.delete')).toBeHidden();
  await start.click();
  await settings.locator('#download-cancel').click();
  await expect(settings.locator('#note')).toHaveText('The download was cancelled.');
  await expect(start).toBeVisible({ timeout: 20_000 });

  await start.click();
  await expect(row.locator('.status')).toHaveText(/Installed/, { timeout: 60_000 });
  await expect(settings.locator('#installed')).toContainText('Moonshine Tiny');

  const dialog = settings.locator('#confirm');
  await row.locator('.delete').click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(row.locator('.status')).toHaveText(/Installed/);
  await row.locator('.delete').click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(settings.locator('#note')).toHaveText('The model was deleted.');
  await expect(row.locator('.status')).toHaveText('Not installed');
  await expect(settings.locator('#installed')).not.toContainText('Moonshine Tiny');

  await settings.locator('#delete-all').click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(settings.locator('#note')).toHaveText('All models were deleted.');
  await expect(settings.locator('#installed')).toContainText('No models are installed yet.');
  // The files are really gone, not only the list
  const { state } = await app.getState();
  expect(Object.values(state.storage!.models).filter(({ cached, bytes }) => cached && bytes)).toEqual([]);
});
