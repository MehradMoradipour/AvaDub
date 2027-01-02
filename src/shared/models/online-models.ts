import type { CloudModelOption } from './model-option';

/** Google serves the 2.5 models only to accounts that used them before. */
export const GEMINI_TEXT_MODEL_OPTIONS: CloudModelOption[] = [
  {
    id: 'gemini-3.5-flash-lite',
    nameEn: 'Gemini 3.5 Flash-Lite · Fast ★',
    nameFa: 'Gemini 3.5 Flash-Lite · سریع ★',
  },
  {
    id: 'gemini-3.8-flash',
    nameEn: 'Gemini 3.8 Flash · Better Quality',
    nameFa: 'Gemini 3.8 Flash · کیفیت بهتر',
  },
  {
    id: 'gemini-2.5-flash-lite',
    nameEn: 'Gemini 2.5 Flash-Lite · Older Accounts',
    nameFa: 'Gemini 2.5 Flash-Lite · حساب‌های قدیمی',
  },
  {
    id: 'gemini-2.5-flash',
    nameEn: 'Gemini 2.5 Flash · Older Accounts',
    nameFa: 'Gemini 2.5 Flash · حساب‌های قدیمی',
  },
  {
    id: 'gemini-2.5-pro',
    nameEn: 'Gemini 2.5 Pro · Older Accounts, Paid',
    nameFa: 'Gemini 2.5 Pro · حساب‌های قدیمی، پولی',
  },
];

/** The 2.5 voices ended on 17 November 2026. These two took their place. */
export const GEMINI_TTS_MODEL_OPTIONS: CloudModelOption[] = [
  {
    id: 'gemini-3.8-flash-tts',
    nameEn: 'Gemini 3.8 Flash TTS',
    nameFa: 'Gemini 3.8 Flash TTS',
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    nameEn: 'Gemini 3.8 Flash-Lite TTS · Lighter',
    nameFa: 'Gemini 3.8 Flash-Lite TTS · سبک‌تر',
  },
];
