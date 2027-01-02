import { defineConfig } from '@playwright/test';
import type { AvaDubSettings } from './src/shared/settings';

const TWO_MINUTES = 120_000;

/** End-to-end tests: the built extension in a real Chromium. See docs/TESTING.md. */
export default defineConfig<{ withModels: boolean; startSettings: Partial<AvaDubSettings> }>({
  testDir: './e2e',
  outputDir: './.e2e/results',
  globalSetup: './e2e/global-setup.ts',
  timeout: TWO_MINUTES,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { outputFolder: '.e2e/report', open: 'never' }]],
  projects: [
    { name: 'pages', testMatch: 'pages/*.spec.ts' },
    { name: 'models', testMatch: 'models.setup.ts', timeout: 10 * 60_000 },
    {
      name: 'dub',
      testMatch: 'dub/*.spec.ts',
      dependencies: ['models'],
      use: { withModels: true },
    },
  ],
});
