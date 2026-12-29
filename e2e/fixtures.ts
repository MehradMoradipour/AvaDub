import { expect, test as base } from '@playwright/test';
import type { AvaDubSettings } from '../src/shared/settings';
import { AvaDub } from './helpers/avadub';

interface Options {
  /** Settings at the start of the test. */
  startSettings: Partial<AvaDubSettings>;
  /** Starts with the downloaded models of the setup step. */
  withModels: boolean;
}

/** Every test gets its own browser. A script error in a page of AvaDub fails the test. */
export const test = base.extend<Options & { app: AvaDub }>({
  startSettings: [{}, { option: true }],
  withModels: [false, { option: true }],
  app: async ({ startSettings, withModels }, use) => {
    const app = await AvaDub.open(startSettings, withModels);
    await use(app);
    const { errors } = app;
    await app.close();
    expect(errors).toEqual([]);
  },
});

export { expect };
