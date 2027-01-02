import type { LanguageCode } from '../languages';

export interface ChromeTranslatorSession {
  translate(input: string): Promise<string>;
  destroy?: () => void;
}

export interface ChromeTranslatorApi {
  availability(options: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<'readily' | 'available' | 'downloadable' | 'downloading' | 'unavailable'>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<ChromeTranslatorSession>;
}

export function getChromeTranslatorApi(): ChromeTranslatorApi | null {
  const g = globalThis as unknown as { Translator?: ChromeTranslatorApi };
  return g.Translator ?? null;
}

/**
 * Lightweight zero-dependency feature probe for Chrome's built-in Translator API.
 * Kept separate from local-translator.ts so offscreen.ts never bundles @huggingface/transformers.
 */
export async function checkChromeTranslatorSupport(
  sourceLang: Exclude<LanguageCode, 'auto'> = 'en',
  targetLang: Exclude<LanguageCode, 'auto'> = 'fa'
): Promise<boolean> {
  const api = getChromeTranslatorApi();
  if (!api || typeof api.availability !== 'function') return false;
  try {
    const status = await api.availability({
      sourceLanguage: sourceLang,
      targetLanguage: targetLang,
    });
    return status !== 'unavailable';
  } catch {
    return false;
  }
}
