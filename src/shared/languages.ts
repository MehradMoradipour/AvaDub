export type LanguageCode =
  | 'auto'
  | 'en'
  | 'de'
  | 'fr'
  | 'es'
  | 'ar'
  | 'tr'
  | 'ru'
  | 'zh'
  | 'ja'
  | 'ko'
  | 'it'
  | 'pt'
  | 'hi'
  | 'fa'
  | 'prs';

export type TargetLanguageCode = 'fa' | 'prs' | 'en';

export function isPersianLanguage(lang: string): boolean {
  const norm = lang.toLowerCase();
  return norm === 'fa' || norm === 'prs' || norm.startsWith('fa-');
}

export const NLLB_LANG_CODES: Record<Exclude<LanguageCode, 'auto'>, string> = {
  en: 'eng_Latn',
  de: 'deu_Latn',
  fr: 'fra_Latn',
  es: 'spa_Latn',
  ar: 'arb_Arab',
  tr: 'tur_Latn',
  ru: 'rus_Cyrl',
  zh: 'zho_Hans',
  ja: 'jpn_Jpan',
  ko: 'kor_Hang',
  it: 'ita_Latn',
  pt: 'por_Latn',
  hi: 'hin_Deva',
  fa: 'pes_Arab', // Western / Iranian Persian
  prs: 'prs_Arab', // Eastern / Afghan Dari
};

export const WHISPER_LANG_NAMES: Record<Exclude<LanguageCode, 'auto'>, string> = {
  en: 'english',
  de: 'german',
  fr: 'french',
  es: 'spanish',
  ar: 'arabic',
  tr: 'turkish',
  ru: 'russian',
  zh: 'chinese',
  ja: 'japanese',
  ko: 'korean',
  it: 'italian',
  pt: 'portuguese',
  hi: 'hindi',
  fa: 'persian',
  prs: 'persian',
};

export const ENGLISH_LANG_LABELS: Record<LanguageCode, string> = {
  auto: 'the spoken language',
  en: 'English',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  ar: 'Arabic',
  tr: 'Turkish',
  ru: 'Russian',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  it: 'Italian',
  pt: 'Portuguese',
  hi: 'Hindi',
  fa: 'Iranian Persian (fa-IR)',
  prs: 'Afghan Dari Persian (fa-AF)',
};

export const SOURCE_LANGUAGE_LIST: LanguageCode[] = [
  'auto',
  'en',
  'de',
  'fr',
  'es',
  'ar',
  'tr',
  'ru',
  'zh',
  'ja',
  'ko',
  'it',
  'pt',
  'hi',
  'fa',
  'prs',
];

export const TARGET_LANGUAGE_LIST: TargetLanguageCode[] = ['fa', 'prs', 'en'];
