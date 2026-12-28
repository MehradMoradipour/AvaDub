import { findPreset, getGraphicsCardModel } from '../shared/presets';
import { findModelOption } from '../shared/tiers';
import type {
  AutoChoice,
  AutoPhase,
  AutoResult,
  AvaDubSettings,
  DeviceMemory,
  HardwareCapabilities,
} from '../shared/types';

/**
 * Seconds of work per second of speech that Auto accepts. At 1 the dub just keeps up while
 * nothing else runs. The rest is for the video, the browser and other programs.
 */
export const MAX_WORK = 0.7;

/** A computer sold with 8 GB reports a little less. */
const MIN_TOTAL_MB_FOR_LARGE_MODEL = 7000;
/** What the rest of the computer needs besides a large model. */
const SPARE_MB = 1000;
/** A loaded model is dropped when less than this is left. */
const LOW_MEMORY_MB = 500;

/**
 * Data the graphics card must read per second for Gemma 4 E2B. The model reads about 1.5 GB for
 * every piece of a word (the rest of the download is a table it looks words up in), and speech
 * needs about 6 pieces a second.
 */
const MIN_GRAPHICS_GB_PER_SECOND = (1.5 * 6) / MAX_WORK;

export interface AutoSteps {
  setPhase(phase: AutoPhase): void;
  detectHardware(): Promise<HardwareCapabilities>;
  isDownloaded(modelId: string): boolean;
  /** Downloads what is missing and loads it. */
  load(settings: AvaDubSettings): Promise<void>;
  /** Translates and speaks test sentences. Null when another model had to step in. */
  measureWork(settings: AvaDubSettings): Promise<number | null>;
  /** Gigabytes per second the graphics card can read. */
  measureGraphicsSpeed(): Promise<number>;
}

const REASONS = {
  lightNoGraphicsCard: {
    en: 'These models run on the processor and keep up with the video. The larger model needs a graphics card.',
    fa: 'این مدل‌ها روی پردازنده اجرا می‌شوند و به ویدیو می‌رسند. مدل بزرگ‌تر کارت گرافیک لازم دارد.',
  },
  lightLowMemory: {
    en: 'These models keep up with the video. There is not enough free memory for the larger model.',
    fa: 'این مدل‌ها به ویدیو می‌رسند. حافظه آزاد برای مدل بزرگ‌تر کافی نیست.',
  },
  lightSlowGraphicsCard: {
    en: 'These models keep up with the video. The graphics card is too slow for the larger model.',
    fa: 'این مدل‌ها به ویدیو می‌رسند. کارت گرافیک برای مدل بزرگ‌تر کند است.',
  },
  lightForNow: {
    en: 'These models keep up with the video. A larger model for better translation fits too.',
    fa: 'این مدل‌ها به ویدیو می‌رسند. یک مدل بزرگ‌تر برای ترجمه بهتر هم جا می‌شود.',
  },
  better: {
    en: 'The graphics card is fast enough for the more natural translation.',
    fa: 'کارت گرافیک برای ترجمه طبیعی‌تر به اندازه کافی سریع است.',
  },
  upgrade: {
    en: 'The graphics card looks fast enough. Auto tests the model after the download.',
    fa: 'کارت گرافیک به اندازه کافی سریع به نظر می‌رسد. بعد از دانلود، مدل امتحان می‌شود.',
  },
  subtitles: {
    en: 'The voice would fall behind the video on this computer, so only subtitles are shown.',
    fa: 'صدا در این رایانه از ویدیو عقب می‌ماند، پس فقط زیرنویس نشان داده می‌شود.',
  },
} as const;

/** True when a large model has room besides everything that already runs. */
export function hasRoomForModel(
  modelId: string,
  memory: DeviceMemory | null,
  isLoaded = false
): boolean {
  const option = findModelOption(modelId);
  if (option?.mtKind !== 'webllm' || !memory) return true;
  if (memory.totalMB < MIN_TOTAL_MB_FOR_LARGE_MODEL) return false;
  return memory.freeMB >= (isLoaded ? LOW_MEMORY_MB : option.approxMB + SPARE_MB);
}

/**
 * Finds the best setup that keeps up with a video on this computer. The small models are
 * tested first, so there is always a working setup. A large download is only offered, unless
 * `allowLargeDownload` is set.
 */
export async function chooseSetup(
  settings: AvaDubSettings,
  memory: DeviceMemory | null,
  allowLargeDownload: boolean,
  steps: AutoSteps
): Promise<{ settings: Partial<AvaDubSettings>; result: AutoResult }> {
  steps.setPhase('checking');
  const hardware = await steps.detectHardware();

  const test = async (presetId: string) => {
    const patch = { ...findPreset(presetId).apply(settings, hardware), autoMode: true };
    const candidate = { ...settings, ...patch };
    steps.setPhase('downloading');
    await steps.load(candidate);
    steps.setPhase('testing');
    return { patch, work: await steps.measureWork(candidate) };
  };
  const finish = (
    presetId: string,
    reason: AutoChoice['reason'],
    tested: { patch: Partial<AvaDubSettings>; work: number | null },
    upgrade: AutoChoice | null = null
  ) => ({
    settings: tested.patch,
    result: { presetId, reason, downloadMB: 0, workPerSpeechSecond: tested.work, upgrade },
  });

  const light = await test('light');
  if (light.work !== null && light.work > MAX_WORK) {
    return finish('subtitles-only', REASONS.subtitles, await test('subtitles-only'));
  }

  const largeModelId = getGraphicsCardModel(hardware);
  if (!largeModelId) return finish('light', REASONS.lightNoGraphicsCard, light);
  if (!hasRoomForModel(largeModelId, memory)) {
    return finish('light', REASONS.lightLowMemory, light);
  }

  if (!steps.isDownloaded(largeModelId) && !allowLargeDownload) {
    steps.setPhase('testing');
    if ((await steps.measureGraphicsSpeed()) < MIN_GRAPHICS_GB_PER_SECOND) {
      return finish('light', REASONS.lightSlowGraphicsCard, light);
    }
    return finish('light', REASONS.lightForNow, light, {
      presetId: 'better-translation',
      reason: REASONS.upgrade,
      downloadMB: findModelOption(largeModelId)?.approxMB ?? 0,
    });
  }

  const better = await test('better-translation');
  if (better.work !== null && better.work <= MAX_WORK) {
    return finish('better-translation', REASONS.better, better);
  }
  steps.setPhase('downloading');
  await steps.load({ ...settings, ...light.patch });
  return finish('light', REASONS.lightSlowGraphicsCard, light);
}
