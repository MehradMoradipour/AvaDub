const WHISPER_NOISE_PATTERNS: RegExp[] = [
  /^\[(?:music|applause|laughter|silence|blank_audio|inaudible|noise|sound)\]$/i,
  /^\((?:music|applause|laughter|silence|inaudible|cheering)\)$/i,
  /^♪+[\s♪]*$/,
  /^(?:you|thank you|thank you\.|thanks\.|bye\.|thank you for watching\.?|thanks for watching\.?|please subscribe\.?)$/i,
  /^[\s.,!?;:\-–—…]+$/,
];

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/**
 * Removes obvious NLLB/Whisper repetition loops (e.g. "و این و این و این").
 */
export function stripRepetitionLoops(text: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 6) return text.trim();

  // Collapse consecutive identical 1-3 word phrases repeated 3+ times
  for (let n = 1; n <= 3; n++) {
    const out: string[] = [];
    let i = 0;
    while (i < words.length) {
      const gram = words.slice(i, i + n).join(' ');
      let repeats = 1;
      while (
        i + repeats * n + n <= words.length &&
        words.slice(i + repeats * n, i + (repeats + 1) * n).join(' ') === gram
      ) {
        repeats++;
      }
      if (repeats >= 3) {
        out.push(...words.slice(i, i + n));
        i += repeats * n;
      } else {
        out.push(words[i]);
        i += 1;
      }
    }
    if (out.length < words.length) {
      return out.join(' ').trim();
    }
  }

  return text.trim();
}

/**
 * Normalizes Persian (Farsi) text for clean RTL display and accurate Piper TTS phonemization.
 */
export function normalizePersianText(input: string): string {
  if (!input) return '';

  return stripRepetitionLoops(
    input
      // Normalize Arabic forms of Yeh, Kaf, and Alef variants to standard Persian Unicode
      .replace(/\u064A/g, '\u06CC') // ي -> ی
      .replace(/\u0649/g, '\u06CC') // ى -> ی
      .replace(/\u0643/g, '\u06A9') // ك -> ک
      .replace(/\u06C0/g, '\u0647\u200C\u06CC') // ۀ -> ه‌ی
      .replace(/\u0629/g, '\u0647') // ة -> ه
      // Normalize Persian/Arabic comma & question mark spacing
      .replace(/\s+([،؛؟!.])/g, '$1')
      // Normalize common verb prefixes (می / نمی) and plural suffix (ها) with ZWNJ half-space
      .replace(/(^|\s)(ن?می)\s+(?=[آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی])/g, '$1$2\u200C')
      .replace(/([آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی])\s+(ها(?:ی|یی|یم|یت|یش)?)(?=\s|[،؛؟!.]|$)/g, '$1\u200C$2')
      // Collapse repeated half-spaces and whitespace
      .replace(/\u200C{2,}/g, '\u200C')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Preprocesses normalized Persian text specifically for local Piper / espeak-ng TTS
 * to improve syllable boundary & short-vowel pronunciation clarity.
 */
export function preparePersianForTts(input: string): string {
  let text = normalizePersianText(input);
  if (!text) return '';

  // Convert Persian/Arabic digits to ASCII digits (espeak-ng Persian number rules parse ASCII cleanly)
  text = text.replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
  text = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

  // Expand common symbols & acronyms that confuse Persian G2P phonemizers
  text = text
    .replace(/%/g, ' درصد ')
    .replace(/\$/g, ' دلار ')
    .replace(/€/g, ' یورو ')
    .replace(/&/g, ' و ')
    .replace(/\+/g, ' به علاوه ')
    .replace(/\bAI\b/gi, 'اِی آی')
    .replace(/\bAPI\b/gi, 'اِی پی آی')
    .replace(/\bGPU\b/gi, 'جی پی یو')
    .replace(/\bCPU\b/gi, 'سی پی یو')
    .replace(/[«»"()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return text;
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
