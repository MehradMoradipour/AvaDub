/** The settings page without models: every control is stored, shown again and answers a click. */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { SESSION_LOG_STORAGE_KEY, SessionRecorder } from '../../src/shared/logs/session-log';
import { GEMMA_2_MODEL_ID } from '../../src/shared/models/model-ids';
import { type AvaDubSettings, DEFAULT_SETTINGS } from '../../src/shared/settings';
import { expect, test } from '../fixtures';

const PANES = ['general', 'sound', 'models', 'keys', 'words', 'activity', 'help'];

const openPane = async (page: Page, pane: string) => {
  await page.locator(`nav a[href="#${pane}"]`).click();
  await expect(page.locator(`#pane-${pane}`)).toBeVisible();
};

test('every control with a setting is stored and shown again', async ({ app }) => {
  const { settings } = app;
  // Shows the controls that depend on another choice
  await app.change({
    autoGenderVoice: true,
    ttsProvider: 'elevenlabs',
    elevenlabsVoiceId: 'custom',
    mtProvider: 'gemini',
  });
  const tried: string[] = [];
  for (const pane of PANES) {
    await openPane(settings, pane);
    const controls = settings.locator(`#pane-${pane} [data-setting]`);
    for (let i = 0; i < (await controls.count()); i++) {
      const control = controls.nth(i);
      if (!(await control.isVisible())) continue;
      const name = (await control.getAttribute('data-setting')) as keyof AvaDubSettings;
      // Another provider replaces the controls below it. The next test covers them.
      if (name.endsWith('Provider') || name === 'uiLanguage' || name === 'autoGenderVoice') continue;
      const type = await control.evaluate((el) => (el as HTMLInputElement).type);
      const before = (await app.getState()).settings[name];

      if (type === 'select-one') {
        const values = await control.evaluate((el) =>
          [...(el as HTMLSelectElement).options].map(({ value }) => value)
        );
        const next = values.find((value) => value !== String(before) && value !== 'custom');
        expect(next, `${name} has more than one choice`).toBeDefined();
        await control.selectOption(next!);
      } else if (type === 'checkbox') await control.click();
      else if (type === 'radio') {
        if (await control.isChecked()) continue;
        await control.click({ force: true });
      } else if (type === 'range') await control.fill('80');
      else await control.fill('Shopify = شاپیفای');

      await expect
        .poll(async () => (await app.getState()).settings[name], { message: `${name} is stored` })
        .not.toEqual(before);
      tried.push(name);
    }
  }
  expect(new Set(tried).size).toBeGreaterThanOrEqual(20);

  const { settings: stored } = await app.getState();
  for (const pane of PANES) {
    await app.openSettings(pane);
    for (const control of await settings.locator(`#pane-${pane} [data-setting]`).all()) {
      if (!(await control.isVisible())) continue;
      const name = (await control.getAttribute('data-setting')) as keyof AvaDubSettings;
      const type = await control.evaluate((el) => (el as HTMLInputElement).type);
      const value = stored[name];
      if (type === 'range') await expect(control).toHaveValue(String(Math.round(Number(value) * 100)));
      else if (type === 'radio') {
        const isChosen = (await control.getAttribute('value')) === value;
        expect(await control.isChecked(), name).toBe(isChosen);
      } else if (type !== 'checkbox') await expect(control).toHaveValue(String(value));
      else {
        const on = await control.getAttribute('data-on');
        expect(await control.isChecked(), name).toBe(on ? value === on : value);
      }
    }
  }
});

test('every provider shows its own voices and what is missing', async ({ app }) => {
  const { settings } = app;
  await app.openSettings('models');
  const voice = settings.locator('[data-stage="tts"]');
  for (const [provider, example] of [
    ['azure', 'Dilara'],
    ['gemini', 'Aoede'],
    ['openai', 'Nova'],
    ['elevenlabs', 'Rachel'],
  ]) {
    await voice.locator('.provider').selectOption(provider);
    await expect(voice.locator('.model')).toContainText(new RegExp(example, 'i'));
    await expect(voice.locator('.status')).toHaveText('Needs an API key');
    await expect(voice.locator('.add-key')).toBeVisible();
    await expect(settings.locator('#keys-badge')).toBeVisible();
    await expect(voice.locator('.gemini-voice')).toBeVisible({ visible: provider === 'gemini' });
  }
  await voice.locator('.model').selectOption('custom');
  await expect(voice.locator('.custom-voice')).toBeVisible();

  await voice.locator('.add-key').click();
  await expect(settings.locator('#pane-keys')).toBeVisible();
  const status = settings.locator('[data-key-status="elevenlabs"]');
  await expect(status).toHaveText('The current setup needs this key');
  await settings.locator('[data-setting="elevenlabsApiKey"]').fill('test-key-1');
  await expect(status).toHaveText('Saved in this browser');
  await expect(settings.locator('#keys-badge')).toBeHidden();
  await openPane(settings, 'models');
  await expect(voice.locator('.status')).toHaveText('Ready, with your API key');

  await expect(settings.locator('#all-local')).toHaveText('Switch');
  await settings.locator('#all-local').click();
  await expect(voice.locator('.provider')).toHaveValue('local');
  await expect(settings.locator('#all-local')).toHaveText('On');
  await expect(settings.locator('#all-local')).toBeDisabled();
});

test('every preset is a real change of the setup', async ({ app }) => {
  const { settings } = app;
  await app.openSettings('models');
  const getSetup = async () => {
    const { settings: current } = await app.getState();
    const { asrModelId, mtModelId, asrProvider, mtProvider, ttsProvider, outputMode } = current;
    return { asrModelId, mtModelId, asrProvider, mtProvider, ttsProvider, outputMode };
  };
  const local = { asrProvider: 'local', mtProvider: 'local', ttsProvider: 'local' };
  const whisper = 'onnx-community/whisper-base';
  const expected: Record<string, Record<string, unknown>> = {
    light: { ...local, asrModelId: whisper, mtModelId: 'firefox-en-fa' },
    'subtitles-only': { ...local, outputMode: 'subtitles' },
    'ultra-light': { ...local, asrModelId: 'onnx-community/whisper-tiny', mtModelId: 'firefox-en-fa' },
    balanced: { ...local, asrModelId: whisper, mtModelId: 'Xenova/nllb-200-distilled-600M' },
    'gemini-translation': { ...local, mtProvider: 'gemini' },
    'gemini-full': { asrProvider: 'gemini', mtProvider: 'gemini', ttsProvider: 'gemini' },
    elevenlabs: { ...local, ttsProvider: 'elevenlabs' },
  };
  for (const [preset, setup] of Object.entries(expected)) {
    const radio = settings.locator(`[data-preset="${preset}"] input`);
    await radio.click({ force: true });
    await expect.poll(getSetup, { message: preset }).toMatchObject(setup);
    await expect(radio).toBeChecked();
    expect(await settings.locator('[name="preset"]:checked').count()).toBe(1);
  }
  const { hardware } = (await app.getState()).state;
  expect(hardware).not.toBeNull();
  for (const preset of ['better-translation', 'high-quality', 'max-quality']) {
    const row = settings.locator(`[data-preset="${preset}"]`);
    if (hardware!.hasWebGPU) {
      await expect(row.locator('input')).toBeEnabled();
      await expect(row.locator('.note')).not.toHaveText('Needs a graphics card');
    } else {
      await expect(row.locator('input')).toBeDisabled();
      await expect(row.locator('.note')).toHaveText('Needs a graphics card');
    }
  }
  await expect(settings.locator('#pane-models .tag', { hasText: 'Fits this computer' })).toHaveCount(1);
});

test('both languages can be exchanged, also the Persian side', async ({ app }) => {
  const { settings } = app;
  const [source, target] = [settings.locator('#source-lang'), settings.locator('#target-lang')];
  await settings.locator('#swap').click();
  await expect(source).toHaveValue('fa');
  await expect(target).toHaveValue('en');
  expect((await app.getState()).settings.ttsModelId).toMatch(/^en_/);
  await settings.locator('#swap').click();
  await expect(source).toHaveValue('en');
  await expect(target).toHaveValue('fa');
  await target.selectOption('prs');
  expect((await app.getState()).settings.targetLang).toBe('prs');
});

test('the whole page changes its language and direction', async ({ app }) => {
  const { settings } = app;
  for (const pane of PANES) {
    await openPane(settings, 'general');
    await settings.locator('input[name="ui-language"][value="fa"]').check({ force: true });
    await expect(settings.locator('html')).toHaveAttribute('dir', 'rtl');
    await openPane(settings, pane);
    const persian = await settings.locator(`#pane-${pane}`).innerText();
    expect(persian).toMatch(/[\u0600-\u06FF]{3}/);
    expect(persian).not.toMatch(/undefined|NaN|\{\w+\}/);
    await openPane(settings, 'general');
    await settings.locator('input[name="ui-language"][value="en"]').check({ force: true });
    await expect(settings.locator('html')).toHaveAttribute('dir', 'ltr');
    await openPane(settings, pane);
    const english = await settings.locator(`#pane-${pane}`).innerText();
    expect(english).not.toMatch(/undefined|NaN|\{\w+\}/);
    // Only names of languages, voices and the example for the word list stay Persian
    if (['keys', 'activity', 'help'].includes(pane)) expect(english).not.toMatch(/[\u0600-\u06FF]/);
  }
});

test('experimental models appear on request and stay visible', async ({ app }) => {
  const { settings } = app;
  await app.openSettings('models');
  const count = () => settings.locator('[data-setting="mtModelId"] option').count();
  const few = await count();
  await settings.locator('#experimental').check();
  await expect.poll(count).toBeGreaterThan(few + 10);
  await app.openSettings('models');
  await expect(settings.locator('#experimental')).toBeChecked();
  await expect.poll(count).toBeGreaterThan(few + 10);
});

test('says which model works when the chosen one needs a graphics card', async ({ app }) => {
  const { hardware } = (await app.getState()).state;
  test.skip(hardware!.hasWebGPU, 'This computer has a graphics card');
  await app.change({ asrModelId: 'Xenova/whisper-medium', mtModelId: GEMMA_2_MODEL_ID });
  await app.openSettings('models');
  const getStatus = (stage: string) => app.settings.locator(`[data-stage="${stage}"] .status`);
  await expect(getStatus('asr')).toContainText('“Whisper Small · Accurate” works instead');
  await expect(getStatus('mt')).toContainText('“Mozilla · Small and Fast” works instead');
});

test('logs, reports and notes answer the click', async ({ app }) => {
  const { settings } = app;
  const note = settings.locator('#note');
  await app.openSettings('activity');
  await settings.locator('#export-srt').click();
  await expect(note).toHaveText('There are no subtitles to save yet.');

  await openPane(settings, 'help');
  await expect(settings.locator('#log')).toContainText('Hardware');
  await settings.locator('#copy-log').click();
  await expect(settings.locator('#copy-log')).toHaveText('Copied');
  const copied = await settings.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Hardware');
  await settings.locator('#save-sessions').click();
  await expect(note).toHaveText('No Sessions Yet');
  await settings.locator('#clear-log').click();
  await expect(note).toHaveText('The log was cleared.');
  await expect(settings.locator('#log')).toHaveText('The log is empty.');

  // Only the form template travels to GitHub. Logs stay local until the user pastes them.
  await app.browser.context.route('https://github.com/**', route => route.fulfill({ body: 'GitHub' }));
  const opened = app.browser.context.waitForEvent('page');
  await settings.locator('#pane-help .report').click();
  const report = await opened;
  await report.waitForURL('https://github.com/**');
  const address = new URL(report.url());
  // GitHub asks for a login first and then goes on to the form
  const form = new URL(address.searchParams.get('return_to') ?? address.href);
  const { pathname, searchParams } = form;
  expect(pathname).toMatch(/AvaDub\/issues\/new$/);
  expect([...searchParams.keys()]).toEqual(['template']);
  expect(searchParams.get('template')).toBe('bug_report.yml');
});

test('session report omits private details from older records and leaves local history intact', async ({ app }) => {
  const { settings } = app;
  const log = new SessionRecorder({
    appVersion: '0.3.0', preset: 'manual', sourceLang: 'en', targetLang: 'fa',
    models: { hearing: 'onnx-community/whisper-base', translation: 'private-org/model', voice: 'off' },
    device: { browser: 'Chrome 159', cores: 4, memoryGB: 8, webgpu: true, shaderF16: false },
  }, 1000);
  log.addError('mt: private-response with private-phrase');
  const record = { ...log.toRecord(true, 4000), title: 'private-title' };
  await settings.evaluate(data => chrome.storage.local.set(data), { [SESSION_LOG_STORAGE_KEY]: [record] });
  await openPane(settings, 'help');
  const download = settings.waitForEvent('download');
  await settings.locator('#save-sessions').click();
  const json = readFileSync(await (await download).path(), 'utf8');
  expect(json).not.toContain('private-');
  expect(JSON.parse(json)[0]).toMatchObject({
    durationSec: 3, errors: ['mt'], models: { translation: 'custom', voice: 'off' },
  });
  expect(await settings.evaluate(async key =>
    (await chrome.storage.local.get(key))[key][0].title === 'private-title', SESSION_LOG_STORAGE_KEY
  )).toBe(true);
});

test('keys never leave the storage of the browser', async ({ app }) => {
  const { settings } = app;
  await app.openSettings('keys');
  await settings.locator('[data-setting="geminiApiKey"]').fill('secret-test-key');
  await expect(settings.locator('[data-key-status="gemini"]')).toHaveText('Saved in this browser');
  await expect.poll(async () => (await app.getState()).settings.geminiApiKey === 'secret-test-key').toBe(true);
  await openPane(settings, 'help');
  await settings.locator('#copy-log').click();
  await expect(settings.locator('#copy-log')).toHaveText('Copied');
  expect(await settings.evaluate(() => navigator.clipboard.readText())).not.toContain('secret-test');
  const { state } = await app.getState();
  expect(JSON.stringify(state)).not.toContain('secret-test');

  await openPane(settings, 'keys');
  await settings.locator('[data-setting="geminiApiKey"]').fill('');
  await expect.poll(async () => (await app.getState()).settings.geminiApiKey === '').toBe(true);
  const cdp = await app.browser.context.newCDPSession(settings);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await app.openSettings('keys');
  await expect(settings.locator('[data-setting="geminiApiKey"]')).toHaveValue('');
  expect((await app.getState()).settings.geminiApiKey === '').toBe(true);
  expect(await settings.evaluate(async () =>
    JSON.stringify(await chrome.storage.local.get(null)).includes('secret-test-key')
  )).toBe(false);
});

test('a new user starts with the defaults', async ({ app }) => {
  const { settings } = await app.getState();
  expect(settings).toEqual({ ...DEFAULT_SETTINGS, uiLanguage: 'en' });
});
