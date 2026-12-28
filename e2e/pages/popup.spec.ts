import { expect, test } from '../fixtures';
import { EXTENSION_ID } from '../helpers/browser';

test('fits into the space that the browser gives it, in both languages', async ({ app }) => {
  await app.openVideo();
  for (const uiLanguage of ['en', 'fa'] as const) {
    await app.change({ uiLanguage });
    await app.video.bringToFront();
    const popup = await app.openPopup();
    const size = await popup.evaluate(() => {
      const { scrollWidth, scrollHeight } = document.documentElement;
      return { scrollWidth, scrollHeight, innerWidth };
    });
    expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
    // The browser shows at most 600 pixels, and then a second bar to scroll
    expect(size.scrollHeight).toBeLessThanOrEqual(600);
    await popup.evaluate(() => window.close());
    popup.close();
  }
});

test('explains a page where the browser lets no extension listen', async ({ app }) => {
  await app.settings.bringToFront();
  const popup = await app.openPopup();
  const getText = (id: string) =>
    popup.evaluate((name) => document.getElementById(name)!.innerText, id);
  await popup.click('#toggle');
  await expect.poll(() => getText('problem')).toContain('does not let AvaDub listen');
  await expect.poll(() => getText('problem')).toContain('Report a Problem');
  popup.close();
});

test('keeps the opened details and changes the settings', async ({ app }) => {
  const popup = await app.browser.context.newPage();
  await popup.goto(`chrome-extension://${EXTENSION_ID}/quick.html`);
  await expect(popup.locator('#dub-volume, #row-dub-volume')).toBeVisible();
  await popup.locator('#options summary').click();
  await popup.locator('[data-setting="dubRate"]').fill('125');
  await expect.poll(async () => (await app.getState()).settings.dubRate).toBe(1.25);
  await popup.locator('[data-setting="autoGenderVoice"]').check();
  await expect(popup.locator('#speakers')).toBeVisible();
  await popup.locator('[data-setting="speakerCount"][value="2"]').check({ force: true });
  await expect.poll(async () => (await app.getState()).settings.speakerCount).toBe('2');
  await popup.locator('#swap').click();
  await expect(popup.locator('#source-lang')).toHaveValue('fa');
  await popup.locator('#ui-lang').click();
  await expect(popup.locator('html')).toHaveAttribute('dir', 'rtl');

  await popup.reload();
  await expect(popup.locator('#options')).toHaveAttribute('open', '');
  await expect(popup.locator('#live')).not.toHaveAttribute('open', '');
  await expect(popup.locator('[data-setting="dubRate"]')).toHaveValue('125');
});

test('the buttons open the right pane of the settings', async ({ app }) => {
  await app.change({ mtProvider: 'gemini' });
  await app.settings.goto('about:blank');
  const popup = await app.browser.context.newPage();
  await popup.goto(`chrome-extension://${EXTENSION_ID}/quick.html`);
  await expect(popup.locator('#status-text')).toContainText(/key/i);
  const opened = app.browser.context.waitForEvent('page');
  await popup.locator('#open-keys').click();
  await expect((await opened).locator('#pane-keys')).toBeVisible();
});

test('every control has a name for screen readers', async ({ app }) => {
  const popup = await app.browser.context.newPage();
  await popup.goto(`chrome-extension://${EXTENSION_ID}/quick.html`);
  await popup.locator('#options summary').click();
  for (const page of [popup, app.settings]) {
    const unnamed = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, select, input, textarea, a')]
        .filter((el) => {
          const { labels } = el as HTMLInputElement;
          const label = [...(labels ?? [])].map((item) => item.textContent).join('');
          return !(el.getAttribute('aria-label') || label || el.textContent)?.trim();
        })
        .map((el) => el.outerHTML.slice(0, 120))
    );
    expect(unnamed).toEqual([]);
  }
});
