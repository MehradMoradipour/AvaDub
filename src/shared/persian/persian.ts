import {
  expandNumbersToPersianSpeech,
  type PersianDialect,
  transliterateLatinToPersianPhonetic,
  vocalizePersianForTts,
} from './persian-g2p';
import { colloquializeIranianPersian } from './spoken-persian';

const WHISPER_NOISE_PATTERNS: RegExp[] = [
  /^\[(?:music|applause|laughter|silence|blank_audio|inaudible|noise|sound)\]$/i,
  /^\((?:music|applause|laughter|silence|inaudible|cheering)\)$/i,
  /^♪+[\s♪]*$/,
  /^(?:you|thank you|thank you\.|thanks\.|bye\.|thank you for watching\.?|thanks for watching\.?|please subscribe\.?)$/i,
  /^[\s.,!?;:\-–—…]+$/,
];

/**
 * Common English tech, brand, and tutorial terms transliterated to Persian phonetics
 * so local Persian Piper / espeak-ng voices pronounce them smoothly instead of spelling them out.
 */
const ENGLISH_TO_PERSIAN_PHONETICS: Array<[RegExp, string]> = [
  [/\bAvaDub\b/gi, 'آواداب'],
  [/\bChatGPT\b/gi, 'چت جی پی تی'],
  [/\bOpenAI\b/gi, 'اُپِن اِی آی'],
  [/\bYouTube\b/gi, 'یوتیوب'],
  [/\bShopify\b/gi, 'شاپیفای'],
  [/\bClaude\b/gi, 'کلود'],
  [/\bGemini\b/gi, 'جِمِنای'],
  [/\bGoogle\b/gi, 'گوگل'],
  [/\bChrome\b/gi, 'کروم'],
  [/\bBrave\b/gi, 'بریو'],
  [/\bGitHub\b/gi, 'گیت‌هاب'],
  [/\bPython\b/gi, 'پایتون'],
  [/\bJavaScript\b/gi, 'جاوااسکریپت'],
  [/\bTypeScript\b/gi, 'تایپ‌اسکریپت'],
  [/\bNext\.?js\b/gi, 'نکست جی اس'],
  [/\bNode\.?js\b/gi, 'نود جی اس'],
  [/\bReact\b/gi, 'ری‌اَکت'],
  [/\bDocker\b/gi, 'داکر'],
  [/\bLinux\b/gi, 'لینوکس'],
  [/\bWindows\b/gi, 'ویندوز'],
  [/\bmacOS\b/gi, 'مک اُ اس'],
  [/\bApple\b/gi, 'اپل'],
  [/\bMicrosoft\b/gi, 'مایکروسافت'],
  [/\bAmazon\b/gi, 'آمازون'],
  [/\bStripe\b/gi, 'استرایپ'],
  [/\bInstagram\b/gi, 'اینستاگرام'],
  [/\bTelegram\b/gi, 'تلگرام'],
  [/\bWhatsApp\b/gi, 'واتساپ'],
  [/\bE-?commerce\b/gi, 'ای‌کامرس'],
  [/\bWebsite\b/gi, 'وب‌سایت'],
  [/\bOnline\b/gi, 'آنلاین'],
  [/\bDashboard\b/gi, 'داشبورد'],
  [/\bPlugin\b/gi, 'پلاگین'],
  [/\bPrompt\b/gi, 'پرامپت'],
  [/\bServer\b/gi, 'سرور'],
  [/\bBrowser\b/gi, 'مرورگر'],
  [/\bWi-?Fi\b/gi, 'وای‌فای'],
  [/\bSaaS\b/gi, 'سَس'],
  [/\bSEO\b/gi, 'سئو'],
  [/\bHTML\b/gi, 'اِچ تی اِم اِل'],
  [/\bCSS\b/gi, 'سی اِس اِس'],
  [/\bJSON\b/gi, 'جیسون'],
  [/\bSQL\b/gi, 'اِس کیو اِل'],
  [/\bLLM\b/gi, 'اِل اِل اِم'],
  [/\bPDF\b/gi, 'پی دی اِف'],
  [/\bURL\b/gi, 'یو آر اِل'],
  [/\bVPN\b/gi, 'وی پی اِن'],
  [/\bAPI\b/gi, 'اِی پی آی'],
  [/\bGPU\b/gi, 'جی پی یو'],
  [/\bCPU\b/gi, 'سی پی یو'],
  [/\bUI\b/gi, 'یو آی'],
  [/\bUX\b/gi, 'یو ایکس'],
  [/\bAI\b/gi, 'اِی آی'],
  [/\bApp\b/gi, 'اَپ'],
  [/\bPro\b/gi, 'پرو'],
];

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
      .replace(/([آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی])\s+(ها(?:ی|یی|یم|یت|یش|م|ت|ش|ست|مون|تون|شون)?|تر|ترین)(?=\s|[،؛؟!.]|$)/g, '$1\u200C$2')
      // همه ی and خانه ای
      .replace(/ه\s+(ی|ای)(?=\s|[،؛؟!.]|$)/g, 'ه\u200C$1')
      // Collapse repeated half-spaces and whitespace
      .replace(/\u200C{2,}/g, '\u200C')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** What every Persian voice needs: spoken forms, and words for signs such as % and $. */
function preparePersianText(input: string, dialect: PersianDialect): string {
  // Strip stray markdown formatting
  let text = normalizePersianText(input).replace(/[*_`~#]+/g, ' ');

  // Convert stiff formal/Dari verbs into everyday Iranian spoken forms when targeting Iran Persian
  if (dialect === 'fa') {
    text = colloquializeIranianPersian(text);
  }

  return (
    text
      // Convert Persian/Arabic digits to ASCII digits (espeak-ng Persian number rules parse ASCII cleanly)
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      // Verbalize currency-before-number (e.g. $99 -> 99 دلار) and multipliers (10x -> 10 برابر)
      .replace(/\$\s*(\d+(?:[.,]\d+)?)/g, '$1 دلار ')
      .replace(/€\s*(\d+(?:[.,]\d+)?)/g, '$1 یورو ')
      .replace(/\b24\/7\b/g, ' بیست و چهار ساعته ')
      .replace(/\b(\d+(?:\.\d+)?)\s*x\b/gi, '$1 برابر ')
      .replace(/\bv(\d+(?:\.\d+)?)\b/gi, 'نسخه $1')
      .replace(/%/g, ' درصد ')
      .replace(/\$/g, ' دلار ')
      .replace(/€/g, ' یورو ')
      .replace(/&/g, ' و ')
      .replace(/\+/g, ' به علاوه ')
  );
}

/** Ellipses and dashes become short breathing pauses, brackets and quotes go away. */
function tidyPauses(text: string): string {
  return text
    .replace(/\.{2,}|…/g, '، ')
    .replace(/\s*[–—]\s*/g, '، ')
    .replace(/[«»"()[\]{}]/g, ' ')
    .replace(/\s+([،؛؟!.])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Preprocesses normalized Persian text specifically for local Piper / espeak-ng TTS
 * to improve vowel clarity, natural clause pauses, and English tech-word pronunciation.
 * Dialect 'fa' applies Iranian colloquial speech & phonology; 'prs' preserves Afghan Dari.
 */
export function preparePersianForTts(
  input: string,
  dialect: PersianDialect = 'fa'
): string {
  let text = preparePersianText(input, dialect);
  if (!text) return '';

  // Transliterate curated English brands & tech terms so Persian TTS reads them smoothly
  for (const [pattern, replacement] of ENGLISH_TO_PERSIAN_PHONETICS) {
    text = text.replace(pattern, replacement);
  }

  // Fallback phonetic transliteration for ANY remaining unknown Latin/English loanword or acronym
  text = text.replace(/\b[A-Za-z]{2,}\b/g, (word) =>
    transliterateLatinToPersianPhonetic(word)
  );

  // Rule 5: Expand remaining numbers, years, and decimals into spoken Persian words
  text = tidyPauses(expandNumbersToPersianSpeech(text, dialect));

  // Rules 1-3: Apply local Persian G2P vowel & Ezafe vocalizer across ALL models (NLLB, Chrome, Gemma 2, Cloud)
  return vocalizePersianForTts(text, dialect);
}

/**
 * For voices that read whole sentences by themselves. They know the short vowels and
 * English words, so only numbers get vowel signs.
 */
export function preparePersianForReading(input: string, dialect: PersianDialect = 'fa'): string {
  const text = expandNumbersToPersianSpeech(preparePersianText(input, dialect), dialect);
  return tidyPauses(text.replace(/ و[ُ] /g, ' و '));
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
    normalized === 'prs' ||
    normalized.startsWith('fa-') ||
    normalized === 'pes_arab' ||
    normalized === 'prs_arab' ||
    normalized === 'ar' ||
    normalized === 'arb_arab' ||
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
