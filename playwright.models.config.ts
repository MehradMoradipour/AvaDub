import { defineConfig } from '@playwright/test';
import config from './playwright.config';

/** Every model that runs without a graphics card, one after the other. Downloads about 4 GB. */
export default defineConfig({
  ...config,
  projects: [
    { name: 'all-models', testMatch: 'all-models/*.spec.ts', timeout: 4 * 60_000 },
  ],
});
