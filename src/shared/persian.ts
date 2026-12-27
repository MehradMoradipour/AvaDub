const WHISPER_NOISE_PATTERNS: RegExp[] = [
  /^\[(?:music|applause|laughter|silence|blank_audio|inaudible|noise|sound)\]$/i,
  /^\((?:music|applause|laughter|silence|inaudible|cheering)\)$/i,
  /^♪+[\s♪]*$/,
  /^(?:thank you for watching\.?|thanks for watching\.?|please subscribe\.?)$/i,
  /^[\s.,!?;:\-–—…]+$/,
];

/**
 * Normalizes Persian (Farsi) text for clean RTL display and accurate Piper TTS phonemization.
 */
export function normalizePersianText(input: string): string {
  if (!input) return '';

  return (
    input
      // Normalize Arabic forms of Yeh & Kaf to standard Persian Unicode characters
      .replace(/\u064A/g, '\u06CC') // ي -> ی
      .replace(/\u0649/g, '\u06CC') // ى -> ی
      .replace(/\u0643/g, '\u06A9') // ك -> ک
      .replace(/\u06C0/g, '\u0647\u200C\u06CC') // ۀ -> ه‌ی
      // Normalize Persian/Arabic comma & question mark spacing
      .replace(/\s+([،؛؟!.])/g, '$1')
      // Normalize common verb prefixes (می / نمی) with half-space (ZWNJ)
      .replace(/(^|\s)(ن?می)\s+(?=[آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی])/g, '$1$2\u200C')
      // Collapse repeated half-spaces and whitespace
      .replace(/\u200C{2,}/g, '\u200C')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Filters out common Whisper silence hallucinations and non-speech markers.
 */
export function cleanAsrTranscript(raw: string): string {
  const trimmed = raw
    .replace(/\[[^\]]*(?:music|applause|laughter|blank_audio|silence)[^\]]*\]/gi, ' ')
    .replace(/\([^)]*(?:music|applause|laughter|silence)[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!trimmed || trimmed.length < 2) {
    return '';
  }

  for (const pattern of WHISPER_NOISE_PATTERNS) {
    if (pattern.test(trimmed)) {
      return '';
    }
  }

  // Filter repetitive hallucination loops like "you you you you you"
  const words = trimmed.split(/\s+/);
  if (words.length >= 5) {
    const unique = new Set(words.map((w) => w.toLowerCase()));
    if (unique.size === 1) {
      return '';
    }
  }

  return trimmed;
}

export function isRtlLanguage(lang: string): boolean {
  const normalized = lang.toLowerCase();
  return (
    normalized === 'fa' ||
    normalized.startsWith('fa-') ||
    normalized === 'pes_arab' ||
    normalized === 'ar' ||
    normalized === 'he' ||
    normalized === 'ur'
  );
}

export function detectTextDirection(text: string): 'rtl' | 'ltr' {
  const rtlMatches = text.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g);
  const latinMatches = text.match(/[A-Za-z]/g);
  const rtlCount = rtlMatches ? rtlMatches.length : 0;
  const latinCount = latinMatches ? latinMatches.length : 0;
  return rtlCount >= latinCount && rtlCount > 0 ? 'rtl' : 'ltr';
}
