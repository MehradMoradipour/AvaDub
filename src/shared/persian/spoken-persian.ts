/**
 * Everyday Iranian Persian: turns written forms into the ones people say, and knows
 * how the spoken forms sound. Voices that read whole sentences learned mostly from
 * written text, so they misread many spoken verbs.
 */

import { PRONOUNCED_FINAL_H } from './persian-g2p';

const TOKEN_SPLIT_RE = /(\s+|[،؛؟!.,:;()«»\-]+)/;
const PERSIAN_WORD_RE = /^[\u0600-\u06FF\u200C]+$/;
const ZWNJ = '\u200C';

const withoutJoiner = (word: string) => word.replaceAll(ZWNJ, '');

/**
 * One verb a line: past stem, then present stem, each as `written>spoken:sounds`,
 * or `spelling:sounds` when both are spelled the same.
 * Sounds: A = آ, S = ش, Z = ژ, C = چ, j = ج, x = خ, q = ق and غ.
 */
const VERBS = `
شست:Sost شور:Sur
کرد:kard کن:kon
شد:Sod شو>ش:S
رفت:raft رو>ر:r
گفت:goft گوی>گ:g
داد:dAd ده>د:d
خواست:xAst خواه>خوا:xA
توانست>تونست:tunest توان>تون:tun
دانست>دونست:dunest دان>دون:dun
خواند>خوند:xund خوان>خون:xun
ماند>موند:mund مان>مون:mun
گذاشت:gozASt گذار>ذار:zAr
نشست:neSast نشین>شین:Sin
داشت:dASt دار:dAr
دید:did بین:bin
زد:zad زن:zan
گرفت:gereft گیر:gir
خورد:xord خور:xor
نوشت:neveSt نویس:nevis
ساخت:sAxt ساز:sAz
رسید:resid رس:res
رساند>رسوند:resund رسان>رسون:resun
گذراند>گذروند:gozarund گذران>گذرون:gozarun
خرید:xarid خر:xar
فروخت:foruxt فروش:foruS
فهمید:fahmid فهم:fahm
پرسید:porsid پرس:pors
شنید:Senid شنو:Seno
کشید:keSid کش:keS
برد:bord بر:bar
پخت:poxt پز:paz
گشت:gaSt گرد:gard
چرخید:Carxid چرخ:Carx
شناخت:SenAxt شناس:SenAs
ترسید:tarsid ترس:tars
خوابید:xAbid خواب:xAb
خندید:xandid خند:xand
پوشید:puSid پوش:puS
ریخت:rixt ریز:riz
گذشت:gozaSt گذر:gozar
فرستاد:ferestAd فرست:ferest
بست:bast بند:band
شکست:Sekast شکن:Sekan
پرید:parid پر:par
لرزید:larzid لرز:larz
چسبید:Casbid چسب:Casb
دوخت:duxt دوز:duz
سوخت:suxt سوز:suz
`;

type Endings = ReadonlyArray<readonly [written: string, spoken: string, sounds: string]>;

const PRESENT_ENDINGS: Endings = [
  ['م', 'م', 'am'],
  ['ی', 'ی', 'i'],
  ['د', 'ه', 'e'],
  ['یم', 'یم', 'im'],
  ['ید', 'ید', 'id'],
  ['ین', 'ین', 'in'],
  ['ند', 'ن', 'an'],
];
/** After خوا and ا, as in می‌خواد and میاد. */
const PRESENT_ENDINGS_AFTER_A: Endings = [
  ['م', 'م', 'm'],
  ['ی', 'ی', 'y'],
  ['د', 'د', 'd'],
  ['یم', 'یم', 'ym'],
  ['ید', 'ید', 'yd'],
  ['ین', 'ین', 'yn'],
  ['ند', 'ن', 'n'],
];
const PAST_ENDINGS: Endings = [
  ['م', 'م', 'am'],
  ['ی', 'ی', 'i'],
  ['', '', ''],
  ['یم', 'یم', 'im'],
  ['ید', 'ید', 'id'],
  ['ین', 'ین', 'in'],
  ['ند', 'ن', 'an'],
  ['ه', 'ه', 'e'],
];

/** Spelled like another word. Only the sentence tells, so these keep the sounds the voice chose. */
const AMBIGUOUS = new Set([
  'بدم', 'بدی', 'بده', 'بدن', 'نگه', 'نرم', 'نزد', 'نبرد', 'برده', 'کرد', 'کردی', 'میبرد', 'میخورد', 'بیان',
]);

/** Words that go with دادن, so a following بده is "give" and not "is bad". */
const BEFORE_GIVE = new Set([
  'رو', 'انجام', 'نشون', 'یاد', 'ادامه', 'توضیح', 'تغییر', 'اجازه', 'گوش', 'جواب', 'پاسخ', 'دست', 'ترجیح',
  'اهمیت', 'فرصت', 'خبر', 'قرار', 'بهم', 'بهت', 'بهش', 'بهمون', 'بهتون', 'بهشون', 'من', 'ما',
]);

/** Words other than verbs that people say differently from how they are written. */
const SPOKEN_WORDS: Record<string, string> = {
  اگر: 'اگه',
  دیگر: 'دیگه',
  آن: 'اون',
  او: 'اون',
  آنجا: 'اونجا',
  آنقدر: 'اون‌قدر',
  آنها: 'اونا',
  آن‌ها: 'اونا',
  اینها: 'اینا',
  این‌ها: 'اینا',
  همان: 'همون',
  همان‌طور: 'همون‌طور',
  همانطور: 'همون‌طور',
  چگونه: 'چطوری',
  چیست: 'چیه',
  کیست: 'کیه',
  بسیار: 'خیلی',
  زیرا: 'چون',
  اکنون: 'الان',
  بنابراین: 'پس',
  سپس: 'بعد',
  نیز: 'هم',
  مانند: 'مثل',
  برخی: 'بعضی',
  هرگز: 'هیچ‌وقت',
  آغاز: 'شروع',
  پاسخ: 'جواب',
  همچنان: 'هنوز',
  خانه: 'خونه',
  نان: 'نون',
  باران: 'بارون',
  خیابان: 'خیابون',
  آسان: 'آسون',
  ارزان: 'ارزون',
  گران: 'گرون',
  آرام: 'آروم',
  مهربان: 'مهربون',
  نشان: 'نشون',
  برایم: 'برام',
  برایت: 'برات',
  برایش: 'براش',
  برایمان: 'برامون',
  برایتان: 'براتون',
  برایشان: 'براشون',
  خودمان: 'خودمون',
  خودتان: 'خودتون',
  خودشان: 'خودشون',
  بیایید: 'بیاید',
  بیایند: 'بیان',
  نیایند: 'نیان',
  هستند: 'هستن',
  نیستند: 'نیستن',
  بودند: 'بودن',
  نبودند: 'نبودن',
  می‌باشد: 'هست',
  نمی‌باشد: 'نیست',
  // Dari forms that NLLB-200 sometimes writes
  استین: 'هستید',
  هستین: 'هستید',
};

/** Forms of آمدن, آوردن, افتادن, انداختن and باشیدن, which join their prefix in their own way. */
const IRREGULAR_PRESENT: Array<[written: string, spoken: string, sounds: string, endsInA?: boolean]> = [
  ['می‌آی', 'میا', 'miyA', true],
  ['نمی‌آی', 'نمیا', 'nemiyA', true],
  ['بیا', 'بیا', 'biyA', true],
  ['نیا', 'نیا', 'nayA', true],
  ['می‌آور', 'میار', 'miyAr'],
  ['نمی‌آور', 'نمیار', 'nemiyAr'],
  ['بیاور', 'بیار', 'biyAr'],
  ['نیاور', 'نیار', 'nayAr'],
  ['می‌افت', 'می‌افت', 'miyoft'],
  ['نمی‌افت', 'نمی‌افت', 'nemiyoft'],
  ['بیفت', 'بیفت', 'biyoft'],
  ['نیفت', 'نیفت', 'nayoft'],
  ['می‌انداز', 'می‌نداز', 'mindAz'],
  ['نمی‌انداز', 'نمی‌نداز', 'nemindAz'],
  ['بینداز', 'بنداز', 'bendAz'],
  ['نینداز', 'ننداز', 'nandAz'],
  ['باش', 'باش', 'bAS'],
  ['نباش', 'نباش', 'nabAS'],
  ['دار', 'دار', 'dAr'],
  ['کن', 'کن', 'kon'],
  ['گیر', 'بگیر', 'begir'],
  ['شو', 'بش', 'beS'],
  ['ده', 'بد', 'bed'],
];
const IRREGULAR_PAST: Array<[written: string, spoken: string, sounds: string]> = [
  ['آمد', 'اومد', 'umad'],
  ['نیامد', 'نیومد', 'nayumad'],
  ['می‌آمد', 'میومد', 'miyumad'],
  ['نمی‌آمد', 'نمیومد', 'nemiyumad'],
  ['افتاد', 'افتاد', 'oftAd'],
  ['می‌افتاد', 'می‌افتاد', 'miyoftAd'],
  ['انداخت', 'انداخت', 'andAxt'],
  ['می‌انداخت', 'می‌نداخت', 'mindAxt'],
];

/** می and the present stem, for futures that the table of verbs does not cover. */
const IRREGULAR_FUTURE: Record<string, string> = {
  آمد: 'میا',
  آورد: 'میار',
  داشت: 'دار',
  افتاد: 'می‌افت',
  انداخت: 'می‌نداز',
};

interface SpokenForms {
  /** Written word to spoken word. */
  spoken: Map<string, string>;
  /** Spoken verb, without joiners, to its sounds. */
  sounds: Map<string, string>;
  /** For the future: past stem to the spoken present stem. */
  present: Map<string, string>;
  /** کرده, رفته and the like, which drop a following است. */
  participles: Set<string>;
}

function buildForms(): SpokenForms {
  const spoken = new Map<string, string>();
  const sounds = new Map<string, string>();
  const present = new Map<string, string>();
  const participles = new Set(['بوده', 'نبوده']);

  const add = (written: string, said: string, sound: string) => {
    const key = withoutJoiner(said);
    if (!AMBIGUOUS.has(key)) sounds.set(key, sound);
    if (written === said) return;
    spoken.set(written, said);
    // Often written in one piece: میشود
    if (written.includes(ZWNJ)) spoken.set(withoutJoiner(written), said);
  };
  const addPresent = (written: string, said: string, sound: string, endsInA = false) => {
    for (const [from, to, end] of endsInA ? PRESENT_ENDINGS_AFTER_A : PRESENT_ENDINGS) {
      add(written + from, said + to, sound + end);
    }
  };
  const addPast = (written: string, said: string, sound: string) => {
    for (const [from, to, end] of PAST_ENDINGS) add(written + from, said + to, sound + end);
    // The infinitive
    add(`${written}ن`, `${said}ن`, `${sound}an`);
    // رفته‌اند is رفتن in speech
    for (const [from, to] of [['ام', 'م'], ['ای', 'ی'], ['ایم', 'یم'], ['اید', 'ید'], ['اند', 'ن']]) {
      spoken.set(`${written}ه${ZWNJ}${from}`, said + to);
    }
    participles.add(`${said}ه`);
  };

  for (const line of VERBS.trim().split('\n')) {
    const [past, now] = line.split(' ').map((stem) => {
      const [spelling, sound] = stem.split(':');
      const [written, said = written] = spelling.split('>');
      return { written, said, sound };
    });
    present.set(past.written, now.said);
    addPast(past.written, past.said, past.sound);
    addPast(`ن${past.written}`, `ن${past.said}`, `na${past.sound}`);
    for (const [prefix, sound] of [['می‌', 'mi'], ['نمی‌', 'nemi']]) {
      addPast(prefix + past.written, prefix + past.said, sound + past.sound);
      addPresent(prefix + now.written, prefix + now.said, sound + now.sound, now.said === 'خوا');
    }
    const command = ['kon', 'xor', 'gozar'].includes(now.sound) ? 'bo' : 'be';
    addPresent(`ب${now.written}`, `ب${now.said}`, command + now.sound, now.said === 'خوا');
    addPresent(`ن${now.written}`, `ن${now.said}`, `na${now.sound}`, now.said === 'خوا');
  }
  for (const row of IRREGULAR_PRESENT) addPresent(...row);
  for (const row of IRREGULAR_PAST) addPast(...row);

  // Also "debt", "tenth", "a village", "battle", and the past of bring and eat
  for (const other of ['بدهی', 'دهم', 'دهی', 'نبرد', 'نیاورد', 'نخورد']) spoken.delete(other);
  for (const [written, said] of Object.entries(SPOKEN_WORDS)) spoken.set(written, said);
  return { spoken, sounds, present, participles };
}

let forms: SpokenForms | null = null;
const getForms = (): SpokenForms => (forms ??= buildForms());

const LETTER = '[\\u0621-\\u06CC\\u200C]';
const FUTURE_RE = new RegExp(
  `(?<!${LETTER})(ن?)خواه(م|ی|د|یم|ید|ند)\\s+(${LETTER}+)(?!${LETTER})`,
  'g'
);
const PERFECT_RE = new RegExp(`(?<=${LETTER}ه)\\s+(?=(?:ام|ایم|اید|اند)(?!${LETTER}))`, 'g');
const GIVE_RE = new RegExp(`(?<=(?<!${LETTER})(?:${[...BEFORE_GIVE].join('|')})\\s+)دهم(?!${LETTER})`, 'g');
const IS_RE = new RegExp(`(?<!${LETTER})(${LETTER}+)\\s+است(?!${LETTER})`, 'g');
const OBJECT_RE = new RegExp(`(?<=${LETTER}\\s)را(?!${LETTER})`, 'g');
const ONE_RE = new RegExp(
  `(?<!${LETTER})(?<!(?:هر|و|شماره)\\s)یک(?=\\s+(?!(?:از|و|تا|به)\\s)${LETTER})`,
  'g'
);
const WHAT_RE = new RegExp(`(?<!${LETTER})چه(?=\\s+ن?می${ZWNJ})`, 'g');
/** "Your" and the like after a joiner, and after ها, where the ی falls away. */
const OWNER_RE = new RegExp(`(ها)ی(م|ت|ش|مان|تان|شان)$|(${ZWNJ})(مان|تان|شان)$|([^س])(تان)$`);
/** Phrases of more than one word, replaced before the single words. */
const PHRASES: ReadonlyArray<readonly [phrase: RegExp, spoken: string]> = [
  ['آیا ', ''],
  ['در اینجا', 'اینجا'],
  ['در آنجا', 'اونجا'],
  ['و بنابراین', 'و برای همین'],
  ['(?:زمانی|هنگامی) که', 'وقتی'],
  ['خواهد بود', `می${ZWNJ}شه`],
].map(([phrase, said]) => {
  const end = phrase.endsWith(' ') ? '' : `(?!${LETTER})`;
  return [new RegExp(`(?<!${LETTER})${phrase.replaceAll(' ', '\\s+')}${end}`, 'g'), said];
});

/** "کتاب‌هایشان" becomes "کتاب‌هاشون". */
function speakOwner(word: string): string {
  return word.replace(OWNER_RE, (all, ...parts: Array<string | undefined>) => {
    const [before, owner] = parts.slice(0, 6).filter((part) => part !== undefined);
    return word.length > 4 ? before + owner!.replace('ان', 'ون') : all;
  });
}

/** "خواهم کرد" is written Persian. People say "می‌کنم". */
function speakFuture(text: string): string {
  const { present } = getForms();
  return text.replace(FUTURE_RE, (all, not: string, ending: string, past: string) => {
    const regular = present.get(past);
    const stem = IRREGULAR_FUTURE[past] ?? (regular && `می${ZWNJ}${regular}`);
    if (!stem) return all;
    const endings = /ا$/.test(stem) ? PRESENT_ENDINGS_AFTER_A : PRESENT_ENDINGS;
    return not + stem + endings.find(([written]) => written === ending)![1];
  });
}

/** "خوب است" becomes "خوبه". */
function speakIs(text: string): string {
  const { participles } = getForms();
  return text.replace(IS_RE, (all, word: string) => {
    const last = word.slice(word.lastIndexOf(ZWNJ) + 1);
    if (participles.has(last) || last.endsWith('انده')) return word;
    const isSilentH = word.endsWith('ه') && !word.endsWith('اه') && !PRONOUNCED_FINAL_H.has(last);
    if (isSilentH) return `${word}${ZWNJ}ست`;
    if (word.endsWith('ا')) return `${word}ست`;
    // Short words would look like other ones: بد است, مرد است
    const isClear = word.length > 2 || word === 'من';
    return isClear && word !== 'مرد' && !word.endsWith('و') ? `${word}ه` : all;
  });
}

/**
 * Turns written Persian, or the mix that translation models give, into everyday
 * Iranian Persian (فارسی محاوره‌ای). Text that is spoken already stays the same.
 */
export function colloquializeIranianPersian(input: string): string {
  if (!input) return '';
  const { spoken } = getForms();
  const phrased = PHRASES.reduce((text, [phrase, said]) => text.replace(phrase, said), input);
  const text = speakFuture(phrased.replace(PERFECT_RE, ZWNJ))
    .split(TOKEN_SPLIT_RE)
    .map((token) => (PERSIAN_WORD_RE.test(token) ? (spoken.get(token) ?? speakOwner(token)) : token))
    .join('');
  return speakIs(text)
    .replace(OBJECT_RE, 'رو')
    .replace(GIVE_RE, 'بدم')
    .replace(ONE_RE, 'یه')
    .replace(WHAT_RE, 'چی');
}

/** Words that the voice misreads, without joiners. Some carry their linking sound. */
const WORD_SOUNDS: Record<string, string> = {
  نه: 'na',
  نده: 'nade',
  بخور: 'boxor',
  چی: 'Ci',
  هیچی: 'hiCi',
  چشم: 'CeSm',
  بهت: 'behet',
  بهتون: 'behetun',
  باهام: 'bAhAm',
  باهات: 'bAhAt',
  باهاش: 'bAhAS',
  باهاشون: 'bAhASun',
  ازم: 'azam',
  برام: 'barAm',
  برات: 'barAt',
  براش: 'barAS',
  برامون: 'barAmun',
  براتون: 'barAtun',
  براشون: 'barASun',
  واسم: 'vAsam',
  واست: 'vAsat',
  خودت: 'xodet',
  خودتون: 'xodetun',
  اسمت: 'esmet',
  نظرت: 'nazaret',
  منظورت: 'manzuret',
  حواست: 'havAset',
  حواستون: 'havAsetun',
  فکرت: 'fekret',
  پولت: 'pulet',
  دلت: 'delet',
  سرت: 'saret',
  توی: 'tu-ye',
  روی: 'ru-ye',
  جلوی: 'jelo-ye',
  بدون: 'bedun-e',
  منه: 'mane',
  میدون: 'meydun',
  بعدی: 'ba?di',
  بعدا: 'ba?dan',
  تقریبا: 'taqriban',
  دقیقا: 'daqiqan',
  سطح: 'sath',
  تغییر: 'taqyir',
  تغییرات: 'taqyirAt',
  مردم: 'mardom',
  دوستان: 'dustAn',
  دوستانه: 'dustAne',
  خوشحال: 'xoShAl',
  خوشحالم: 'xoShAlam',
  خوشحالیم: 'xoShAlim',
  گرسنه: 'gorosne',
  یکم: 'yekam',
  انقدر: 'enqadr',
  اونقدر: 'unqadr',
  شش: 'SiS',
  متفاوت: 'motafAvet',
  // Numbers, as the app writes them out
  شِش: 'SiS',
  شِشصَد: 'SiSsad',
  هِفده: 'hifdah',
  هِجده: 'hijdah',
  پانصَد: 'punsad',
  پانزده: 'punzdah',
  شانزده: 'Sunzdah',
  مُمَیِّز: 'momayyez',
};

/** The voice writes some sounds the English way, with two letters. */
const LETTER_PAIRS: ReadonlyArray<readonly [letters: RegExp, pair: RegExp, sound: string]> = [
  [/خ/, /kh/g, 'x'],
  [/ش/, /sh/g, 'S'],
  [/چ/, /ch/g, 'C'],
  [/ژ/, /zh/g, 'Z'],
  [/[غق]/, /gh/g, 'q'],
  [/^[^ج]*ژ[^ج]*$/, /j/g, 'Z'],
];

/** The object or owner at the end of a word: می‌بینمش, گفتنشون. */
const ATTACHED: ReadonlyArray<readonly [ending: string, sounds: string]> = [
  ['مون', 'emun'],
  ['تون', 'etun'],
  ['شون', 'eSun'],
  ['ت', 'et'],
  ['ش', 'eS'],
];

const EZAFE_RE = /-(?:ye|e)$/;

function findVerbSounds(word: string): string | undefined {
  const { sounds } = getForms();
  const known = sounds.get(word);
  if (known) return known;
  for (const [ending, attached] of ATTACHED) {
    const verb = word.endsWith(ending) ? word.slice(0, -ending.length) : '';
    // Only after an ending of the verb, because شدت is a word of its own
    const verbSounds = /(?:م|ید|ین|ن)$/.test(verb) ? sounds.get(verb) : undefined;
    if (verbSounds) return verbSounds + attached;
  }
  return undefined;
}

/**
 * Corrects how a voice wants to say one word. `heard` uses the letters of the table of
 * verbs above, and may end in the linking sound -e or -ye, which stays.
 */
export function correctPersianSounds(word: string, heard: string, previousWord = ''): string {
  const plain = withoutJoiner(word);
  // The app puts vowel signs only on numbers, and "100 dollars" has no linking sound
  const isNumber = /[\u064E-\u0650]/.test(plain);
  const linking = isNumber ? '' : (EZAFE_RE.exec(heard)?.[0] ?? '');
  const known = WORD_SOUNDS[plain];
  if (known) return known.includes('-') ? known : known + linking;
  // "After", unless it is about dimensions, as in سه بعد
  if (plain === 'بعد' && !/^(?:دو|سه|چند|یک)$/.test(previousWord)) return `ba?d${linking}`;
  if (/^بد[میهن]$/.test(plain) && BEFORE_GIVE.has(withoutJoiner(previousWord))) {
    return { م: 'bedam', ی: 'bedi', ه: 'bede', ن: 'bedan' }[plain[2]]!;
  }
  const verb = findVerbSounds(plain);
  if (verb) return verb;

  let sounds = isNumber ? heard.replace(EZAFE_RE, '') : heard;
  for (const [letters, pair, sound] of LETTER_PAIRS) {
    if (letters.test(plain)) sounds = sounds.replace(pair, sound);
  }
  // کتابش is ketAbeS in speech, only books say ketAbaS
  if (plain.endsWith('ش') && plain.length > 3 && plain !== 'سیاوش') {
    sounds = sounds.replace(/aS(?=$|-)/, 'eS');
  }
  if (plain.endsWith('تت')) sounds = sounds.replace(/at$/, 'et');
  // The reading model says it twice in درباره کتاب: darbAreye-ye
  sounds = sounds.replace(/(?<=[aAeou])ye-ye$/, '-ye');
  // The linking sound is never stressed, so it has to stand apart: ketAbhA-ye, ta?mir-e
  if (!linking) {
    sounds = sounds.replace(/(?<=[aAeou])ye$/, '-ye');
    if (!plain.endsWith('ه')) sounds = sounds.replace(/(?<=[^aAeoiuy-])e$/, '-e');
  } else if (!plain.endsWith('ه')) {
    sounds = sounds.replace(/(?<=[^aAeoiuy])e-ye$/, '-e');
  }
  return sounds;
}
