/** Messages about the first setup and about new versions. */
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { EXTENSION_ID } from '../helpers/browser';

async function answerWithRelease(page: Page, version: string): Promise<void> {
  await page.context().route('https://api.github.com/**', (route) =>
    route.fulfill({
      json: {
        tag_name: `v${version}`,
        html_url: `https://github.com/MehradMoradipour/AvaDub/releases/tag/v${version}`,
        body: 'Test release',
        published_at: '2027-01-01T00:00:00Z',
        assets: [],
      },
    })
  );
}

test('update notifications can be turned off in Help without losing manual updates', async ({ app }) => {
  await app.openSettings('help');
  const toggle = app.settings.locator('#notify-updates');
  // The E2E manifest pre-grants optional permissions. Opt-in is still required.
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeEnabled();
  await app.openSettings('help');
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await app.openSettings('help');
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await expect(app.settings.locator('#check-updates')).toBeEnabled();
});

test('the first setup offers the download until it is closed', async ({ app }) => {
  const banner = app.settings.locator('#setup-banner');
  await expect(banner).toContainText('First Setup');
  await expect(banner).toContainText(/\d+\sMB/);
  await app.settings.locator('#setup-close').click();
  await expect(banner).toBeHidden();
  const popup = await app.browser.context.newPage();
  await popup.goto(`chrome-extension://${EXTENSION_ID}/quick.html`);
  await expect(popup.locator('#toggle')).toHaveText(/./);
  await expect(popup.locator('#setup-banner')).toBeHidden();
});

test('the setup message starts the download with its progress', async ({ app }) => {
  await app.settings.locator('#setup-start').click();
  await app.settings.locator('nav a[href="#models"]').click();
  await expect(app.settings.locator('#download-progress')).toBeVisible();
  await expect(app.settings.locator('#download-cancel')).toBeVisible();
  await app.settings.locator('#download-cancel').click();
  await expect(app.settings.locator('#download-start')).toBeVisible({ timeout: 20_000 });
});

test('a new version is offered, explained and can be closed', async ({ app }) => {
  const { settings } = app;
  const { context } = app.browser;
  await answerWithRelease(settings, '9.9.9');
  await context.route('https://github.com/**', (route) => route.fulfill({ body: 'GitHub' }));
  await app.openSettings('help');
  const banner = settings.locator('#update-banner');
  await expect(banner).toContainText('Version 9.9.9 is available.');
  await expect(settings.locator('#help-badge')).toBeVisible();
  await expect(settings.locator('#check-updates')).toHaveText('Update 9.9.9');

  const opened = context.waitForEvent('page');
  await settings.locator('#update-now').click();
  await (await opened).waitForURL('https://github.com/**/v9.9.9');
  // Says what to do with the file, because the browser cannot replace the folder by itself
  await expect(banner).toContainText('Unpack the downloaded file');
  await expect(settings.locator('#update-extensions')).toBeVisible();

  await settings.locator('#update-close').click();
  await expect(banner).toBeHidden();
  await app.openSettings('help');
  await expect(settings.locator('#check-updates')).toHaveText('Update 9.9.9');
  await expect(banner).toBeHidden();
});

test('says that the version is up to date', async ({ app }) => {
  await answerWithRelease(app.settings, '0.0.1');
  await app.settings.locator('nav a[href="#help"]').click();
  await app.settings.locator('#check-updates').click();
  await expect(app.settings.locator('#check-updates')).toHaveText('Up to Date');
});
