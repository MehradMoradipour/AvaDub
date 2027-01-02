import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyGlossaryPronunciation,
  mergeGlossaryTerms,
  parseCustomGlossary,
  translateWithGlossary,
} from '../src/shared/glossary';

describe('Custom Glossary & Pronunciation Dictionary', () => {
  it('parses term=pronunciation, arrow syntax, plain terms, and ignores comments', () => {
    const raw = `
      # My custom Persian terms
      Shopify = شاپیفای
      Claude AI -> کلود اِی آی
      Antigravity
      shopify = duplicate ignored
    `;
    const parsed = parseCustomGlossary(raw);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toEqual({ term: 'Shopify', pronunciation: 'شاپیفای' });
    expect(parsed[1]).toEqual({ term: 'Claude AI', pronunciation: 'کلود اِی آی' });
    expect(parsed[2]).toEqual({ term: 'Antigravity', pronunciation: undefined });
  });

  it('merges user glossary ahead of auto-extracted video glossary without duplicates', () => {
    const merged = mergeGlossaryTerms('Shopify = شاپیفای\nAvaDub', ['Shopify', 'YouTube', 'React']);
    expect(merged).toEqual(['Shopify (شاپیفای)', 'AvaDub', 'YouTube', 'React']);
  });

  it('applies pronunciation overrides for both Latin and Persian terms before TTS', () => {
    const glossary = 'NextJS = نِکست جِی اِس\nاوپن‌کلاد = اُپِن کلود';
    const input = 'امروز با NextJS و اوپن‌کلاد کار می‌کنیم.';
    const out = applyGlossaryPronunciation(input, glossary);
    expect(out).toContain('نِکست جِی اِس');
    expect(out).toContain('اُپِن کلود');
    expect(out).not.toContain('NextJS');
  });

  it('replaces whole words with their endings, never a part of another word', () => {
    const replace = (text: string) => applyGlossaryPronunciation(text, 'خطا = ارور\ncat = گربه');
    expect(replace('خطاها رو ببین، خطایی نیست.')).toBe('ارورها رو ببین، اروری نیست.');
    expect(replace('cats, category')).toBe('گربهs, category');
  });
});

describe('Word list with a translator that takes no word list', () => {
  /** Translates word by word, and copies what it does not know, as the small models do. */
  const dictionary: Record<string, string> = { the: '', server: 'سرور', is: '', slow: 'کنده' };
  const translate = vi.fn(async (text: string) =>
    text
      .split(' ')
      .map((word) => dictionary[word.toLowerCase()] ?? word)
      .filter(Boolean)
      .join(' ')
  );

  beforeEach(() => {
    translate.mockClear();
  });

  it('replaces the usual translation of a word', async () => {
    const line = await translateWithGlossary('The server is slow', 'server = خدمتگزار', translate);
    expect(line).toBe('خدمتگزار کنده');
  });

  it('writes a name that the model left as it was', async () => {
    const line = await translateWithGlossary('Shopify is slow', 'Shopify = شاپیفای', translate);
    expect(line).toBe('شاپیفای کنده');
  });

  it('does no extra work for lines without a word of the list', async () => {
    await translateWithGlossary('The server is slow', 'terminal = پایانه', translate);
    expect(translate).toHaveBeenCalledTimes(1);
  });
});
