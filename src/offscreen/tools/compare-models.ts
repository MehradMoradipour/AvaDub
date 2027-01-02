import type { LanguageCode, TargetLanguageCode } from '../../shared/languages';
import {
  addTranslation,
  type ComparisonState,
  NO_COMPARISON,
  pickLinesToCompare,
  type TranslationLog,
} from '../../shared/logs/translation-log';
import type { AvaDubSettings } from '../../shared/settings';
import type { Engine } from '../engine';

/** Translates the lines of the last video with several models, for the developer mode. */
export class ModelComparison {
  comparison: ComparisonState = NO_COMPARISON;

  constructor(private readonly engine: Engine) {}

  private setComparison(patch: Partial<ComparisonState>): void {
    this.comparison = { ...this.comparison, ...patch };
    this.engine.report.emitState({ comparison: this.comparison });
  }

  /** Runs the same lines through several translation models and adds the results to the log. */
  async compareModels(
    settings: AvaDubSettings,
    log: TranslationLog,
    modelIds: string[]
  ): Promise<void> {
    if (this.engine.modelMemory.isBusy) return;
    const lines = pickLinesToCompare(log);
    const cancelCount = this.engine.loader.cancelCount;
    const sourceLang = log.sourceLang === 'auto' ? 'en' : log.sourceLang;
    this.setComparison({ phase: 'running', done: 0, total: lines.length * modelIds.length });
    try {
      for (const mtModelId of modelIds) {
        this.setComparison({ modelId: mtModelId });
        // Only the translation is compared, so no voice is loaded
        await this.engine.loader.preloadModels(
          {
            ...settings,
            mtProvider: 'local',
            mtModelId,
            outputMode: 'subtitles',
            enableDubbing: false,
          },
          false
        );
        for (const { atSec, source } of lines) {
          if (cancelCount !== this.engine.loader.cancelCount) throw new Error('Cancelled');
          const start = performance.now();
          const text = await this.engine.translator.runTranslate(
            source,
            sourceLang as Exclude<LanguageCode, 'auto'>,
            log.targetLang as TargetLanguageCode,
            { title: log.video.title, glossary: log.video.glossary }
          );
          const ms = Math.round(performance.now() - start);
          addTranslation(
            log,
            { atMs: atSec * 1000, source },
            this.engine.report.models.mt.modelId,
            {
              text,
              ms,
            }
          );
          this.setComparison({ done: this.comparison.done + 1 });
        }
      }
      this.engine.logs.sendTranslationLog(log);
      this.setComparison({ phase: 'done' });
    } catch (err) {
      const isCancelled = cancelCount !== this.engine.loader.cancelCount;
      if (!isCancelled) {
        this.engine.report.lastError = err instanceof Error ? err.message : String(err);
        this.engine.report.log('error', 'comparison', this.engine.report.lastError);
        this.engine.report.emitState({ lastError: this.engine.report.lastError });
      }
      this.setComparison({ phase: isCancelled ? 'idle' : 'error' });
    } finally {
      if (!this.engine.isRunning) {
        this.engine.settings = settings;
        this.engine.modelMemory.unloadModels();
      }
    }
  }
}
