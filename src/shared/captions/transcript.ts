export interface RawCaptionEvent {
  startMs: number;
  endMs: number;
  text: string;
  /** The captions mark another speaker at the start of this text. */
  newSpeaker?: boolean;
}

export interface TimedSentenceCue {
  index: number;
  startMs: number;
  endMs: number;
  text: string;
  newSpeaker?: boolean;
}

export interface VideoContextPack {
  videoId: string;
  title: string;
  lang: string;
  glossary: string[];
  cues: TimedSentenceCue[];
}

const NOISE_ONLY_RE = /^[\s♪♫]*(?:\[[^\]]+\]|\([^)]+\)|♪+|♫+)[\s♪♫]*$/;

const COMMON_TITLE_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'into', 'about',
  'how', 'what', 'when', 'where', 'why', 'who', 'will', 'using', 'build', 'make',
  'create', 'learn', 'guide', 'tutorial', 'full', 'course', 'best', 'free',
  'new', 'step', 'steps', 'easy', 'fast', 'quick', 'complete', 'beginners',
  'beginner', 'today', 'video', 'watch', 'explained', 'simple', 'tips',
  'tricks', 'start', 'getting', 'started', 'minute', 'minutes', 'hours',
]);

/** Only YouTube pages deliver captions to the app. */
export function isYouTubeUrl(url: string | undefined): boolean {
  if (!url || !URL.canParse(url)) return false;
  const { protocol, hostname, port, username, password } = new URL(url);
  return protocol === 'https:' && !port && !username && !password &&
    /(^|\.)youtube\.com$/.test(hostname);
}

/**
 * Parses YouTube's json3 timedtext payload into clean, ordered raw caption events.
 */
export function parseYoutubeJson3(rawJson: string): RawCaptionEvent[] {
  if (!rawJson || !rawJson.trim()) return [];
  let parsed: {
    events?: Array<{
      tStartMs?: number;
      dDurationMs?: number;
      segs?: Array<{ utf8?: string }>;
    }>;
  };
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }

  const events = Array.isArray(parsed?.events) ? parsed.events : [];
  const raw: RawCaptionEvent[] = [];

  for (const ev of events) {
    if (!Array.isArray(ev?.segs) || typeof ev.tStartMs !== 'number' || !Number.isFinite(ev.tStartMs)) continue;
    if (ev.dDurationMs !== undefined && !Number.isFinite(ev.dDurationMs)) continue;
    const text = ev.segs
      .map((s) => typeof s?.utf8 === 'string' ? s.utf8 : '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || NOISE_ONLY_RE.test(text)) continue;

    const startMs = Math.max(0, Math.round(ev.tStartMs));
    const durMs = Math.max(400, Math.round(ev.dDurationMs ?? 2000));
    raw.push({ startMs, endMs: startMs + durMs, text });
  }

  raw.sort((a, b) => a.startMs - b.startMs);
  return raw;
}

/** Captions often write ">>" when another person starts to speak. */
function splitAtSpeakerMarks(events: RawCaptionEvent[]): RawCaptionEvent[] {
  return events.flatMap((event) => {
    if (!event.text.includes('>>')) return [event];
    const parts = event.text.split(/\s*>>+\s*/);
    const length = parts.join('').length || 1;
    let startMs = event.startMs;
    return parts.flatMap((text, i) => {
      const endMs = startMs + ((event.endMs - event.startMs) * text.length) / length;
      const part = { startMs: Math.round(startMs), endMs: Math.round(endMs), text };
      startMs = endMs;
      return text ? [{ ...part, newSpeaker: i > 0 }] : [];
    });
  });
}

/**
 * Merges fragmented or punctuation-less YouTube caption cues into clean,
 * complete sentences so Persian translation has full grammatical context.
 */
export function mergeIntoFullSentences(
  captionEvents: RawCaptionEvent[],
  options?: {
    pauseGapMs?: number;
    maxWords?: number;
    maxDurationMs?: number;
    minWordsForPauseSplit?: number;
  }
): TimedSentenceCue[] {
  const rawEvents = splitAtSpeakerMarks(captionEvents);
  if (!rawEvents.length) return [];

  const pauseGapMs = options?.pauseGapMs ?? 650;
  const maxWords = options?.maxWords ?? 18;
  const maxDurationMs = options?.maxDurationMs ?? 8200;
  const minWordsForPauseSplit = options?.minWordsForPauseSplit ?? 5;

  const sentences: TimedSentenceCue[] = [];
  let bufText = '';
  let bufStartMs = 0;
  let bufEndMs = 0;
  let bufWords = 0;
  let bufNewSpeaker = false;

  const flush = () => {
    const cleaned = bufText.replace(/\s+/g, ' ').trim();
    if (cleaned) {
      sentences.push({
        index: sentences.length,
        startMs: bufStartMs,
        endMs: Math.max(bufEndMs, bufStartMs + 1200),
        text: cleaned,
        ...(bufNewSpeaker && { newSpeaker: true }),
      });
    }
    bufNewSpeaker = false;
    bufText = '';
    bufStartMs = 0;
    bufEndMs = 0;
    bufWords = 0;
  };

  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    const cleanPiece = ev.text
      .replace(/\[[^\]]*(?:music|applause|laughter)[^\]]*\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanPiece) continue;

    // Two people never share a line, because each one gets an own voice
    if (ev.newSpeaker) {
      flush();
      bufNewSpeaker = true;
    }

    // If there is a long silence gap before this cue and we already have a phrase, flush first
    if (bufWords >= minWordsForPauseSplit && ev.startMs - bufEndMs >= pauseGapMs) {
      flush();
    }

    if (!bufText) {
      bufStartMs = ev.startMs;
    }

    // Avoid duplicating exact overlapping trailing words from rolling captions
    const pieceWords = cleanPiece.split(/\s+/).filter(Boolean);
    if (bufText && bufText.toLowerCase().endsWith(cleanPiece.toLowerCase())) {
      bufEndMs = Math.max(bufEndMs, ev.endMs);
      continue;
    }

    bufText = bufText ? `${bufText} ${cleanPiece}` : cleanPiece;
    bufEndMs = Math.max(bufEndMs, ev.endMs);
    bufWords += pieceWords.length;

    const endsSentence = /[.!?؟]["'»)]*$/.test(bufText);
    const endsClause = /[,;،؛]["'»)]*$/.test(bufText);
    const spanMs = bufEndMs - bufStartMs;

    const nextGap = i + 1 < rawEvents.length ? rawEvents[i + 1].startMs - bufEndMs : 9999;

    // If a cue contains an internal sentence boundary (e.g. "...for you. Now, here's..."),
    // flush up to the sentence end and carry the trailing new sentence into the next cue!
    const internalSentenceBreak = bufText.match(/^([\s\S]+?[.!?؟]["'»)]*)\s+([A-Z\u0600-\u06FF][\s\S]+)$/);
    if (internalSentenceBreak && internalSentenceBreak[1].split(/\s+/).length >= 4) {
      const head = internalSentenceBreak[1].trim();
      const tail = internalSentenceBreak[2].trim();
      const ratio = head.length / Math.max(1, bufText.length);
      const splitMs = Math.round(bufStartMs + spanMs * ratio);
      sentences.push({
        index: sentences.length,
        startMs: bufStartMs,
        endMs: Math.max(bufStartMs + 900, splitMs),
        text: head,
        ...(bufNewSpeaker && { newSpeaker: true }),
      });
      bufNewSpeaker = false;
      bufText = tail;
      bufStartMs = Math.max(bufStartMs + 900, splitMs);
      bufWords = tail.split(/\s+/).filter(Boolean).length;
      continue;
    }

    if (
      (endsSentence && bufWords >= 3) ||
      (endsClause && bufWords >= 12) ||
      (bufWords >= maxWords && (nextGap >= 250 || bufWords >= maxWords + 4)) ||
      spanMs >= maxDurationMs
    ) {
      flush();
    }
  }

  flush();

  // Ensure non-overlapping end timestamps for crisp subtitle & dubbing windows
  for (let i = 0; i < sentences.length - 1; i++) {
    const nextStart = sentences[i + 1].startMs;
    if (sentences[i].endMs > nextStart) {
      sentences[i].endMs = Math.max(sentences[i].startMs + 800, nextStart - 40);
    }
  }

  return sentences;
}

/**
 * Extracts key brand, product, and proper terms from the video title and opening cues
 * so the translator preserves names consistently instead of mistranslating them.
 */
export function extractVideoGlossary(
  title: string,
  cues: TimedSentenceCue[],
  maxTerms = 12
): string[] {
  const counts = new Map<string, number>();

  const addCandidate = (raw: string, weight: number) => {
    const term = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9.+#-]+$/g, '').trim();
    if (term.length < 2 || term.length > 28) return;
    if (/^\d+$/.test(term)) return;
    const lower = term.toLowerCase();
    if (COMMON_TITLE_STOPWORDS.has(lower)) return;
    counts.set(term, (counts.get(term) ?? 0) + weight);
  };

  // Multi-word capitalized phrases & tech terms from title get strong priority
  const titleMatches =
    title.match(
      /\b(?:[A-Z][a-z0-9]+(?:\s+(?:AI|ML|JS|OS|Pro|Studio|Code|Cloud|API|GPT|\d+))?|[A-Z]{2,6}|[A-Za-z]+\.(?:js|py|io|ai))\b/g
    ) ?? [];
  for (const m of titleMatches) {
    addCandidate(m, 5);
  }

  // Scan first 50 cues for recurring proper nouns / acronyms (not sentence-initial words)
  for (const cue of cues.slice(0, 50)) {
    const words = cue.text.split(/\s+/);
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      if (/^[A-Z][a-zA-Z0-9.+#-]{1,}$/.test(w) || /^[A-Z]{2,6}$/.test(w)) {
        addCandidate(w, 1);
      }
    }
  }

  return [...counts.entries()]
    .filter(([, score]) => score >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxTerms)
    .map(([term]) => term);
}
