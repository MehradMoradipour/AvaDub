import { isPersianLanguage } from '../../shared/languages';
import type { RuntimeMessage } from '../../shared/messages';
import { isModelInstalled } from '../../shared/models/model-needs';
import type { AvaDubSettings, Setup } from '../../shared/settings';
import type { AutoPhase, AutoResult, AutoState, DeviceMemory } from '../../shared/types';
import type { Engine } from '../engine';
import { type AutoSteps, chooseSetup } from './auto-setup';
import { measureGraphicsSpeed } from './graphics-speed';

/** Average speed of a speaker, to turn the test lines into seconds. */
const SPOKEN_WORDS_PER_SECOND = 2.5;
/** Lines for the speed test of Auto. The first one only warms the models up. */
const TEST_LINES = {
  en: [
    'Hello everyone, and welcome back to the channel.',
    'Today I want to show you how a small team can build something great.',
    'We started with a simple idea, and after three months it was ready.',
    "If you have any questions, write them in the comments and I'll answer.",
    'The most important part is that you never stop learning.',
  ],
  fa: [
    'سلام به همه، به کانال ما خوش آمدید.',
    'امروز می‌خواهم نشان بدهم که یک تیم کوچک چطور می‌تواند کار بزرگی بکند.',
    'ما با یک ایده ساده شروع کردیم و بعد از سه ماه آماده شد.',
    'اگر سؤالی دارید، در نظرها بنویسید تا جواب بدهم.',
    'مهم‌ترین نکته این است که هیچ وقت یادگیری را متوقف نکنید.',
  ],
};

/** The Auto test: finds the best models that keep up with a video on this computer. */
export class AutoTest {
  auto: AutoState | null = null;

  constructor(private readonly engine: Engine) {}

  private setAuto(phase: AutoPhase, result: AutoResult | null = null): void {
    this.auto = { phase, result };
    this.engine.report.emitState({ auto: this.auto });
  }

  /** Finds the best setup for this computer. The background worker saves it. */
  async runAuto(
    settings: AvaDubSettings,
    before: Setup,
    memory: DeviceMemory | null,
    allowLargeDownload: boolean
  ): Promise<void> {
    if (this.engine.modelMemory.isBusy) return;
    const cancelCount = this.engine.loader.cancelCount;
    const stopIfCancelled = () => {
      if (cancelCount !== this.engine.loader.cancelCount) throw new Error('Cancelled');
    };
    try {
      const steps: AutoSteps = {
        setPhase: (phase) => this.setAuto(phase),
        detectHardware: () => this.engine.modelMemory.detectHardware(),
        isDownloaded: (modelId) => isModelInstalled(modelId, this.engine.modelMemory.storage),
        load: async (candidate) => {
          stopIfCancelled();
          await this.engine.loader.preloadModels(candidate, false);
          stopIfCancelled();
        },
        measureWork: (candidate) => this.measureWork(candidate, stopIfCancelled),
        measureGraphicsSpeed,
      };
      const choice = await chooseSetup(settings, memory, allowLargeDownload, steps, before);
      this.engine.report.log('info', 'auto', 'Setup chosen', {
        preset: choice.result.presetId,
        workPerSpeechSecond: choice.result.workPerSpeechSecond,
        upgrade: choice.result.upgrade?.presetId ?? 'none',
      });
      await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_AUTO_DONE',
        settings: choice.settings,
        result: choice.result,
      } satisfies RuntimeMessage);
      this.setAuto('done', choice.result);
    } catch (err) {
      if (cancelCount !== this.engine.loader.cancelCount) {
        this.setAuto('idle');
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.engine.report.lastError = msg;
      this.engine.report.log('error', 'auto', msg);
      this.engine.report.emitState({ lastError: msg });
      this.setAuto('error');
    }
  }

  /** Seconds of work per second of speech, measured like a video with captions. */
  private async measureWork(
    settings: AvaDubSettings,
    stopIfCancelled: () => void
  ): Promise<number | null> {
    const isPersian = isPersianLanguage(settings.targetLang);
    const [warmUp, ...lines] = isPersian ? TEST_LINES.en : TEST_LINES.fa;
    const process = async (line: string) => {
      const text = await this.engine.translator.runTranslate(
        line,
        isPersian ? 'en' : 'fa',
        settings.targetLang
      );
      if (settings.enableDubbing) {
        await this.engine.speech.runSynthesizeWav(
          text,
          settings.targetLang,
          settings.ttsModelId,
          settings.dubRate
        );
      }
      stopIfCancelled();
    };
    await process(warmUp);
    const start = performance.now();
    for (const line of lines) await process(line);
    const workSeconds = (performance.now() - start) / 1000;
    if (this.engine.report.models.mt.modelId !== settings.mtModelId) return null;
    const words = lines.join(' ').split(' ').length;
    return Math.round((workSeconds / (words / SPOKEN_WORDS_PER_SECOND)) * 100) / 100;
  }
}
