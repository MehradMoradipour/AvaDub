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

/**
 * Applies user pronunciation overrides (`term = pronunciation`) to TTS input text
 * so brand names, technical acronyms, or names are pronounced accurately.
 */
export function applyGlossaryPronunciation(text: string, customRawText: string): string {
  if (!text || !customRawText || !customRawText.trim()) return text;
  const entries = parseCustomGlossary(customRawText).filter((e) => Boolean(e.pronunciation));
  if (entries.length === 0) return text;

  // Match longer phrases first so multi-word terms take precedence over single words
  entries.sort((a, b) => b.term.length - a.term.length);

  let out = text;
  for (const entry of entries) {
    const escaped = escapeRegex(entry.term);
    const isAscii = /^[A-Za-z0-9._-]+$/.test(entry.term);
    const re = isAscii
      ? new RegExp(`\\b${escaped}\\b`, 'gi')
      : new RegExp(escaped, 'g');
    out = out.replace(re, entry.pronunciation!);
  }
  return out;
}
