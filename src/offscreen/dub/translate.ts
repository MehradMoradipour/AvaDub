import { openaiTranslateText } from '../../engines/online/cloud-providers';
import { geminiTranslateText } from '../../engines/online/gemini-engine';
import { mergeGlossaryTerms, translateWithGlossary } from '../../shared/glossary';
import type { LanguageCode, TargetLanguageCode } from '../../shared/languages';
import type { Engine } from '../engine';
import { WorkerResetError } from '../models/worker-channel';

/** Sends one line to the chosen translator. */
export class Translator {
  /** Usual translations of the user's own words, to find them in a line. */
  glossaryWords = new Map<string, Promise<string>>();

  constructor(private readonly engine: Engine) {}

  async runTranslate(
    text: string,
    sourceLang: Exclude<LanguageCode, 'auto'>,
    targetLang: TargetLanguageCode,
    videoContext?: { title?: string; glossary?: string[] }
  ): Promise<string> {
    const hasEnded = this.engine.preparer.watchLine();
    const mergedGlossary = mergeGlossaryTerms(
      this.engine.settings.customGlossaryText,
      videoContext?.glossary
    );
    const enrichedContext =
      videoContext?.title || mergedGlossary.length > 0
        ? { title: videoContext?.title, glossary: mergedGlossary }
        : undefined;

    if (this.engine.settings.mtProvider === 'gemini') {
      if (Date.now() < this.engine.limits.geminiTextCooldownUntil) {
        return '';
      }
      try {
        const model = this.engine.settings.geminiModelId || 'gemini-2.5-flash-lite';
        this.engine.limits.recordApiCall('gemini', model);
        return await geminiTranslateText(
          this.engine.settings.geminiApiKey,
          text,
          sourceLang,
          targetLang,
          enrichedContext,
          model
        );
      } catch (err) {
        if (hasEnded()) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (this.engine.limits.handleGeminiFailure('mt', msg)) return '';
        throw err;
      }
    }
    if (this.engine.settings.mtProvider === 'openai') {
      this.engine.limits.recordApiCall('openai', 'gpt-4o-mini');
      return openaiTranslateText(
        this.engine.settings.openaiApiKey,
        text,
        sourceLang,
        targetLang,
        enrichedContext
      );
    }
    await this.engine.loader.mtWorker.ensure();
    const translate = async (line: string) => {
      if (hasEnded()) throw new WorkerResetError('The dub has ended');
      return this.engine.loader.mtWorker.call<string>({
        type: 'TRANSLATE',
        text: line,
        sourceLang,
        targetLang,
        videoContext: enrichedContext,
      });
    };
    return translateWithGlossary(
      text,
      this.engine.settings.customGlossaryText,
      translate,
      (word) => {
        let translation = this.glossaryWords.get(word);
        if (!translation) {
          translation = translate(word);
          this.glossaryWords.set(word, translation);
          // A failed attempt is not kept
          translation.catch(() => this.glossaryWords.delete(word));
        }
        return translation;
      }
    );
  }
}
