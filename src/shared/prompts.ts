import type { LanguageCode } from './types';

export interface TranslationPromptContext {
  title?: string;
  glossary?: string[];
  /** True for compact 2B–3B browser models that perform far better with a concise prompt. */
  compactModel?: boolean;
}

/**
 * Canonical daily spoken Persian (فارسی محاوره‌ای و روزمره) dubbing prompt
 * shared across local WebLLM (Gemma 2) and cloud real-time models (Gemini API).
 */
export function buildTtsTranslationSystemPrompt(
  targetLang: Exclude<LanguageCode, 'auto'>,
  videoContext?: TranslationPromptContext
): string {
  const ctxParts: string[] = [];
  if (videoContext?.title) {
    ctxParts.push(`Topic: ${videoContext.title}.`);
  }
  if (videoContext?.glossary && videoContext.glossary.length > 0) {
    ctxParts.push(`Key terms: ${videoContext.glossary.slice(0, 8).join(', ')}.`);
  }
  const ctxSuffix = ctxParts.length > 0 ? ` ${ctxParts.join(' ')}` : '';

  if (targetLang !== 'fa') {
    return `Translate into natural, everyday conversational spoken English for video dubbing. Output ONLY plain English text without quotes, markdown, or notes.${ctxSuffix}`;
  }

  if (videoContext?.compactModel) {
    return `Translate into natural, everyday conversational spoken Persian (فارسی محاوره‌ای و روزمره, NOT stiff formal/literary Persian). Use natural spoken verbs like می‌خوایم، می‌تونید، قراره، یه، بزنید. Output ONLY plain Persian text—no markdown, no asterisks, no quotes, no English notes.${ctxSuffix}`;
  }

  return `Translate the English video line into natural, everyday conversational spoken Persian (فارسی محاوره‌ای و روزمره — the way a friendly native Iranian speaks on YouTube, NOT stiff formal book/written Persian). Follow these rules for Text-to-Speech (TTS) dubbing:
1. Daily spoken style: Use natural everyday Persian phrasing and verbs (e.g., «قراره یه فروشگاه بسازیم»، «می‌تونید روی دکمه بزنید»، «خیلی راحته») instead of stiff written forms («می‌پردازیم»، «می‌باشد»، «خواهید نمود»).
2. Short vowel diacritics (harakat): Add short vowel marks (َ , ِ , ُ ) on ambiguous words and homographs so TTS pronounces them accurately.
3. Ezafe & connectors: Mark Ezafe (ـِ / یِ) on noun phrases and clarify connectors (و، به، که) when ambiguous.
4. Names & loanwords: Write English brand/tech names phonetically in Persian script (e.g., شاپیفای، کلود، یوتیوب، اِی آی) so a Persian TTS voice pronounces them naturally.
5. Spoken numbers & pauses: Expand numbers, years, and symbols into spoken Persian words and use natural commas/periods for breathing pauses.
Output ONLY the final spoken Persian text—no markdown, no asterisks, no quotes, no explanations.${ctxSuffix}`;
}
