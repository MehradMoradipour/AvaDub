import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clarifyAcademicTerms,
  decodeByteTokens,
  FirefoxTranslator,
  splitSentences,
} from '../src/engines/local/firefox-translator';
import { getModelFiles, getTranslationRoute } from '../src/shared/models/firefox-models';

const BASE_URL = 'chrome-extension://avadub/';
const hasModel = fs.existsSync('public/models/en-fa/model.enfa.intgemm.alphas.bin.gz');

describe('Small translator', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns byte codes back into characters', () => {
    expect(decodeByteTokens('سال <0xDB><0xB1><0xDB><0xB3> بود')).toBe('سال ۱۳ بود');
    expect(decodeByteTokens('a<0x40>b')).toBe('a@b');
  });

  it('translates sentence by sentence', () => {
    expect(splitSentences('Hello there. How are you?  Fine.', 'en')).toEqual([
      'Hello there.',
      'How are you?',
      'Fine.',
    ]);
  });

  it('reaches other languages through English', () => {
    expect(getTranslationRoute('en', 'fa')).toEqual(['en-fa']);
    expect(getTranslationRoute('de', 'prs')).toEqual(['de-en', 'en-fa']);
    expect(getTranslationRoute('fa', 'en')).toEqual(['fa-en']);
    expect(getTranslationRoute('prs', 'fa')).toEqual([]);
  });

  it('takes only English to Persian from the extension itself', () => {
    expect(getModelFiles('en-fa', BASE_URL).model).toMatch(/^chrome-extension:/);
    expect(getModelFiles('de-en', BASE_URL).model).toMatch(/^https:.*\/de-en\/.*deen/);
  });

  it('only rephrases academic uses of major and a paper with a deadline', () => {
    expect(clarifyAcademicTerms('I’m a physics major. He was an economics major in college.'))
      .toBe('I’m a student of physics. He was a student of economics in college.');
    expect(clarifyAcademicTerms('She is a computer science major at Yale.'))
      .toBe('She is a student of computer science at Yale.');
    expect(clarifyAcademicTerms('My history paper is due tomorrow.'))
      .toBe('My paper on history is due tomorrow.');
    for (const line of [
      'The major asked the soldiers to wait.',
      'She is a major general.',
      'It is a government major project.',
      'It is a major change in our plan.',
      'He reads his paper every morning.',
      'We printed our notes on white paper.',
      'My history paper is on the table.',
    ]) expect(clarifyAcademicTerms(line)).toBe(line);
  });

  // The build downloads the model, so it can be missing in a fresh copy of the code
  it.runIf(hasModel)('distinguishes a field of study from military rank and importance', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      expect(url.startsWith(BASE_URL)).toBe(true);
      return new Response(fs.readFileSync(path.join('public', url.slice(BASE_URL.length))));
    });
    const translator = new FirefoxTranslator(BASE_URL);
    try {
      const translate = (line: string) => translator.translate(line, 'en', 'fa');
      expect(await translate('The major asked the soldiers to wait.')).toContain('سرگرد');
      expect(await translate('This is a major change in our plan.')).toContain('بزرگ');
      const history = await translate('My sister is a history major at the university.');
      expect(history).toContain('دانشجوی تاریخ');
      const government = await translate('At university I was a government major.');
      expect(government).toContain('علوم سیاسی');
      expect(government).not.toContain('سرگرد');
      expect(await translate('My history paper is due tomorrow.')).toContain('مقاله');
      expect(await translate('He reads the paper every morning before breakfast.')).toContain('روزنامه');
      expect(await translate('We printed the map on white paper.')).toContain('کاغذ');
    } finally {
      translator.dispose();
    }
  });

  it.runIf(hasModel)('translates with the real model', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      const data = fs.readFileSync(path.join('public', url.replace(BASE_URL, '')));
      return new Response(data);
    });
    const translator = new FirefoxTranslator(BASE_URL);
    const text = await translator.translate('My house is big. I like books.', 'en', 'fa');
    expect(text).toContain('خانه');
    expect(text).toContain('کتاب');
  });
});
