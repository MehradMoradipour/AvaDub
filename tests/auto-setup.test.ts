import { describe, expect, it } from 'vitest';
import { type AutoSteps, chooseSetup, hasRoomForModel } from '../src/offscreen/tools/auto-setup';
import { FIREFOX_MODEL_ID, NLLB_MODEL_ID } from '../src/shared/models/model-ids';
import { getGraphicsCardModel } from '../src/shared/models/presets';
import { type AvaDubSettings, DEFAULT_SETTINGS } from '../src/shared/settings';
import type { DeviceMemory, HardwareCapabilities } from '../src/shared/types';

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
      computer: { cores: 8, memory: MEMORY, graphicsSpeed: null },
    });
    expect(result.nextStep.en).toContain('found no graphics card');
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

  it('says why it offers no large model', async () => {
    const offer = async (options: { graphicsSpeed?: number; memory?: DeviceMemory }) => {
      const computer = createComputer({ work: () => 0.2, graphicsSpeed: options.graphicsSpeed });
      const { result } = await run(computer, options.memory);
      return { hasUpgrade: result.upgrade !== null, text: result.nextStep.en };
    };
    const slow = await offer({ graphicsSpeed: 5 });
    expect(slow).toMatchObject({ hasUpgrade: false, text: expect.stringContaining('manages 5') });
    const small = await offer({ memory: { totalMB: 4000, freeMB: 3000 } });
    expect(small).toMatchObject({ hasUpgrade: false, text: expect.stringContaining('8 GB') });
    const full = await offer({ memory: { totalMB: 8000, freeMB: 1500 } });
    expect(full).toMatchObject({
      hasUpgrade: false,
      text: expect.stringContaining('Close other programs'),
    });
    // The speed is only an estimate, so a card that is nearly fast enough gets the offer
    const doubtful = await offer({ graphicsSpeed: 8 });
    expect(doubtful).toMatchObject({
      hasUpgrade: true,
      text: expect.stringContaining('may be too slow'),
    });
  });

  it('offers the large model on a Mac with 16 GB that shows little free memory', async () => {
    // macOS fills the memory with files and gives it back when a program needs it
    const { result } = await run(createComputer({ work: () => 0.2 }), {
      totalMB: 16384,
      freeMB: 2500,
    });
    expect(result.upgrade?.presetId).toBe('better-translation');
  });

  it('always has a next step in both languages and names what it changed', async () => {
    const settings = { ...DEFAULT_SETTINGS, autoMode: false, mtModelId: NLLB_MODEL_ID };
    for (const work of [0.2, 1.4]) {
      const { steps } = createComputer({ work: () => work, hardware: { hasWebGPU: false } });
      const { result } = await chooseSetup(settings, MEMORY, false, steps);
      expect(result.nextStep.en).not.toBe('');
      expect(result.nextStep.fa).toMatch(/[\u0600-\u06FF]/);
      expect(result.before.mtModelId).toBe(NLLB_MODEL_ID);
      expect(result.after.mtModelId).toBe(FIREFOX_MODEL_ID);
      expect(result.after.outputMode).toBe(work > 1 ? 'subtitles' : 'dub-and-subtitles');
    }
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
