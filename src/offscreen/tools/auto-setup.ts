import { findModelOption } from '../../shared/models/find-model';
import { findPreset, getGraphicsCardModel } from '../../shared/models/presets';
import { type AvaDubSettings, pickSetup, type Setup, type UiLanguage } from '../../shared/settings';
import type {
  AutoChoice,
  AutoPhase,
  AutoResult,
  DeviceMemory,
  HardwareCapabilities,
} from '../../shared/types';

/**
 * Seconds of work per second of speech that Auto accepts. At 1 the dub just keeps up while
 * nothing else runs. The rest is for the video, the browser and other programs.
 */
export const MAX_WORK = 0.7;

/** A computer sold with 8 GB reports a little less. */
const MIN_TOTAL_MB_FOR_LARGE_MODEL = 7000;
/** From here on, the computer makes room by itself by moving other programs out of the memory. */
const ROOMY_TOTAL_MB = 15000;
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

type Text = Record<UiLanguage, string>;

const formatNumber = (value: number, language: UiLanguage) =>
  value.toLocaleString(language, { maximumFractionDigits: value < 10 ? 1 : 0 });

/** Builds a text in both languages. Numbers are written the way each language does. */
function write(
  en: (format: (value: number) => string) => string,
  fa: (format: (value: number) => string) => string
): Text {
  return {
    en: en((value) => formatNumber(value, 'en')),
    fa: fa((value) => formatNumber(value, 'fa')),
  };
}

const REASONS = {
  light: {
    en: 'These small models keep up with the video.',
    fa: 'این مدل‌های کوچک به ویدیو می‌رسند.',
  },
  better: {
    en: 'The graphics card is fast enough for the more natural translation.',
    fa: 'کارت گرافیک برای ترجمه طبیعی‌تر به اندازه کافی سریع است.',
  },
  subtitles: {
    en: 'The voice would fall behind the video on this computer, so only subtitles are shown.',
    fa: 'صدا در این رایانه از ویدیو عقب می‌ماند، پس فقط زیرنویس نشان داده می‌شود.',
  },
} satisfies Record<string, Text>;

/** What the person can do next. There is always one, so a test never ends without an answer. */
const NEXT_STEPS = {
  download: {
    en: 'Gemma 4 translates more naturally, and the graphics card looks fast enough. Auto tests it after the download.',
    fa: 'Gemma 4 طبیعی‌تر ترجمه می‌کند و کارت گرافیک به اندازه کافی سریع به نظر می‌رسد. بعد از دانلود، آزمایش می‌شود.',
  },
  downloadPerhaps: {
    en: 'Gemma 4 translates more naturally, but this graphics card may be too slow for it. Auto tests it after the download and goes back if it is.',
    fa: 'Gemma 4 طبیعی‌تر ترجمه می‌کند، ولی شاید برای این کارت گرافیک سنگین باشد. بعد از دانلود آزمایش می‌شود و اگر کند باشد، مدل‌های کوچک می‌مانند.',
  },
  noGraphicsCard: {
    en: 'The browser found no graphics card. If this computer has one, turn on graphics acceleration in the browser settings and test again. Without one, you can try “Balanced” by hand: NLLB-200 is slower but often better.',
    fa: 'مرورگر کارت گرافیکی پیدا نکرد. اگر این رایانه کارت گرافیک دارد، شتاب گرافیکی را در تنظیمات مرورگر روشن کنید و دوباره آزمایش کنید. بدون آن، می‌توانید «متعادل» را خودتان امتحان کنید: NLLB-200 کندتر است، ولی اغلب بهتر ترجمه می‌کند.',
  },
  best: {
    en: 'This is the best setup AvaDub has for this computer. There is nothing else to do.',
    fa: 'این بهترین حالت آواداب برای این رایانه است. کار دیگری لازم نیست.',
  },
  voiceByHand: {
    en: 'If you still want a voice, choose “Light”. The video then waits when the voice falls behind.',
    fa: 'اگر باز هم صدا می‌خواهید، «سبک» را انتخاب کنید. آن وقت ویدیو هر جا صدا عقب بماند صبر می‌کند.',
  },
  largeFailed: {
    en: 'The graphics card could not run Gemma 4. You can delete it under Installed Models.',
    fa: 'کارت گرافیک نتوانست Gemma 4 را اجرا کند. می‌توانید آن را از «مدل‌های نصب شده» حذف کنید.',
  },
} satisfies Record<string, Text>;

const toGB = (megabytes: number) => megabytes / 1024;

const describeSmallMemory = (totalMB: number): Text =>
  write(
    (n) =>
      `The larger translation model needs a computer with 8 GB of memory. This one has ${n(toGB(totalMB))} GB, so these models are the best choice.`,
    (n) =>
      `مدل ترجمه بزرگ‌تر به رایانه‌ای با ${n(8)} گیگابایت حافظه نیاز دارد. این رایانه ${n(toGB(totalMB))} گیگابایت دارد، پس همین مدل‌ها بهترین انتخاب‌اند.`
  );

const describeFullMemory = (freeMB: number, neededMB: number): Text =>
  write(
    (n) =>
      `Gemma 4 translates more naturally, but it needs ${n(toGB(neededMB))} GB of free memory and only ${n(toGB(freeMB))} GB are free now. Close other programs and test again.`,
    (n) =>
      `Gemma 4 طبیعی‌تر ترجمه می‌کند، ولی ${n(toGB(neededMB))} گیگابایت حافظه آزاد لازم دارد و الان فقط ${n(toGB(freeMB))} گیگابایت آزاد است. برنامه‌های دیگر را ببندید و دوباره آزمایش کنید.`
  );

const describeSlowGraphics = (speed: number): Text =>
  write(
    (n) =>
      `The larger model reads about ${n(MIN_GRAPHICS_GB_PER_SECOND)} GB per second and this graphics card manages ${n(speed)}. These models are the best choice here.`,
    (n) =>
      `مدل بزرگ‌تر در هر ثانیه حدود ${n(MIN_GRAPHICS_GB_PER_SECOND)} گیگابایت می‌خواند و این کارت گرافیک به ${n(speed)} می‌رسد. همین مدل‌ها اینجا بهترین انتخاب‌اند.`
  );

const describeSlowLargeModel = (work: number): Text =>
  write(
    (n) =>
      `Gemma 4 needed ${n(work)} seconds for one second of speech, which is too slow for a video. You can delete it under Installed Models.`,
    (n) =>
      `Gemma 4 برای هر ثانیه گفتار ${n(work)} ثانیه وقت گرفت که برای ویدیو کند است. می‌توانید آن را از «مدل‌های نصب شده» حذف کنید.`
  );

/** Free memory a model needs before it starts. */
function getNeededMB(approxMB: number, { totalMB }: DeviceMemory, isLoaded: boolean): number {
  if (isLoaded) return LOW_MEMORY_MB;
  return totalMB >= ROOMY_TOTAL_MB ? SPARE_MB : approxMB + SPARE_MB;
}

/** True when a large model has room besides everything that already runs. */
export function hasRoomForModel(
  modelId: string,
  memory: DeviceMemory | null,
  isLoaded = false
): boolean {
  const option = findModelOption(modelId);
  if (option?.mtKind !== 'webllm' || !memory) return true;
  if (memory.totalMB < MIN_TOTAL_MB_FOR_LARGE_MODEL) return false;
  return memory.freeMB >= getNeededMB(option.approxMB, memory, isLoaded);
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
  steps: AutoSteps,
  before: Setup = pickSetup(settings)
): Promise<{ settings: Partial<AvaDubSettings>; result: AutoResult }> {
  steps.setPhase('checking');
  const hardware = await steps.detectHardware();
  const largeModelId = getGraphicsCardModel(hardware);
  const graphicsSpeed = largeModelId ? await steps.measureGraphicsSpeed().catch(() => 0) : null;

  type Tested = { presetId: string; patch: Partial<AvaDubSettings>; work: number | null };
  const test = async (presetId: string): Promise<Tested> => {
    const patch = { ...findPreset(presetId).apply(settings, hardware), autoMode: true };
    const candidate = { ...settings, ...patch };
    steps.setPhase('downloading');
    await steps.load(candidate);
    steps.setPhase('testing');
    return { presetId, patch, work: await steps.measureWork(candidate) };
  };
  const finish = (
    { presetId, patch, work }: Tested,
    reason: Text,
    nextStep: Text,
    upgrade: AutoChoice | null = null
  ) => ({
    settings: patch,
    result: {
      presetId,
      reason,
      nextStep,
      downloadMB: 0,
      workPerSpeechSecond: work,
      upgrade,
      computer: { cores: hardware.hardwareConcurrency, memory, graphicsSpeed },
      before,
      after: pickSetup({ ...settings, ...patch }),
      testedAt: Date.now(),
    },
  });

  const light = await test('light');
  if (light.work !== null && light.work > MAX_WORK) {
    return finish(await test('subtitles-only'), REASONS.subtitles, NEXT_STEPS.voiceByHand);
  }
  const keepLight = (nextStep: Text, upgrade: AutoChoice | null = null) =>
    finish(light, REASONS.light, nextStep, upgrade);

  if (!largeModelId || graphicsSpeed === null) return keepLight(NEXT_STEPS.noGraphicsCard);
  const downloadMB = findModelOption(largeModelId)?.approxMB ?? 0;
  if (memory && memory.totalMB < MIN_TOTAL_MB_FOR_LARGE_MODEL) {
    return keepLight(describeSmallMemory(memory.totalMB));
  }
  if (memory && !hasRoomForModel(largeModelId, memory)) {
    return keepLight(describeFullMemory(memory.freeMB, getNeededMB(downloadMB, memory, false)));
  }

  if (!steps.isDownloaded(largeModelId) && !allowLargeDownload) {
    // The estimate is rough, so a card that is nearly fast enough gets the offer too
    if (graphicsSpeed < MIN_GRAPHICS_GB_PER_SECOND / 2) {
      return keepLight(describeSlowGraphics(graphicsSpeed));
    }
    const reason =
      graphicsSpeed < MIN_GRAPHICS_GB_PER_SECOND ? NEXT_STEPS.downloadPerhaps : NEXT_STEPS.download;
    return keepLight(reason, { presetId: 'better-translation', reason, downloadMB });
  }

  const better = await test('better-translation');
  if (better.work !== null && better.work <= MAX_WORK) {
    return finish(better, REASONS.better, NEXT_STEPS.best);
  }
  steps.setPhase('downloading');
  await steps.load({ ...settings, ...light.patch });
  return keepLight(
    better.work === null ? NEXT_STEPS.largeFailed : describeSlowLargeModel(better.work)
  );
}
