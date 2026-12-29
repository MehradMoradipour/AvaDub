import { stripPersianDiacritics } from './persian/persian-g2p';

export interface GlossaryEntry {
  term: string;
  pronunciation?: string;
}

const REGEX_META_RE = /[.*+?^${}()|[\]\\]/g;

function escapeRegex(text: string): string {
  return text.replace(REGEX_META_RE, '\\$&');
}

/**
 * Parses user-defined custom glossary / pronunciation dictionary lines.
 * Supported formats (one per line):
 *   - `Shopify = شاپیفای`  (translation hint + TTS pronunciation replacement)
 *   - `Claude -> کلود`     (arrow separator also accepted)
 *   - `OpenAI`             (preserve brand/term as-is in translation prompt glossary)
 * Lines starting with `#` are ignored as comments.
 */
export function parseCustomGlossary(rawText: string): GlossaryEntry[] {
  if (!rawText || !rawText.trim()) return [];
  const entries: GlossaryEntry[] = [];
  const seen = new Set<string>();

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const sepMatch = line.match(/^(.+?)\s*(?:=|->|=>|:)\s*(.+)$/);
    const term = (sepMatch ? sepMatch[1] : line).trim();
    const pronunciation = sepMatch ? sepMatch[2].trim() : undefined;
    if (!term || term.length > 64) continue;

    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    entries.push({
      term,
      pronunciation: pronunciation && pronunciation.length <= 96 ? pronunciation : undefined,
    });
    if (entries.length >= 60) break;
  }

  return entries;
}

/**
 * Merges user custom glossary terms with auto-extracted video glossary terms
 * for LLM / Gemini / OpenAI translation prompts (deduplicated, user terms first).
 */
export function mergeGlossaryTerms(
  customRawText: string,
  autoGlossary?: string[]
): string[] {
  const entries = parseCustomGlossary(customRawText);
  const out: string[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const label = entry.pronunciation ? `${entry.term} (${entry.pronunciation})` : entry.term;
    const key = entry.term.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(label);
    }
  }

  for (const term of autoGlossary ?? []) {
    const clean = term.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
    if (out.length >= 24) break;
  }

  return out;
}

/** Persian endings that may follow a word without changing it, as in «کشورهای» or «کشورتون». */
const PERSIAN_ENDINGS = '(?:\\u200c?(?:های|ها|هایی|یی|ی|مون|تون|شون|مان|تان|شان|م|ت|ش|و|رو|ای|ه|یه)){0,2}';
const LATIN_ENDINGS = "(?:['’]?s)?";

/** Finds a word with its usual endings, but not as a part of another word. */
function matchWord(word: string): RegExp {
  const endings = /[\u0600-\u06FF]/.test(word) ? PERSIAN_ENDINGS : LATIN_ENDINGS;
  return new RegExp(
    `(?<![\\p{L}\\p{N}\\u200c])${escapeRegex(word)}(?=${endings}(?![\\p{L}\\p{N}]))`,
    'giu'
  );
}

function replaceWord(text: string, word: string, replacement: string): string {
  const replaced = text.replace(matchWord(word), () => replacement);
  // «خطایی» becomes «اروری», because only words that end in a vowel take a second ی
  const endsInVowel = /[اوهی]$/.test(stripPersianDiacritics(replacement));
  return endsInVowel ? replaced : replaced.replaceAll(`${replacement}یی`, `${replacement}ی`);
}

/** Longer entries first, so "VS Code" wins over "Code". */
function sortByLength(entries: GlossaryEntry[]): GlossaryEntry[] {
  return [...entries].sort((a, b) => b.term.length - a.term.length);
}

/**
 * Applies user pronunciation overrides (`term = pronunciation`) to TTS input text
 * so brand names, technical acronyms, or names are pronounced accurately.
 */
export function applyGlossaryPronunciation(text: string, customRawText: string): string {
  return sortByLength(parseCustomGlossary(customRawText)).reduce(
    (line, { term, pronunciation }) =>
      pronunciation ? replaceWord(line, term, pronunciation) : line,
    text
  );
}

/** Invented words that the translation models copy as they are. */
const STAND_INS = ['XQZ', 'XQV', 'XQJ'];

const hasWord = (text: string, word: string) =>
  stripPersianDiacritics(text).toLowerCase().includes(stripPersianDiacritics(word).toLowerCase());

/**
 * Translates a line and makes sure that the user's words are in the result. The local
 * models take no word list, so the result is corrected: the word itself or its usual
 * translation is replaced, and as a last step the line is translated with a stand-in.
 */
export async function translateWithGlossary(
  text: string,
  customRawText: string,
  translate: (text: string) => Promise<string>,
  translateWord: (word: string) => Promise<string> = translate
): Promise<string> {
  const used = sortByLength(parseCustomGlossary(customRawText)).filter(({ term }) =>
    matchWord(term).test(text)
  );
  let line = await translate(text);
  if (used.length === 0 || !line) return line;

  const missing: GlossaryEntry[] = [];
  for (const entry of used) {
    const wanted = entry.pronunciation ?? entry.term;
    if (hasWord(line, wanted)) continue;
    const usual = (await translateWord(entry.term)).replace(/[.!?؟،\s]+$/, '');
    const corrected = [entry.term, usual]
      .filter(Boolean)
      .reduce((result, word) => replaceWord(result, word, wanted), line);
    if (corrected === line) missing.push(entry);
    line = corrected;
  }
  if (missing.length === 0 || missing.length > STAND_INS.length) return line;

  const marked = missing.reduce(
    (result, { term }, index) => replaceWord(result, term, STAND_INS[index]),
    text
  );
  const translated = await translate(marked);
  if (!missing.every((_, index) => translated.includes(STAND_INS[index]))) return line;
  return used.reduce((result, { term, pronunciation }) => {
    const wanted = pronunciation ?? term;
    const index = missing.findIndex((entry) => entry.term === term);
    return index < 0
      ? replaceWord(result, term, wanted)
      : result.replace(new RegExp(`${STAND_INS[index]}s?`, 'g'), () => wanted);
  }, translated);
}
