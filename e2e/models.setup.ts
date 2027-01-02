/** Downloads the models once into a browser profile that the tests of the dub copy. */
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { isModelInstalled } from '../src/shared/models/model-needs';
import { SPEAKER_MODEL_OPTION } from '../src/shared/models/voice-models';
import { AvaDub } from './helpers/avadub';
import { MODELS_PROFILE } from './helpers/browser';

const DONE = path.join(MODELS_PROFILE, 'avadub-models-ready');

test('download the default models and the speaker model', async () => {
  test.skip(existsSync(DONE), 'The models are already there');
  // A profile that was stopped halfway goes on with the files that it has
  const app = await AvaDub.open({ autoGenderVoice: true }, false, MODELS_PROFILE);
  const { settings } = await app.getState();
  await app.send({ type: 'AVADUB_PRELOAD_MODELS', settings });
  await expect
    .poll(
      async () => {
        const { state } = await app.getState();
        expect(state.lastError).toBeNull();
        const needed = [settings.asrModelId, settings.ttsModelId, SPEAKER_MODEL_OPTION.id];
        return (
          !state.isDownloading && needed.every((modelId) => isModelInstalled(modelId, state.storage))
        );
      },
      { timeout: 9 * 60_000, intervals: [2000] }
    )
    .toBe(true);
  // The tests start with the settings of a new user
  await app.browser.background.evaluate(() => chrome.storage.local.clear());
  await app.close();
  writeFileSync(DONE, '');
});
