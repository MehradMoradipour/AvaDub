import { describe, expect, it } from 'vitest';
import { type AutoSteps, chooseSetup, hasRoomForModel } from '../src/offscreen/auto-setup';
import { getGraphicsCardModel } from '../src/shared/presets';
import { FIREFOX_MODEL_ID } from '../src/shared/tiers';
import {
  type AvaDubSettings,
  DEFAULT_SETTINGS,
  type DeviceMemory,
  type HardwareCapabilities,
} from '../src/shared/types';

const HARDWARE: HardwareCapabilities = {
  hasWebGPU: true,
  hasShaderF16: true,
  deviceMemoryGB: 8,
  hardwareConcurrency: 8,
};
const LARGE_MODEL = getGraphicsCardModel(HARDWARE) as string;
const MEMORY: DeviceMemory = { totalMB: 16000, freeMB: 9000 };

/** A computer on which every setup takes the given work per second of speech. */
function createComputer(options: {
  work: (settings: AvaDubSettings) => number | null;
  hardware?: Partial<HardwareCapabilities>;
  graphicsSpeed?: number;
  hasLargeModel?: boolean;
}) {
  const loaded: string[] = [];
  const phases: string[] = [];
  const steps: AutoSteps = {
    setPhase: (phase) => phases.push(phase),
    detectHardware: async () => ({ ...HARDWARE, ...options.hardware }),
    isDownloaded: () => Boolean(options.hasLargeModel),
    load: async ({ mtModelId }) => {
      loaded.push(mtModelId);
    },
    measureWork: async (settings) => options.work(settings),
    measureGraphicsSpeed: async () => options.graphicsSpeed ?? 50,
  };
  return { steps, loaded, phases };
}

const run = (
  computer: ReturnType<typeof createComputer>,
  memory: DeviceMemory | null = MEMORY,
  allowLargeDownload = false
) => chooseSetup(DEFAULT_SETTINGS, memory, allowLargeDownload, computer.steps);

describe('Auto setup', () => {
  it('takes the small models without a graphics card', async () => {
    const { result, settings } = await run(
      createComputer({ work: () => 0.2, hardware: { hasWebGPU: false } })
    );
    expect(result).toMatchObject({
      presetId: 'light',
      workPerSpeechSecond: 0.2,
      upgrade: null,
    });
    expect(settings).toMatchObject({ autoMode: true, mtModelId: FIREFOX_MODEL_ID });
  });

  it('leaves the voice out when it cannot keep up', async () => {
    const { result, settings } = await run(
      createComputer({ work: ({ enableDubbing }) => (enableDubbing ? 1.4 : 0.05) })
    );
    expect(result.presetId).toBe('subtitles-only');
    expect(settings.outputMode).toBe('subtitles');
  });

  it('offers a large model but does not download it without a yes', async () => {
    const computer = createComputer({ work: () => 0.2 });
    const { result } = await run(computer);
    expect(result.presetId).toBe('light');
    expect(result.upgrade?.presetId).toBe('better-translation');
    expect(result.upgrade?.downloadMB).toBeGreaterThan(1000);
    expect(computer.loaded).toEqual([FIREFOX_MODEL_ID]);
  });

  it('offers no large model for a slow graphics card or little memory', async () => {
    const slow = await run(createComputer({ work: () => 0.2, graphicsSpeed: 5 }));
    expect(slow.result.upgrade).toBeNull();
    const small = { totalMB: 8000, freeMB: 1500 };
    const full = await run(createComputer({ work: () => 0.2 }), small);
    expect(full.result.upgrade).toBeNull();
  });

  it('tests a large model after the download and keeps it only when it is fast enough', async () => {
    const work = (large: number | null) => (settings: AvaDubSettings) =>
      settings.mtModelId === LARGE_MODEL ? large : 0.2;

    const fast = await run(createComputer({ work: work(0.5) }), MEMORY, true);
    expect(fast.result.presetId).toBe('better-translation');
    expect(fast.settings.mtModelId).toBe(LARGE_MODEL);

    for (const large of [1.2, null]) {
      const slow = createComputer({ work: work(large), hasLargeModel: true });
      const { result, settings } = await run(slow);
      expect(result).toMatchObject({ presetId: 'light', workPerSpeechSecond: 0.2 });
      expect(settings.mtModelId).toBe(FIREFOX_MODEL_ID);
      expect(slow.loaded.at(-1)).toBe(FIREFOX_MODEL_ID);
    }
  });

  it('checks the free memory only for large models', () => {
    const little = { totalMB: 8000, freeMB: 900 };
    expect(hasRoomForModel(FIREFOX_MODEL_ID, little)).toBe(true);
    expect(hasRoomForModel(LARGE_MODEL, little)).toBe(false);
    // It already sits in the memory, so the free part may be smaller
    expect(hasRoomForModel(LARGE_MODEL, little, true)).toBe(true);
    expect(hasRoomForModel(LARGE_MODEL, null)).toBe(true);
  });
});
