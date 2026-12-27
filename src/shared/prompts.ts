import type { LanguageCode } from './types';

export interface TranslationPromptContext {
  title?: string;
  glossary?: string[];
  /** True for compact 2B–3B browser models that perform far better with a concise prompt. */
  compactModel?: boolean;
}

/**
 * Canonical TTS-ready Persian translation prompt builder:
 * - For compact 2B–3B browser models (e.g. Gemma 2 2B): concise, strict plain-Persian
 *   instruction (prevents markdown/diacritic collapse; local persian-g2p.ts applies all
 *   5 harakat/Ezafe/number/loanword rules deterministically afterward).
 * - For large 9B+ local & Phase 2 real-time cloud models (Gemma 2 9B, Gemini Live, OpenAI):
 *   full 5-rule vocalized Persian TTS prompt.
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
    ctxParts.push(`Names: ${videoContext.glossary.slice(0, 8).join(', ')}.`);
  }
  const ctxSuffix = ctxParts.length > 0 ? ` ${ctxParts.join(' ')}` : '';

  if (targetLang !== 'fa') {
    return `Translate into natural, concise spoken English for a voice model. Output ONLY plain English text without quotes, markdown, or notes.${ctxSuffix}`;
  }

  if (videoContext?.compactModel) {
    return `Translate the English subtitle into natural, fluent spoken Persian (Farsi). Output ONLY plain Persian text. No markdown, no asterisks, no quotes, no English explanations, no repetition.${ctxSuffix}`;
  }

  return `Translate the English text into natural Persian for a Text-to-Speech (TTS) voice model. Pronunciation accuracy is more important than minimalist orthography. Follow these rules:
1. Short vowel diacritics (harakat): Add short vowel marks (َ , ِ , ُ ) where needed to prevent ambiguity in pronunciation and homographs.
2. Long vowels & vowel letters: Keep long vowels (ا، و، ی) clear and do not omit required letters.
3. Ezafe & connectors: Explicitly mark the ezafe (ـِ / یِ) on noun phrases and clarify vowels on conjunctions/particles (such as و، به، که) when pronunciation could be ambiguous.
4. Ambiguous words & loanwords: Disambiguate homographs, names, acronyms, and foreign/English words (spell out or phonetically guide them in Persian script so TTS reads them accurately).
5. TTS formatting: Use natural punctuation (commas, periods, dashes) for pauses and intonation; expand numbers, dates, and symbols into spoken Persian forms.
Output ONLY the final Persian TTS-ready text—no markdown, no asterisks, no quotes, no explanations.${ctxSuffix}`;
}
