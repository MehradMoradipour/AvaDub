import { PERSIAN_VOCAL_LEXICON } from './word-sounds';

/**
 * Local Persian (Farsi) G2P Vowel & Ezafe Vocalizer for Piper / espeak-ng TTS.
 *
 * Root cause solved:
 * Written Persian omits short vowels (a/e/o: َ ِ ُ) and grammatical Ezafe (-e / -ye).
 * Raw espeak-ng guesses these wrong constantly, causing neural voices like Mana-TTS
 * to mispronounce common Persian words and flatten noun-adjective phrases.
 *
 * Because espeak-ng's Persian (`fa`) rules honor explicit Unicode diacritics
 * (\u064E Fatha, \u0650 Kasra, \u064F Damma, \u0651 Shadda), inserting accurate
 * short vowels and Ezafe markers before phonemization dramatically improves clarity
 * with zero extra model downloads and <1 ms latency.
 */

export type PersianDialect = 'fa' | 'prs';

const DIACRITICS_RE = /[\u064B-\u0652\u0670]/;
const PERSIAN_WORD_RE = /^[\u0600-\u06FF\u200C]+$/;

const ZEB = '\u064E'; // َ (a) // َ (a)
const ZIR = '\u0650'; // ِ (e / Ezafe) // ِ (e / Ezafe)
const PISH = '\u064F'; // ُ (o) // ُ (o)

const TOKEN_SPLIT_RE = /(\s+|[،؛؟!.,:;()«»\-]+)/;
const WHITESPACE_ONLY_RE = /^\s+$/;
const PISH_ZIR_RE = new RegExp(`${PISH}${ZIR}`, 'g');

/** Words whose last ه is heard, unlike the one in خانه. */
export const PRONOUNCED_FINAL_H = new Set([
  'ده', 'نه', 'به', 'مه', 'ره', 'شبیه', 'توجیه', 'تنبیه', 'فقیه', 'مکروه', 'اندوه', 'گروه', 'کوه', 'متوجه',
]);

const LATIN_DIGRAPHS: ReadonlyArray<readonly [string, string]> = [
  ['tion', 'شِن'],
  ['sion', 'ژِن'],
  ['ch', 'چ'],
  ['sh', 'ش'],
  ['th', 'ت'],
  ['ph', 'ف'],
  ['kh', 'خ'],
  ['gh', 'ق'],
  ['zh', 'ژ'],
  ['oo', 'و'],
  ['ee', 'ی'],
  ['ea', 'ی'],
  ['ou', 'او'],
  ['ai', 'اِی'],
  ['ay', 'اِی'],
  ['ck', 'ک'],
  ['qu', 'کو'],
];

const LATIN_SINGLES: Record<string, string> = {
  a: 'ا', b: 'ب', c: 'ک', d: 'د', e: 'ِ', f: 'ف', g: 'گ', h: 'ه',
  i: 'ی', j: 'ج', k: 'ک', l: 'ل', m: 'م', n: 'ن', o: 'و', p: 'پ',
  q: 'ک', r: 'ر', s: 'س', t: 'ت', u: 'و', v: 'و', w: 'و', x: 'کس',
  y: 'ی', z: 'ز',
};

/**
 * Prepositions and connectors that ALWAYS take an Ezafe (-e / -ye) before a noun phrase.
 */
const EZAFE_PREPOSITIONS = new Set([
  'برای',
  'روی',
  'زیر',
  'کنار',
  'داخل',
  'بیرون',
  'بین',
  'پشت',
  'جلوی',
  'درباره',
  'بدون',
  'مانند',
  'مثل',
  'قبل',
  'بعد',
  'حین',
  'طی',
  'طبق',
  'جهت',
  'بابت',
  'مقابل',
  'نزدیک',
  'بالای',
  'پایین',
  'وسط',
  'سمت',
  'طرف',
  'سراسر',
]);

/**
 * Common head nouns that take Ezafe (-e / -ye) when immediately followed by
 * an adjective, possessive pronoun, ordinal, or modifying noun.
 */
const EZAFE_HEAD_NOUNS = new Set([
  'فروشگاه', 'صفحه', 'دکمه', 'نسخه', 'مرحله', 'نتیجه', 'برنامه', 'پروژه',
  'دوره', 'نکته', 'گزینه', 'مجموعه', 'شماره', 'اندازه', 'ساختار', 'وب‌سایت',
  'سایت', 'هوش', 'کسب‌وکار', 'کسب‌کار', 'مشکل', 'راه‌حل', 'کیفیت', 'سرعت',
  'زمان', 'مثال', 'قدم', 'بخش', 'روش', 'هدف', 'محصول', 'خدمات', 'مشتری',
  'کاربر', 'حساب', 'لینک', 'ویدیو', 'صدا', 'زیرنویس', 'دوبله', 'ترجمه',
  'مدل', 'تنظیمات', 'سیستم', 'ابزار', 'ویژگی', 'قالب', 'طراحی', 'تولید',
  'پخش', 'کتاب', 'متن', 'زبان', 'موضوع', 'سطح', 'طرح', 'حالت', 'قسمت',
  'قسمت‌های', 'تجربه', 'تغییر', 'افزایش', 'کاهش', 'رشد', 'ساخت', 'نصب',
  'اجرا', 'شروع', 'پایان', 'ادامه', 'انتخاب', 'استفاده', 'حل', 'کار', 'نام',
  'رنگ', 'شکل', 'نوع', 'قیمت', 'هزینه', 'درآمد', 'سود', 'تخفیف', 'پیشنهاد',
  'آموزش', 'گزارش', 'عملکرد', 'دسترسی', 'پشتیبانی', 'سفارش', 'محتوا',
]);

/**
 * Modifiers, adjectives, pronouns & ordinals that strongly confirm the previous
 * head noun takes Ezafe.
 */
const EZAFE_FOLLOWING_MODIFIERS = new Set([
  'من', 'تو', 'او', 'ما', 'شما', 'آنها', 'آن‌ها', 'خود', 'خودتان', 'خودمون',
  'این', 'آن', 'همه', 'همین', 'جدید', 'اصلی', 'واقعی', 'رایگان', 'آنلاین',
  'ساده', 'سریع', 'دقیق', 'مهم', 'مختلف', 'متفاوت', 'مناسب', 'بزرگ', 'کوچک',
  'بهترین', 'اول', 'دوم', 'سوم', 'بعدی', 'قبلی', 'نهایی', 'کامل', 'حرفه‌ای',
  'شخصی', 'عمومی', 'رسمی', 'محلی', 'مصنوعی', 'طبیعی', 'هوشمند', 'زنده',
  'فارسی', 'انگلیسی', 'خوب', 'عالی', 'بالا', 'پایین', 'زیر', 'بالا', 'فوق',
  'کوتاه', 'بلند', 'قوی', 'سبک', 'درست', 'مشخص', 'مفید', 'مخصوص', 'ویژه',
  'تازه', 'فعلی', 'کاربردی', 'اختصاصی', 'اتوماتیک', 'خودکار',
  'شاپیفای', 'کلود', 'گوگل', 'یوتیوب', 'آواداب', 'پایتون', 'کروم', 'بریو',
  'گیت‌هاب', 'ری‌اکت', 'داکر', 'اپل', 'مایکروسافت', 'آمازون', 'استرایپ',
  'اِی', 'جی', 'سی',
]);

/**
 * Words that NEVER follow an Ezafe (verbs, conjunctions, postpositions, clause boundaries).
 */
const EZAFE_BLOCKERS = new Set([
  'و', 'یا', 'که', 'را', 'به', 'در', 'از', 'با', 'تا', 'بر', 'است', 'هست',
  'بود', 'شد', 'شود', 'می‌شود', 'می‌کند', 'می‌کنیم', 'می‌کنید', 'می‌توانید',
  'می‌توانیم', 'دارد', 'دارند', 'دارید', 'داریم', 'نیست', 'نبود', 'نشد',
  'بایست', 'باید', 'نباید', 'اگر', 'ولی', 'اما', 'چون', 'پس', 'هم', 'نیز',
  'کنید', 'کنیم', 'بزنید', 'بسازید', 'بسازیم', 'ببینید', 'داره', 'میشه',
]);

/**
 * Strips Persian short-vowel diacritics so visual subtitles stay crisp and uncluttered.
 */
export function stripPersianDiacritics(input: string): string {
  return input.replace(/[\u064B-\u0652\u0670]/g, '');
}

/**
 * Appends grammatical Ezafe (-e / -ye) accurately according to Persian phonology:
 * - Silent ه (like صفحه، دکمه، نسخه، خانه) -> یِ (safhe-ye)
 * - Long vowel ا / و (like صدا، ویدیو، دنیا) -> یِ (seda-ye)
 * - Already ending in ی (like روی، برای، مشتری) -> add ZIR ِ directly
 * - Regular consonant (like کتاب، فروشگاه، مشکل) -> add ZIR ِ directly
 */
export function appendEzafe(vocalizedWord: string, rawWord: string): string {
  if (!vocalizedWord) return vocalizedWord;
  if (vocalizedWord.endsWith(ZIR) || vocalizedWord.endsWith('ی' + ZIR)) {
    return vocalizedWord;
  }

  // Already written with ه‌ی or ۀ
  if (rawWord.endsWith('ه‌ی') || rawWord.endsWith('ۀ')) {
    return `${vocalizedWord}${ZIR}`;
  }

  // Words ending in ی (e.g. برای، روی، مشتری) just take Kasra (ِ)
  if (rawWord.endsWith('ی')) {
    return `${vocalizedWord}${ZIR}`;
  }

  // Silent ه (e.g. صفحه، دکمه، کلمه، نسخه، مرحله) -> یِ; exclude pronounced final ه (ماه، راه، فروشگاه، ده، شبیه)
  const endsInAhOrOh = rawWord.endsWith('اه') || rawWord.endsWith('وه');
  if (rawWord.endsWith('ه') && !PRONOUNCED_FINAL_H.has(rawWord) && !endsInAhOrOh) {
    return `${vocalizedWord}\u200Cی${ZIR}`;
  }

  // Words ending in long vowels ا or و take یِ (except تو / او / دو / نو)
  if (
    (rawWord.endsWith('ا') || rawWord.endsWith('و')) &&
    rawWord.length > 2 &&
    !rawWord.endsWith('او')
  ) {
    return `${vocalizedWord}ی${ZIR}`;
  }

  return `${vocalizedWord}${ZIR}`;
}

/** به نظر plus the rest of its clause, which decides between "in the view of" and "it seems". */
const SEEMS_RE = /(?<![\u0621-\u06D3])به نظر\s+(?=([^.،؛؟!\n]*))/g;
/** به نظرِ من: a person follows, so the Ezafe is needed even when a verb comes later. */
const OPINION_OWNER_RE =
  /^(?:من|تو|او|اون|اونا|ما|شما|آنها|آن‌ها|ایشان|ایشون|بعضی|برخی|بسیاری)(?=\s|$)/;
/** به نظر می‌رسد / میاد ("it seems"): no Ezafe. */
const SEEM_VERB_RE =
  /(?:^|\s)(?:ن?می[\s\u200C]?(?:رسد|رسه|رسید|رسند|رسن|آید|آیند|آمد|اومد|اد|یاد)|ن?رسید|برسد|برسه|بیاید|بیاد|آمد|اومد|نیامد|نیومد)(?=\s|$)/;

/**
 * The neural Ezafe model returns plain words that carry only a final Ezafe.
 * They still need their short vowels, so look up the word without the Ezafe and add it again.
 */
function vocalizeKeepingEzafe(token: string): string {
  if (!token.endsWith(ZIR)) return token;
  const written = token.slice(0, -1);
  if (DIACRITICS_RE.test(written)) return token;

  const candidates = [written];
  if (written.endsWith('ه\u200Cی')) candidates.push(written.slice(0, -2));
  if (/[او]ی$/.test(written)) candidates.push(written.slice(0, -1));
  for (const word of candidates) {
    if (Object.hasOwn(PERSIAN_VOCAL_LEXICON, word)) {
      return appendEzafe(PERSIAN_VOCAL_LEXICON[word], word);
    }
  }
  return token;
}

/**
 * Applies multi-word Persian compound & Ezafe phrases, then per-word short-vowel
 * vocalization + grammatical Ezafe prediction for accurate Piper / espeak-ng TTS.
 * Dialect 'fa' uses Iranian Tehrani phonology (spoken وُ 'o', rounded vowels);
 * dialect 'prs' preserves Afghan Dari phonology (وَ 'va', Eastern diphthongs).
 */
export function vocalizePersianForTts(
  input: string,
  dialect: PersianDialect = 'fa'
): string {
  if (!input || !input.trim()) return '';
  const isDari = dialect === 'prs';

  // 1. High-confidence multi-word Persian Ezafe & compound phrases
  let text = input
    .replace(/با استفاده از/g, 'با اِستِفاده اَز')
    .replace(/در مورد\s+/g, `دَر مورِد${ZIR} `)
    .replace(/از طریق\s+/g, `اَز طَریق${ZIR} `)
    .replace(/به کمک\s+/g, `بِه کُمَک${ZIR} `)
    .replace(/به عنوان\s+/g, `بِه عُنوان${ZIR} `)
    .replace(/به جای\s+|به‌جای\s+/g, `بِه‌جای${ZIR} `)
    .replace(/بر اساس\s+/g, `بَر اَساس${ZIR} `)
    .replace(/در حال\s+/g, `دَر حال${ZIR} `)
    .replace(/در طول\s+/g, `دَر طول${ZIR} `)
    .replace(/در سطح\s+/g, `دَر سَطح${ZIR} `)
    .replace(SEEMS_RE, (_match, clause: string) =>
      OPINION_OWNER_RE.test(clause) || !SEEM_VERB_RE.test(clause)
        ? `بِه نَظَر${ZIR} `
        : 'بِه نَظَر '
    )
    .replace(/کسب و کار/g, 'کَسب‌ُکار')
    .replace(/رفت و آمد/g, 'رَفت‌ُآمَد')
    .replace(/گفت و گو/g, 'گُفت‌ُگو')
    .replace(/جست و جو/g, 'جُست‌ُجو')
    .replace(/یک\s+مشکل/g, `یِک مُشکِل`);

  // 2. Tokenize preserving punctuation so Ezafe never crosses commas/periods
  const tokens = text.split(TOKEN_SPLIT_RE).filter((t) => t.length > 0);
  const wordIndices: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (PERSIAN_WORD_RE.test(tokens[i])) {
      wordIndices.push(i);
    }
  }

  // Helper: check if only whitespace sits between two word token indices
  const isAdjacentWords = (idxA: number, idxB: number): boolean => {
    for (let k = idxA + 1; k < idxB; k++) {
      if (!WHITESPACE_ONLY_RE.test(tokens[k])) return false;
    }
    return true;
  };

  for (let wi = 0; wi < wordIndices.length; wi++) {
    const idx = wordIndices[wi];
    const rawToken = tokens[idx];
    const baseWord = stripPersianDiacritics(rawToken);
    const alreadyVocalized = DIACRITICS_RE.test(rawToken);

    // Standalone Persian connectors:
    // Iranian spoken و -> وُ ('o', NOT stiff/Dari 'va'); Dari keeps وَ ('va').
    if (!alreadyVocalized) {
      if (baseWord === 'و') {
        tokens[idx] = isDari ? `و${ZEB}` : `و${PISH}`;
        continue;
      }
      if (baseWord === 'به') {
        tokens[idx] = `ب${ZIR}ه`;
        continue;
      }
      if (baseWord === 'که') {
        tokens[idx] = `ک${ZIR}ه`;
        continue;
      }
    }

    // Apply curated short-vowel lexicon (with dialect-specific diphthongs for Dari)
    let vocalized = alreadyVocalized
      ? vocalizeKeepingEzafe(rawToken)
      : isDari && baseWord === 'دوره'
        ? 'دَوره'
        : isDari && baseWord === 'موضوع'
          ? 'مَوضوع'
          : (PERSIAN_VOCAL_LEXICON[baseWord] ?? rawToken);

    // Check next adjacent Persian word for grammatical Ezafe (-e / -ye)
    if (wi + 1 < wordIndices.length) {
      const nextIdx = wordIndices[wi + 1];
      if (isAdjacentWords(idx, nextIdx)) {
        const nextRaw = stripPersianDiacritics(tokens[nextIdx]);
        const nextBlocked = EZAFE_BLOCKERS.has(nextRaw);

        if (!nextBlocked) {
          const isPrepositionEzafe = EZAFE_PREPOSITIONS.has(baseWord);
          const isHeadNounEzafe =
            EZAFE_HEAD_NOUNS.has(baseWord) &&
            (EZAFE_FOLLOWING_MODIFIERS.has(nextRaw) || EZAFE_HEAD_NOUNS.has(nextRaw));
          const isExplicitYeEzafe =
            rawToken.endsWith('ه‌ی') || rawToken.endsWith('ۀ');

          if (isPrepositionEzafe || isHeadNounEzafe || isExplicitYeEzafe) {
            vocalized = appendEzafe(vocalized, baseWord);
          }
        }
      }
    }

    tokens[idx] = vocalized;
  }

  return tokens.join('').replace(PISH_ZIR_RE, ZIR);
}

const FA_ONES = [
  'صفر', 'یِک', 'دو', 'سِه', 'چَهار', 'پَنج', 'شِش', 'هَفت', 'هَشت', 'نُه',
  'دَه', 'یازده', 'دَوازده', 'سیزده', 'چَهارده', 'پانزده', 'شانزده', 'هِفده', 'هِجده', 'نوزده',
];
const FA_TENS = [
  '', '', 'بیست', 'سی', 'چِهِل', 'پَنجاه', 'شَصت', 'هَفتاد', 'هَشتاد', 'نَوَد',
];
const FA_HUNDREDS = [
  '', 'صَد', 'دِویست', 'سیصَد', 'چَهارصَد', 'پانصَد', 'شِشصَد', 'هَفتصَد', 'هَشتصَد', 'نُهصَد',
];

function underThousandToPersian(n: number, conj: string): string {
  if (n === 0) return '';
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h > 0) parts.push(FA_HUNDREDS[h]);
  if (rem > 0) {
    if (rem < 20) {
      parts.push(FA_ONES[rem]);
    } else {
      const t = Math.floor(rem / 10);
      const o = rem % 10;
      parts.push(FA_TENS[t]);
      if (o > 0) parts.push(FA_ONES[o]);
    }
  }
  return parts.join(conj);
}

/**
 * Converts integer numbers (0..999,999, including years like 2027) into natural
 * spoken Persian words so ALL TTS engines pronounce numbers accurately.
 * Iranian ('fa') uses spoken 'وُ' (-o); Dari ('prs') uses 'وَ' (va).
 */
export function numberToPersianWords(
  n: number,
  dialect: PersianDialect = 'fa'
): string {
  if (!Number.isFinite(n) || n < 0) return String(n);
  const intVal = Math.floor(n);
  if (intVal === 0) return FA_ONES[0];
  if (intVal >= 1_000_000) return String(intVal);

  const conj = dialect === 'prs' ? ' وَ ' : ' وُ ';
  const thousands = Math.floor(intVal / 1000);
  const rest = intVal % 1000;
  const parts: string[] = [];
  if (thousands > 0) {
    parts.push(
      thousands === 1 ? 'هِزار' : `${underThousandToPersian(thousands, conj)} هِزار`
    );
  }
  if (rest > 0) {
    parts.push(underThousandToPersian(rest, conj));
  }
  return parts.join(conj);
}

/**
 * Expands standalone integers and decimals into spoken Persian words for TTS.
 */
export function expandNumbersToPersianSpeech(
  input: string,
  dialect: PersianDialect = 'fa'
): string {
  return input
    // Decimals like 2.5 -> دو مُمَیِّز پَنج
    .replace(/\b(\d{1,4})\.(\d{1,2})\b/g, (_m, a: string, b: string) => {
      return `${numberToPersianWords(Number(a), dialect)} مُمَیِّز ${numberToPersianWords(Number(b), dialect)}`;
    })
    // Integers up to 6 digits (including years like 2027)
    .replace(/\b(\d{1,6})\b/g, (_m, d: string) =>
      numberToPersianWords(Number(d), dialect)
    );
}

const LATIN_LETTER_NAMES_FA: Record<string, string> = {
  a: 'اِی', b: 'بی', c: 'سی', d: 'دی', e: 'ای', f: 'اِف', g: 'جی', h: 'اِچ',
  i: 'آی', j: 'جِی', k: 'کِی', l: 'اِل', m: 'اِم', n: 'اِن', o: 'اُ', p: 'پی',
  q: 'کیو', r: 'آر', s: 'اِس', t: 'تی', u: 'یو', v: 'وی', w: 'دَبلیو', x: 'ایکس',
  y: 'وای', z: 'زِد',
};

/**
 * Phonetic fallback transliterator for any remaining Latin/English word or acronym
 * (not covered by the curated brand dictionary) so Persian Piper TTS never chokes
 * on raw Latin text from NLLB-200, Chrome Translator, or any real-time model.
 */
export function transliterateLatinToPersianPhonetic(word: string): string {
  const clean = word.trim();
  if (!/^[A-Za-z]+$/.test(clean)) return word;

  // Short ALL-CAPS acronyms (e.g. CRM, AWS, SDK, MCP) -> spell letter-by-letter in Persian
  if (clean.length >= 2 && clean.length <= 4 && clean === clean.toUpperCase()) {
    return clean
      .toLowerCase()
      .split('')
      .map((ch) => LATIN_LETTER_NAMES_FA[ch] ?? ch)
      .join(' ');
  }

  const lower = clean.toLowerCase();
  let out = '';
  let i = 0;
  while (i < lower.length) {
    let matched = false;
    for (const [pat, rep] of LATIN_DIGRAPHS) {
      if (lower.startsWith(pat, i)) {
        out += rep;
        i += pat.length;
        matched = true;
        break;
      }
    }
    if (matched) continue;

    const ch = lower[i];
    // Leading vowel needs Alef carrier in Persian script
    if (i === 0 && (ch === 'a' || ch === 'e' || ch === 'i' || ch === 'o' || ch === 'u')) {
      out += ch === 'a' ? 'آ' : ch === 'o' || ch === 'u' ? 'او' : 'ای';
    } else if (ch === 'c' && (lower[i + 1] === 'e' || lower[i + 1] === 'i' || lower[i + 1] === 'y')) {
      out += 'س';
    } else if (ch === 'e' && i === lower.length - 1 && lower.length > 2) {
      // Silent final 'e' in English (e.g. "store", "code", "stripe")
    } else {
      out += LATIN_SINGLES[ch] ?? '';
    }
    i++;
  }

  return out || word;
}
