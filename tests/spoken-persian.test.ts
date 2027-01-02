import { describe, expect, it } from 'vitest';
import { readEnglishWord, readPersianWord, splitForReading } from '../src/engines/local/ava-voice';
import { preparePersianForReading } from '../src/shared/persian/persian';
import { colloquializeIranianPersian, correctPersianSounds } from '../src/shared/persian/spoken-persian';

const speak = colloquializeIranianPersian;

describe('Spoken Persian', () => {
  it('turns written verbs into spoken ones', () => {
    expect(speak('آنها می‌شوند و نمی‌دانند')).toBe('اونا می‌شن و نمی‌دونن');
    expect(speak('بگذارید بروند')).toBe('بذارید برن');
    expect(speak('اگر بتوانید انجام دهید')).toBe('اگه بتونید انجام بدید');
    expect(speak('بچه‌ها نمی‌آیند')).toBe('بچه‌ها نمیان');
    expect(speak('کار شروع شود')).toBe('کار شروع بشه');
    expect(speak('آنها رفته‌اند')).toBe('اونا رفتن');
  });

  it('speaks about the future like people do', () => {
    expect(speak('فردا خواهم رفت')).toBe('فردا می‌رم');
    expect(speak('او نخواهد آمد')).toBe('اون نمیاد');
    expect(speak('چه اتفاقی خواهد افتاد')).toBe('چه اتفاقی می‌افته');
  });

  it('joins "is" to the word before it', () => {
    expect(speak('این خوب است.')).toBe('این خوبه.');
    expect(speak('کار تمام شده است')).toBe('کار تمام شده');
    expect(speak('خانه ساده است')).toBe('خونه ساده‌ست');
    expect(speak('این اشتباه است')).toBe('این اشتباهه');
    // Would look like "give" and "dead"
    expect(speak('هوا بد است')).toBe('هوا بد است');
    expect(speak('این مرد است')).toBe('این مرد است');
  });

  it('uses the short words of speech', () => {
    expect(speak('آیا یک کتاب را خواندید؟')).toBe('یه کتاب رو خوندید؟');
    expect(speak('هر یک از شما، بیست و یک نفر')).toBe('هر یک از شما، بیست و یک نفر');
    expect(speak('دوست‌هایتان و نظرتان')).toBe('دوست‌هاتون و نظرتون');
    expect(speak('داستان این تابستان')).toBe('داستان این تابستان');
  });

  it('changes nothing in text that is spoken already', () => {
    const text = 'اگه می‌خوای بیای، بهم بگو تا بذارم کنار. نمی‌دونم چی می‌شه.';
    expect(speak(text)).toBe(text);
    const once = speak('شما بیایید و ببینید که او چه می‌گوید، چون این مهم است.');
    expect(speak(once)).toBe(once);
  });
});

describe('Sounds of spoken Persian', () => {
  it.each([
    ['می‌خوام', 'mikhAm', 'mixAm'],
    ['می‌شه', 'mishe', 'miSe'],
    ['می‌کنم', 'mikanam', 'mikonam'],
    ['رفتم', 'roftam', 'raftam'],
    ['گفتن', 'oftan', 'goftan'],
    ['نمی‌دونم', 'nemidonam', 'nemidunam'],
    ['بهت', 'boht', 'behet'],
    ['می‌بینمش', 'mibinamaS', 'mibinameS'],
    ['خودش', 'xodaS', 'xodeS'],
    ['پروژه', 'proje', 'proZe'],
    ['دوستش', 'dustaS-e', 'dusteS-e'],
  ])('%s', (word, heard, expected) => {
    expect(correctPersianSounds(word, heard)).toBe(expected);
  });

  it('keeps words that only the sentence can explain', () => {
    expect(correctPersianSounds('بده', 'bade')).toBe('bade');
    expect(correctPersianSounds('بده', 'bade', 'انجام')).toBe('bede');
    expect(correctPersianSounds('شدت', 'Seddat')).toBe('Seddat');
    expect(correctPersianSounds('کتاب', 'ketAb-e')).toBe('ketAb-e');
    expect(correctPersianSounds('درباره', 'darbAreye-ye')).toBe('darbAre-ye');
  });
});

describe('Reading a line for the small voice', () => {
  it('separates languages and punctuation', () => {
    expect(splitForReading('سلام، ChatGPT رو باز کن! YouTube‌ها')).toEqual([
      { text: 'سلام' },
      { sign: ',' },
      { text: 'Chat GPT' },
      { text: 'رو باز کن' },
      { sign: '!' },
      { text: 'You Tube' },
      { text: 'ها' },
    ]);
  });

  it('cuts long lines without losing a word', () => {
    const words = Array.from({ length: 60 }, (_, i) => `کلمه${i % 7}`);
    const pieces = splitForReading(words.join(' ')).map(({ text }) => text!);
    expect(Math.max(...pieces.map(({ length }) => length))).toBeLessThanOrEqual(80);
    expect(pieces.join(' ').split(' ')).toEqual(words);
  });

  it('begins a new piece where no linking sound can be', () => {
    const line = 'این کتاب خوب درباره شهرهای قدیمی ایران از دوست من بود';
    expect(splitForReading(line)).toEqual([
      { text: 'این کتاب خوب درباره شهرهای قدیمی ایران' },
      { text: 'از دوست من بود' },
    ]);
  });

  it('writes numbers as words and keeps English words', () => {
    const text = preparePersianForReading('در سال ۲۰۲۷ با React می‌سازند (رایگان)');
    expect(text).toMatch(/هِزار و بیست و/);
    expect(text).toContain('React می‌سازن');
    expect(text).not.toMatch(/[()\d]/);
  });

  it('puts the stress on the last vowel and says the linking sound lightly', () => {
    // k e t ɑ b + e: 100 marks the stress, 200 the light vowel
    const stress = readPersianWord('ketAb-e').map((id) => Math.floor(id / 100));
    expect(stress).toEqual([0, 0, 0, 1, 0, 2]);
  });

  it('spells short names and knows words of the list', () => {
    const words = new Map([['ai', 'ˈaɪ'], ['app', 'ˈæ p']]);
    expect(readEnglishWord('AI', words)).toHaveLength(2);
    expect(readEnglishWord('apps', words)).toHaveLength(3);
    expect(readEnglishWord('blorfing', words).length).toBeGreaterThan(4);
  });
});
