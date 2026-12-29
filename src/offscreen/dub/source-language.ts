import type { LanguageCode } from '../../shared/languages';

/** The language of a caption track. YouTube also names regions, such as en-GB. */
export function resolveCaptionLang(rawLang?: string): Exclude<LanguageCode, 'auto'> {
  const norm = (rawLang || '').toLowerCase();
  if (norm === 'fa-af' || norm.startsWith('prs')) return 'prs';
  if (norm.startsWith('fa')) return 'fa';
  const prefix = norm.split('-')[0];
  const supported: Array<Exclude<LanguageCode, 'auto'>> = [
    'en', 'de', 'fr', 'es', 'ar', 'tr', 'ru', 'zh', 'ja', 'ko', 'it', 'pt', 'hi', 'fa', 'prs',
  ];
  return supported.find((c) => c === prefix) ?? 'en';
}

/** The language of a heard line, by its letters. */
export function guessScriptLang(text: string): Exclude<LanguageCode, 'auto'> {
  if (/[\u3040-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(text)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0600-\u06FF]/.test(text)) {
    return /[پچژگ]/.test(text) ? 'fa' : 'ar';
  }
  return 'en';
}
