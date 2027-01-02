import { readFileSync } from 'node:fs';
import { expect, test } from '../fixtures';
import { EXTENSION_ID } from '../helpers/browser';

test('the open popup shows what happens and follows the settings', async ({ app }) => {
  await app.openVideo();
  await app.startDub(2);
  await app.video.bringToFront();
  const popup = await app.openPopup();
  const getText = (id: string) =>
    popup.evaluate((name) => document.getElementById(name)!.innerText, id);

  await popup.click('#live summary');
  await expect.poll(() => getText('steps')).toContain('Captions');
  await expect.poll(() => getText('last-line')).toMatch(/[\u0600-\u06FF]{3}/);
  expect(await getText('facts')).toContain('Processor Cores');
  expect(await getText('recent')).toMatch(/[\u0600-\u06FF]{3}/);

  await popup.click('input[name="mode"][value="subtitles"]');
  await expect(app.settings.locator('#output')).toHaveValue('subtitles');
  await app.settings.locator('#output').selectOption('dub-and-subtitles');
  await expect
    .poll(() =>
      popup.evaluate(
        () => document.querySelector<HTMLInputElement>('input[name="mode"]:checked')!.value
      )
    )
    .toBe('dub-and-subtitles');
  popup.close();
});

test('saves the subtitles as SRT and VTT', async ({ app }) => {
  await app.openVideo();
  await app.startDub(3);
  const page = await app.browser.context.newPage();
  await page.goto(`chrome-extension://${EXTENSION_ID}/quick.html`);
  await page.locator('#live summary').click();
  for (const [format, start] of [
    ['srt', /^1\n/],
    ['vtt', /^WEBVTT/],
  ] as const) {
    const download = page.waitForEvent('download');
    await page.locator(`#export-${format}`).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`^avadub-subtitles-.*\\.${format}$`));
    const content = readFileSync(await file.path(), 'utf8');
    expect(content).toMatch(start);
    expect(content).toContain('Hello everyone');
    expect(content).toMatch(/[\u0600-\u06FF]{3}/);
  }
});

test('the example speaks without a video', async ({ app }) => {
  const page = await app.browser.context.newPage();
  await page.goto(`chrome-extension://${EXTENSION_ID}/quick.html`);
  await page.locator('#play-example').click();
  await app.waitForClips(1);
  await expect(page.locator('#play-example')).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator('#problem')).toBeHidden();
});
