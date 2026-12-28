import { describe, expect, it } from 'vitest';
import {
  applyGlossaryPronunciation,
  mergeGlossaryTerms,
  parseCustomGlossary,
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
});
