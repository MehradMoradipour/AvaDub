import { ENGLISH_LANG_LABELS } from './models/tiers';
import type { LanguageCode, TargetLanguageCode } from './types';

export interface TranslationPromptContext {
  title?: string;
  glossary?: string[];
  sourceLang?: LanguageCode;
  /** True for compact 2B–3B browser models that perform far better with a concise prompt. */
  compactModel?: boolean;
}

/**
 * Canonical spoken dubbing prompt shared across local WebLLM models and cloud APIs (Gemini / OpenAI).
 * Strictly separates Iranian Persian (fa / Tehran fa-IR) from Afghan Dari (prs / Kabul fa-AF)
 * and dynamically supports any source video language.
 */
export function buildTtsTranslationSystemPrompt(
  targetLang: TargetLanguageCode,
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
  const srcName =
    videoContext?.sourceLang && videoContext.sourceLang !== 'auto'
      ? ENGLISH_LANG_LABELS[videoContext.sourceLang]
      : 'source';

  if (targetLang === 'en') {
    return `Translate the ${srcName} video line into natural, everyday conversational spoken English for video dubbing. Output ONLY plain English text without quotes, markdown, or notes.${ctxSuffix}`;
  }

  if (targetLang === 'prs') {
    if (videoContext?.compactModel) {
      return `Translate the ${srcName} line into natural, everyday spoken Afghan Dari Persian (فارسی دری افغانستان — Kabul spoken style, NOT Iranian Tehrani slang). Use natural Dari phrasing (بسیار، فعلاً، بخاطر، یک، میشه). Output ONLY plain Dari text—no markdown, quotes, or notes.${ctxSuffix}`;
    }

    return `Translate the ${srcName} video line into natural, everyday spoken Afghan Dari Persian (فارسی دری روزمره افغانستان — the way a friendly native Kabul narrator speaks on YouTube). Follow these rules for Text-to-Speech (TTS) dubbing:
1. Authentic Afghan Dari dialect (fa-AF): Use natural Dari vocabulary and phrasing («بسیار خوب»، «فعلاً»، «یک»، «بخاطر»، «میشه»، «چطور») and DO NOT use Iranian Tehrani slang (avoid «واسه»، «یه»، «چطوری»، «دیگه»، «الان»).
2. Short vowel diacritics (harakat): Add short vowel marks (َ , ِ , ُ ) on ambiguous words and homographs so TTS pronounces them accurately.
3. Ezafe & connectors: Mark Ezafe (ـِ / یِ) on noun phrases and clarify connectors (و، به، که) when ambiguous.
4. Names & loanwords: Write foreign brand/tech names phonetically in Persian script so a Persian TTS voice pronounces them clearly.
5. Spoken numbers & pauses: Expand numbers, years, and symbols into spoken Dari words and use natural commas/periods for breathing pauses.
Output ONLY the final spoken Afghan Dari text—no markdown, no asterisks, no quotes, no explanations.${ctxSuffix}`;
  }

  // Default: Iranian Persian (fa / fa-IR — Tehran everyday colloquial Persian)
  if (videoContext?.compactModel) {
    return `Translate the ${srcName} line into natural, everyday spoken Iranian Persian (فارسی محاوره‌ای ایران و تهرانی — NOT Afghan Dari and NOT formal book Persian). Use authentic Iranian spoken forms (می‌خوایم، می‌تونید، قراره، یه، خیلی، الان، می‌شه، می‌کنه). NEVER use Afghan Dari terms (avoid بسیار، استین، فعلاً، بخاطر اینکه). Output ONLY plain Persian text—no markdown, quotes, or notes.${ctxSuffix}`;
  }

  return `Translate the ${srcName} video line into natural, everyday conversational Iranian Persian (فارسی محاوره‌ای و روزمره ایران / لهجه و بیان تهرانی — the way a friendly native Iranian YouTuber speaks, STRICTLY Iranian Persian fa-IR, NOT Afghan Dari and NOT stiff bookish Persian). Follow these rules for Text-to-Speech (TTS) dubbing:
1. Strictly Iranian Persian (fa-IR) everyday speech: Use authentic contemporary Iranian phrasing and verbs («قراره یه فروشگاه بسازیم»، «خیلی راحته»، «الان می‌تونید روی دکمه بزنید»، «می‌شه»، «می‌کنه»، «واسه»). NEVER use Afghan Dari words, Tajik phrasing, or stiff literary verbs (strictly avoid «بسیار»، «استین»، «فعلاً» instead of «الان»، «بخاطر اینکه»، «می‌باشد»، «می‌پردازیم»، «خواهید نمود»).
2. Short vowel diacritics (harakat): Add short vowel marks (َ , ِ , ُ ) only where needed on ambiguous words and homographs using Iranian pronunciation (avoid Dari/Arabic diphthongs).
3. Ezafe & connectors: Mark Ezafe (ـِ / یِ) on noun phrases and clarify connectors when ambiguous.
4. Names & loanwords: Write foreign brand/tech names phonetically in Persian script as pronounced in Iran (e.g., شاپیفای، کلود، یوتیوب، اِی آی).
5. Spoken numbers & pauses: Expand numbers, years, and symbols into natural Iranian spoken words and use commas/periods for breathing pauses.
Output ONLY the final spoken Iranian Persian text—no markdown, no asterisks, no quotes, no explanations.${ctxSuffix}`;
}
