/**
 * Loads every model that runs without a graphics card and uses it once. This downloads about
 * 4 GB, so it runs only on request: npm run test:e2e:models
 */
import { getRunningModelId } from '../../src/shared/models/find-model';
import { ASR_MODEL_OPTIONS } from '../../src/shared/models/listening-models';
import { TTS_MODEL_OPTIONS } from '../../src/shared/models/voice-models';
import { expect, test } from '../fixtures';

test.describe.configure({ mode: 'parallel' });

for (const { id, nameEn, lang, store } of TTS_MODEL_OPTIONS) {
  // The voices of the browser need the operating system
  if (store === 'built-in') continue;
  test(`speaks: ${nameEn}`, async ({ app }) => {
    const answer = await app.send({
      type: 'AVADUB_PREVIEW_VOICE',
      voiceId: id,
      targetLang: lang === 'en' ? 'en' : 'fa',
      rate: 1,
      volume: 1,
    });
    expect(answer).toEqual({ ok: true });
    await expect.poll(async () => (await app.getRecording()).clips.length).toBe(1);
    const [clip] = (await app.getRecording()).clips;
    expect(clip.seconds).toBeGreaterThan(1);
    expect(clip.crossings).toBeGreaterThan(300);
  });
}

for (const { id, nameEn, lang } of ASR_MODEL_OPTIONS) {
  // The test video is in English, so the models of other languages are only loaded
  const hearsVideo = lang === 'en' || lang === 'multi';
  test(`${hearsVideo ? 'listens' : 'loads'}: ${nameEn}`, async ({ app }) => {
    // Without a graphics card, the largest models need some minutes for one sentence
    test.setTimeout(12 * 60_000);
    await app.change({ asrModelId: id, outputMode: 'subtitles', enableDubbing: false });
    const { settings } = await app.getState();
    await app.send({ type: 'AVADUB_PRELOAD_MODELS', settings });
    await expect
      .poll(async () => (await app.getState()).state.isDownloading, { timeout: 5 * 60_000 })
      .toBe(false);
    const { state } = await app.getState();
    expect(state.lastError).toBeNull();
    const modelId = getRunningModelId(id, state.hardware!.hasWebGPU);
    expect(state.models.asr).toMatchObject({ modelId, status: 'ready' });
    if (!hearsVideo) return;

    await app.openVideo('no-captions');
    await app.startDub(1, 6 * 60_000);
    const { recentSubtitles } = (await app.getState()).state;
    expect(recentSubtitles.map(({ sourceText }) => sourceText).join(' ')).toMatch(
      /americans|country|ask/i
    );
  });
}
