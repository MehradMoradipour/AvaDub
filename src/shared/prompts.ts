import type { LanguageCode } from './types';

export interface TranslationPromptContext {
  title?: string;
  glossary?: string[];
}

/**
 * Canonical 5-rule TTS-ready Persian translation prompt shared across ALL
 * real-time and local LLM / speech translation engines (WebLLM Gemma 2 2B/9B,
 * and Phase 2 Gemini Live / OpenAI / Ollama adapters).
 */
export function buildTtsTranslationSystemPrompt(
  targetLang: Exclude<LanguageCode, 'auto'>,
  videoContext?: TranslationPromptContext
): string {
  const ctxParts: string[] = [];
  if (videoContext?.title) {
    ctxParts.push(`Video topic: ${videoContext.title}.`);
  }
  if (videoContext?.glossary && videoContext.glossary.length > 0) {
    ctxParts.push(
      `Key names/terms in this video (transliterate phonetically into Persian script for accurate TTS pronunciation): ${videoContext.glossary.slice(0, 10).join(', ')}.`
    );
  }
  const ctxSuffix = ctxParts.length > 0 ? `\nContext: ${ctxParts.join(' ')}` : '';

  if (targetLang !== 'fa') {
    return `Translate into natural, concise spoken English for a Text-to-Speech (TTS) voice model. Use natural punctuation for pauses and expand ambiguous symbols into spoken English. Output ONLY the final English text—no quotes or notes.${ctxSuffix}`;
  }

  return `Translate the English text into natural Persian for a Text-to-Speech (TTS) voice model. Pronunciation accuracy is more important than minimalist orthography. Follow these rules:
1. Short vowel diacritics (harakat): Add short vowel marks (َ , ِ , ُ ) where needed to prevent ambiguity in pronunciation and homographs.
2. Long vowels & vowel letters: Keep long vowels (ا، و، ی) clear and do not omit required letters.
3. Ezafe & connectors: Explicitly mark the ezafe (ـِ / یِ) on noun phrases and clarify vowels on conjunctions/particles (such as و، به، که) when pronunciation could be ambiguous.
4. Ambiguous words & loanwords: Disambiguate homographs, names, acronyms, and foreign/English words (spell out or phonetically guide them in Persian script so TTS reads them accurately).
5. TTS formatting: Use natural punctuation (commas, periods, dashes) for pauses and intonation; expand numbers, dates, and symbols into spoken Persian forms.
Output ONLY the final Persian TTS-ready text—no quotes, no explanations, no English.${ctxSuffix}`;
}
