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

const DIACRITICS_RE = /[\u064B-\u0652\u0670]/;
const PERSIAN_WORD_RE = /^[\u0600-\u06FF\u200C]+$/;

const ZEB = '\u064E'; // َ (a)
const ZIR = '\u0650'; // ِ (e / Ezafe)
const PISH = '\u064F'; // ُ (o)

/**
 * Curated high-frequency Persian words where raw espeak-ng consistently
 * misguesses short vowels or syllable stress.
 */
const PERSIAN_VOCAL_LEXICON: Record<string, string> = {
  // Core verbs & function words
  برای: 'بَرای',
  ولی: 'وَلی',
  اگر: 'اَگَر',
  مگر: 'مَگَر',
  فقط: 'فَقَط',
  حتی: 'حَتّی',
  البته: 'اَلبَتّه',
  معمولا: 'مَعمولاً',
  معمولاً: 'مَعمولاً',
  دقیقا: 'دَقیقاً',
  دقیقاً: 'دَقیقاً',
  کاملا: 'کامِلاً',
  کاملاً: 'کامِلاً',
  واقعا: 'واقِعاً',
  واقعاً: 'واقِعاً',
  لطفا: 'لُطفاً',
  لطفاً: 'لُطفاً',
  مثلا: 'مَثَلاً',
  مثلاً: 'مَثَلاً',
  اصلا: 'اَصلاً',
  اصلاً: 'اَصلاً',
  همه: 'هَمه',
  همین: 'هَمین',
  همان: 'هَمان',
  همیشه: 'هَمیشه',
  هنوز: 'هَنوز',
  هرگز: 'هَرگِز',
  چگونه: 'چِگونه',
  چطور: 'چِطور',
  چرا: 'چِرا',
  کجا: 'کُجا',
  کدام: 'کُدام',
  بسیار: 'بِسیار',
  خیلی: 'خِیلی',
  کمی: 'کَمی',
  بلکه: 'بَلکه',
  چون: 'چون',
  زیرا: 'زیرا',
  یعنی: 'یَعنی',
  شاید: 'شایَد',
  باید: 'بایَد',
  نباید: 'نَبایَد',
  می‌شود: 'می‌شَوَد',
  نمی‌شود: 'نِمی‌شَوَد',
  می‌توانید: 'می‌تَوانید',
  می‌توانیم: 'می‌تَوانیم',
  می‌تواند: 'می‌تَوانَد',
  می‌کند: 'می‌کُنَد',
  می‌کنید: 'می‌کُنید',
  می‌کنیم: 'می‌کُنیم',
  می‌دهم: 'می‌دَهَم',
  می‌دهد: 'می‌دَهَد',
  می‌دهند: 'می‌دَهَند',
  می‌گوید: 'می‌گویَد',
  می‌خواهم: 'می‌خواهَم',
  می‌خواهید: 'می‌خواهید',
  می‌خواهیم: 'می‌خواهیم',
  می‌خواهند: 'می‌خواهَند',
  بیایید: 'بیایید',
  ببینید: 'بِبینید',
  ببینیم: 'بِبینیم',
  بزنید: 'بِزَنید',
  بسازید: 'بِسازید',
  بسازیم: 'بِسازیم',
  بنویسید: 'بِنِویسید',
  بگیرید: 'بِگیرید',
  بدهید: 'بِدَهید',
  بگذارید: 'بِگُذارید',
  بپرسید: 'بِپُرسید',
  بروید: 'بِرَوید',
  برویم: 'بِرَویم',
  بماند: 'بِمانَد',
  بیشتر: 'بیشتَر',
  بهتر: 'بِهتَر',
  بهترین: 'بِهتَرین',
  کمتر: 'کَمتَر',
  بزرگ: 'بُزُرگ',
  بزرگتر: 'بُزُرگتَر',
  کوچک: 'کوچَک',
  سریع: 'سَریع',
  سریعتر: 'سَریع‌تَر',
  سریع‌تر: 'سَریع‌تَر',
  درست: 'دُرُست',
  غلط: 'غَلَط',
  ساده: 'ساده',
  راحت: 'راحَت',
  سخت: 'سَخت',
  مهم: 'مُهِمّ',
  مهمترین: 'مُهِمّ‌تَرین',
  مهم‌ترین: 'مُهِمّ‌تَرین',
  مختلف: 'مُختَلِف',
  متفاوت: 'مُتَفاوِت',
  مناسب: 'مُناسِب',
  مشخص: 'مُشَخَّص',
  مطمئن: 'مُطمَئِن',
  مفید: 'مُفید',
  جدید: 'جَدید',
  قدیمی: 'قَدیمی',
  اصلی: 'اَصلی',
  واقعی: 'واقِعی',
  طبیعی: 'طَبیعی',
  مصنوعی: 'مَصنوعی',
  محلی: 'مَحَلّی',
  رسمی: 'رَسمی',
  عمومی: 'عُمومی',
  شخصی: 'شَخصی',
  حرفه‌ای: 'حِرفه‌ای',
  نهایی: 'نَهایی',
  اولین: 'اَوَّلین',
  دومین: 'دُوُّمین',
  سومین: 'سِوُّمین',
  اول: 'اَوَّل',
  دوم: 'دُوُّم',
  سوم: 'سِوُّم',
  چهارم: 'چَهارُم',
  پنجم: 'پَنجُم',
  بعدی: 'بَعدی',
  قبلی: 'قَبلی',
  فعلی: 'فِعلی',
  کامل: 'کامِل',
  کوتاه: 'کوتاه',
  بلند: 'بُلَند',
  دقیق: 'دَقیق',
  عالی: 'عالی',
  خوب: 'خوب',
  بد: 'بَد',
  رایگان: 'رایِگان',
  تازه: 'تازه',
  زنده: 'زِنده',

  // High-frequency nouns in tutorials, tech, business & everyday speech
  مشکل: 'مُشکِل',
  مشکلات: 'مُشکِلات',
  فروشگاه: 'فُروشگاه',
  فروش: 'فُروش',
  مشتری: 'مُشتَری',
  مشتریان: 'مُشتَریان',
  محصول: 'مَحصُول',
  محصولات: 'مَحصُولات',
  خدمات: 'خَدَمات',
  تجربه: 'تَجرُبه',
  تمرکز: 'تَمَرکُز',
  تغییر: 'تَغییر',
  تغییرات: 'تَغییرات',
  تنظیمات: 'تَنظیمات',
  مرحله: 'مَرحَله',
  مراحل: 'مَراحِل',
  قدم: 'قَدَم',
  نتیجه: 'نَتیجه',
  نتایج: 'نَتایِج',
  دقیقه: 'دَقیقه',
  ثانیه: 'ثانیِه',
  ساعت: 'ساعَت',
  زمان: 'زَمان',
  امروز: 'اِمروز',
  فردا: 'فَردا',
  دیروز: 'دیروز',
  هفته: 'هَفته',
  ماه: 'ماه',
  سال: 'سال',
  صفحه: 'صَفحه',
  دکمه: 'دُکمه',
  نسخه: 'نُسخه',
  گزینه: 'گُزینه',
  مجموعه: 'مَجموعه',
  شماره: 'شُماره',
  اندازه: 'اَندازه',
  دوره: 'دَوره',
  نکته: 'نُکته',
  نکات: 'نُکات',
  پروژه: 'پُروژه',
  برنامه: 'بَرنامه',
  حرفه: 'حِرفه',
  شرکت: 'شِرکَت',
  تجارت: 'تِجارَت',
  صنعت: 'صَنعَت',
  سرعت: 'سُرعَت',
  کیفیت: 'کِیفیَّت',
  قدرت: 'قُدرَت',
  فرصت: 'فُرصَت',
  حرکت: 'حَرَکَت',
  مدت: 'مُدَّت',
  قیمت: 'قِیمَت',
  قسمت: 'قِسمَت',
  حالت: 'حالَت',
  صورت: 'صورَت',
  عبارت: 'عِبارَت',
  مهارت: 'مَهارَت',
  نظارت: 'نِظارَت',
  مدیریت: 'مُدیریَّت',
  مدیر: 'مُدیر',
  مثال: 'مِثال',
  سوال: 'سُوال',
  سوالات: 'سُوالات',
  جواب: 'جَواب',
  پاسخ: 'پاسُخ',
  حساب: 'حِساب',
  کتاب: 'کِتاب',
  انتخاب: 'اِنتِخاب',
  استفاده: 'اِستِفاده',
  اطلاعات: 'اِطِّلاعات',
  ارتباط: 'اِرتِباط',
  امکان: 'اِمکان',
  امکانات: 'اِمکانات',
  اجرا: 'اِجرا',
  ارسال: 'اِرسال',
  ایجاد: 'ایجاد',
  ادامه: 'اِدامه',
  اضافه: 'اِضافه',
  اشاره: 'اِشاره',
  پیشنهاد: 'پیشنَهاد',
  شروع: 'شُروع',
  پایان: 'پایان',
  روش: 'رَوِش',
  هدف: 'هَدَف',
  عمل: 'عَمَل',
  عملکرد: 'عَمَلکَرد',
  محل: 'مَحَلّ',
  سطح: 'سَطح',
  طرح: 'طَرح',
  طراحی: 'طَرّاحی',
  شرح: 'شَرح',
  تولید: 'تولید',
  محتوا: 'مُحتَوا',
  سفارش: 'سِفارِش',
  پشتیبانی: 'پُشتیبانی',
  آموزش: 'آموزِش',
  گزارش: 'گُزارِش',
  آزمایش: 'آزمایِش',
  نمایش: 'نَمایِش',
  افزایش: 'اَفزایِش',
  کاهش: 'کاهِش',
  ارزش: 'اَرزِش',
  رشد: 'رُشد',
  سود: 'سود',
  درآمد: 'دَرآمَد',
  هزینه: 'هَزینه',
  تخفیف: 'تَخفیف',
  پرداخت: 'پَرداخت',
  تایید: 'تایید',
  ثبت: 'ثَبت',
  حذف: 'حَذف',
  ذخیره: 'ذَخیره',
  بارگذاری: 'بارگُذاری',
  ترجمه: 'تَرجُمه',
  دوبله: 'دوبله',
  زیرنویس: 'زیرنِویس',
  صدا: 'صِدا',
  تصویر: 'تَصویر',
  متن: 'مَتن',
  جمله: 'جُمله',
  کلمه: 'کَلَمه',
  کلمات: 'کَلَمات',
  زبان: 'زَبان',
  فارسی: 'فارسی',
  انگلیسی: 'اِنگلیسی',
  هوش: 'هوش',
  مدل: 'مُدِل',
  کاربر: 'کاربَر',
  کاربران: 'کاربَران',
  مخاطب: 'مُخاطَب',
  موضوع: 'مَوضوع',
  نشان: 'نِشان',
  دسترسی: 'دَسترَسی',
  توضیح: 'توضیح',
  توضیحات: 'توضیحات',
  ابزار: 'اَبزار',
  ویژگی: 'ویژِگی',
  ساختار: 'ساختار',
  شخصی‌سازی: 'شَخصی‌سازی',
  پیش‌نمایش: 'پیش‌نَمایِش',
  کسب‌وکار: 'کَسب‌ُکار',
  کسب‌کار: 'کَسب‌ُکار',
  جست‌وجو: 'جُست‌ُجو',
  جستجو: 'جُست‌ُجو',
  گفت‌وگو: 'گُفت‌ُگو',
  گفتگو: 'گُفت‌ُگو',
  رفت‌وآمد: 'رَفت‌ُآمَد',
  راه‌حل: 'راه‌حَلّ',
  وب‌سایت: 'وِب‌سایت',
  هوشمند: 'هوشمَند',
  پخش: 'پَخش',
  پنج: 'پَنج',
  هفت: 'هَفت',
  هشت: 'هَشت',
  نه: 'نُه',
  ده: 'دَه',
  صد: 'صَد',
  هزار: 'هِزار',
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
function appendEzafe(vocalizedWord: string, rawWord: string): string {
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
  const PRONOUNCED_FINAL_H = new Set([
    'ده', 'نه', 'به', 'مه', 'ره', 'شبیه', 'توجیه', 'تنبیه', 'فقیه', 'مکروه', 'اندوه', 'گروه', 'کوه',
  ]);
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

/**
 * Applies multi-word Persian compound & Ezafe phrases, then per-word short-vowel
 * vocalization + grammatical Ezafe prediction for accurate Piper / espeak-ng TTS.
 */
export function vocalizePersianForTts(input: string): string {
  if (!input || !input.trim()) return '';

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
    .replace(/به نظر\s+/g, `بِه نَظَر${ZIR} `)
    .replace(/کسب و کار/g, 'کَسب‌ُکار')
    .replace(/رفت و آمد/g, 'رَفت‌ُآمَد')
    .replace(/گفت و گو/g, 'گُفت‌ُگو')
    .replace(/جست و جو/g, 'جُست‌ُجو')
    .replace(/یک\s+مشکل/g, `یِک مُشکِل`)
    .replace(/\bیک\b/g, 'یِک');

  // 2. Tokenize preserving punctuation so Ezafe never crosses commas/periods
  const tokens = text.split(/(\s+|[،؛؟!.,:;()«»\-]+)/).filter((t) => t.length > 0);
  const wordIndices: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (PERSIAN_WORD_RE.test(tokens[i])) {
      wordIndices.push(i);
    }
  }

  // Helper: check if only whitespace sits between two word token indices
  const isAdjacentWords = (idxA: number, idxB: number): boolean => {
    for (let k = idxA + 1; k < idxB; k++) {
      if (!/^\s+$/.test(tokens[k])) return false;
    }
    return true;
  };

  for (let wi = 0; wi < wordIndices.length; wi++) {
    const idx = wordIndices[wi];
    const rawToken = tokens[idx];
    const baseWord = stripPersianDiacritics(rawToken);
    const alreadyVocalized = DIACRITICS_RE.test(rawToken);

    // Standalone Persian conjunction "و" -> "وَ" for cleaner separation
    if (baseWord === 'و' && !alreadyVocalized) {
      tokens[idx] = `و${ZEB}`;
      continue;
    }

    // Apply curated short-vowel lexicon (keep existing diacritics if already marked)
    let vocalized = alreadyVocalized
      ? rawToken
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

  return tokens.join('').replace(new RegExp(`${PISH}${ZIR}`, 'g'), ZIR);
}
