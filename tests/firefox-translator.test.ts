import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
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

  // The build downloads the model, so it can be missing in a fresh copy of the code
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
