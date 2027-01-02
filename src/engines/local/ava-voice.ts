import * as ort from 'onnxruntime-web/wasm';
import { pcmToWavBuffer } from '../../audio/wav';
import { AVA_MODEL_ID } from '../../shared/models/model-ids';
import { correctPersianSounds } from '../../shared/persian/spoken-persian';
import { PIPER_OPFS_DIR } from '../files/model-cache';
import { loadModelFile } from '../files/opfs';

/**
 * tiny-ava v2 by Mehdi Allahyari (OncillaAI): one small model with several voices. It reads
 * whole Persian sentences with a small reading model, and English words with a word list.
 */
const VOICE_REPO =
  'https://huggingface.co/mehdi-hf/tiny-ava/resolve/3640815e1b1b428421b48f4a4b760e678f27dd39';
const READER_REPO =
  'https://huggingface.co/spaces/mehdi-hf/tiny-ava-demo/resolve/32c6b37876370eb3bab73c77fbfb81e54b2c4b48';

/** The voice itself comes last, because its file tells that the download is complete. */
const FILES = {
  encoder: { url: `${READER_REPO}/assets/g2p/g2p_encoder.onnx`, name: '.onnx.encoder', bytes: 3_459_754 },
  decoder: { url: `${READER_REPO}/assets/g2p/g2p_decoder.onnx`, name: '.onnx.decoder', bytes: 5_305_604 },
  words: { url: `${READER_REPO}/assets/lexicon_en.tsv`, name: '.onnx.words', bytes: 3_454_357 },
  voice: { url: `${VOICE_REPO}/onnx/tiny-ava-v2.onnx`, name: '.onnx', bytes: 36_034_045 },
};
const TOTAL_BYTES = Object.values(FILES).reduce((sum, { bytes }) => sum + bytes, 0);

/** The place of each voice in the model. */
const VOICE_NUMBERS: Record<string, bigint> = {
  'ava-parisa': 0n,
  'ava-man': 1n,
  'ava-mana': 2n,
};

const SAMPLE_RATE = 24000;
const PITCH_RANGE = 1.05;
const PAUSE_SECONDS = 0.1;

const PUNCTUATION = [',', '.', '?', '!', ';', ':', '"', "'", '(', ')', '—', '…'];
/** The symbols of the model, in its order: signs, punctuation, consonants, vowels. */
const SYMBOLS = [
  '<pad>', '<bos>', '<eos>', '<sp>', '<unk>',
  ...PUNCTUATION,
  ...'p b t d k ɡ f v θ ð s z ʃ ʒ h m n ŋ l ɹ j w tʃ dʒ ɾ ʔ q x r'.split(' '),
  ...'ə ɐ ɚ ᵻ ɪ i iː ɛ æ ʌ ɑː ɔ ɔː ʊ uː ɜː eɪ aɪ ɔɪ oʊ aʊ iə oː ɑːɹ ɔːɹ oːɹ ɪɹ ɛɹ ʊɹ aɪɚ aɪə əl n̩ a e o u ɑ'.split(' '),
];
const SYMBOL_IDS = new Map(SYMBOLS.map((symbol, id) => [symbol, id]));
const [START, END, SPACE] = ['<bos>', '<eos>', '<sp>'].map((sign) => SYMBOL_IDS.get(sign)!);
const FIRST_SOUND = SYMBOL_IDS.get('p')!;
const FIRST_VOWEL = SYMBOL_IDS.get('ə')!;
/** Each number carries a symbol and how strongly it is spoken: strength × 100 + symbol. */
const STRESS = 100;
const PRIMARY = 1;
const LIGHT = 2;

/** What the letters of the reading model stand for. */
const PERSIAN_SOUNDS: Record<string, string> = {
  a: 'a', A: 'ɑ', e: 'e', o: 'o', i: 'i', u: 'u',
  p: 'p', b: 'b', t: 't', d: 'd', k: 'k', g: 'ɡ', q: 'q', '?': 'ʔ',
  f: 'f', v: 'v', s: 's', z: 'z', S: 'ʃ', Z: 'ʒ', ';': 'ʒ', x: 'x', h: 'h',
  C: 'tʃ', j: 'dʒ', m: 'm', n: 'n', l: 'l', r: 'r', y: 'j',
};

const LETTER_NAMES: Record<string, string> = {
  a: 'ˈeɪ', b: 'b ˈiː', c: 's ˈiː', d: 'd ˈiː', e: 'ˈiː', f: 'ˈɛ f', g: 'dʒ ˈiː', h: 'ˈeɪ tʃ',
  i: 'ˈaɪ', j: 'dʒ ˈeɪ', k: 'k ˈeɪ', l: 'ˈɛ l', m: 'ˈɛ m', n: 'ˈɛ n', o: 'ˈoʊ', p: 'p ˈiː',
  q: 'k j ˈuː', r: 'ˈɑːɹ', s: 'ˈɛ s', t: 't ˈiː', u: 'j ˈuː', v: 'v ˈiː', w: 'd ˈʌ b əl j uː',
  x: 'ˈɛ k s', y: 'w ˈaɪ', z: 'z ˈiː',
};
/** Capital letters that are read as a word. */
const SPOKEN_ACRONYMS = new Set(['JSON', 'NASA', 'NATO', 'RAM', 'ROM', 'SIM', 'PIN']);
/** Names the word list does not have. */
const NAMES: Record<string, string> = {
  shopify: 'ʃ ˈɑː p ɪ f aɪ',
  json: 'dʒ ˈeɪ s ə n',
  figma: 'f ˈɪ ɡ m ə',
};
/** For unknown English words: letters to sounds, the longest first. */
const LETTER_SOUNDS: Record<string, string> = {
  tion: 'ʃ ə n', ch: 'tʃ', sh: 'ʃ', th: 'θ', ph: 'f', ng: 'ŋ', ee: 'iː', ea: 'iː', oo: 'uː',
  ou: 'aʊ', ow: 'aʊ', ai: 'eɪ', ay: 'eɪ', ck: 'k',
  a: 'æ', b: 'b', c: 'k', d: 'd', e: 'ɛ', f: 'f', g: 'ɡ', h: 'h', i: 'ɪ', j: 'dʒ', k: 'k', l: 'l',
  m: 'm', n: 'n', o: 'ɑː', p: 'p', q: 'k', r: 'ɹ', s: 's', t: 't', u: 'ʌ', v: 'v', w: 'w',
  x: 'k s', y: 'j', z: 'z',
};
const LETTER_SOUNDS_RE = new RegExp(Object.keys(LETTER_SOUNDS).join('|'), 'g');

const PUNCTUATION_FORMS: Record<string, string> = {
  '،': ',', '؟': '?', '؛': ';', '«': '"', '»': '"', '“': '"', '”': '"', '‘': "'", '’': "'", '–': '—',
};

/** ByT5 numbers bytes from 3 on, after the signs for padding, end and unknown. */
const BYTE_OFFSET = 3;
const TEXT_END = 1;
const BLANK = 32 + BYTE_OFFSET;
/** The reading model gets slow and loses its place in long pieces. */
const MAX_PIECE_LETTERS = 80;
const GOOD_PIECE_LETTERS = 30;
/** No linking sound comes before these words, so a piece can begin with them. */
const PIECE_STARTS = new Set([
  'که', 'و', 'ولی', 'اما', 'چون', 'اگه', 'تا', 'به', 'از', 'با', 'در', 'برای',
]);
const MAX_READER_STEPS = 256;

const PERSIAN_RE = /[\u0600-\u06FF]/;

type OrtSession = ort.InferenceSession;

interface Loaded {
  encoder: OrtSession;
  decoder: OrtSession;
  voice: OrtSession;
  words: Map<string, string>;
}

/** Turns "s ˈiː" into numbers for the model. */
function toSounds(notation: string): number[] {
  return notation.split(/\s+/).flatMap((part) => {
    const strength = part.startsWith('ˈ') ? PRIMARY : part.startsWith('ˌ') ? LIGHT : 0;
    const id = SYMBOL_IDS.get(strength ? part.slice(1) : part);
    return id === undefined ? [] : [id + strength * STRESS];
  });
}

/** Turns a word such as "ketAb-e" into numbers. The stress is on the last vowel. */
export function readPersianWord(sounds: string): number[] {
  const [, stem, linking = ''] = /^(.*?)(?:-(ye|e))?$/.exec(sounds)!;
  const toIds = (letters: string) =>
    [...letters].flatMap((letter) => SYMBOL_IDS.get(PERSIAN_SOUNDS[letter]) ?? []);
  // The stop before a vowel at the start of a word is not heard
  const ids = toIds(stem.replaceAll('-', '').replace(/^\?(?=[aAeoiu])/, ''));
  const lastVowel = ids.filter((id) => id >= FIRST_VOWEL).at(-1);
  if (lastVowel !== undefined) ids[ids.lastIndexOf(lastVowel)] += PRIMARY * STRESS;
  const link = toIds(linking).map((id) => (id >= FIRST_VOWEL ? id + LIGHT * STRESS : id));
  return [...ids, ...link];
}

export function readEnglishWord(word: string, words: Map<string, string>): number[] {
  const lower = word.toLowerCase();
  const find = (text: string) => NAMES[text] ?? words.get(text);
  const spell = () => [...lower].map((letter) => LETTER_NAMES[letter] ?? '').join(' ');
  if (/^[A-Z]{2,4}$/.test(word) && !SPOKEN_ACRONYMS.has(word)) return toSounds(spell());

  const known = find(lower);
  if (known) return toSounds(known);
  for (const [ending, sound] of [['s', 'z'], ['ing', 'ɪ ŋ'], ['ed', 'd']]) {
    if (!lower.endsWith(ending)) continue;
    const stem = lower.slice(0, -ending.length);
    const base = find(stem) ?? find(`${stem}e`);
    if (base) return toSounds(`${base} ${sound}`);
  }
  if (!/[aeiouy]/.test(lower)) return toSounds(spell());
  return toSounds(lower.replace(LETTER_SOUNDS_RE, (letters) => `${LETTER_SOUNDS[letters]} `));
}

/** A punctuation mark, or some words of one language. */
type Piece = { sign: string; text?: undefined } | { sign?: undefined; text: string };

export function splitForReading(text: string): Piece[] {
  const plain = [...text.normalize('NFC')]
    .map((letter) => PUNCTUATION_FORMS[letter] ?? letter)
    .join('')
    .replace(/[\u064B-\u064D\u0652-\u065F\u0670\u0640]/g, '')
    .replace(/-+/g, ' ')
    .replace(/([A-Za-z])\u200C?(?=[\u0600-\u06FF])|([\u0600-\u06FF])\u200C?(?=[A-Za-z])/g, '$1$2 ')
    // ChatGPT and Next.js
    .replace(/([a-z])(?=[A-Z])|([A-Za-z])\.(?=[A-Za-z])/g, '$1$2 ');

  return plain.split(/((?<![A-Za-z])'|'(?![A-Za-z])|[,.?!;:"()—…])/).flatMap((part): Piece[] => {
    if (PUNCTUATION.includes(part)) return [{ sign: part }];
    const pieces: string[] = [];
    let isLastPersian: boolean | null = null;
    for (const word of part.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w))) {
      const isPersian = PERSIAN_RE.test(word);
      const last = pieces.at(-1);
      const limit = PIECE_STARTS.has(word) ? GOOD_PIECE_LETTERS : MAX_PIECE_LETTERS;
      if (last && isPersian === isLastPersian && last.length + word.length < limit) {
        pieces[pieces.length - 1] = `${last} ${word}`;
      } else {
        pieces.push(word);
      }
      isLastPersian = isPersian;
    }
    return pieces.map((piece) => ({ text: piece }));
  });
}

/** A few sounds come out louder than a WAV file can hold. */
function limitPeak(samples: Float32Array): Float32Array {
  const peak = samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
  return peak > 1 ? samples.map((sample) => sample / peak) : samples;
}

/** Persian voices that share one model of 48 MB. Reading and speaking are separate steps. */
export class AvaVoice {
  private loaded: Loaded | null = null;
  private loading: Promise<Loaded> | null = null;

  get isLoaded(): boolean {
    return this.loaded !== null;
  }

  load(onProgress?: (loaded: number, total: number) => void): Promise<Loaded> {
    if (this.loaded) return Promise.resolve(this.loaded);
    this.loading ??= this.loadFiles(onProgress)
      .then((loaded) => (this.loaded = loaded))
      .finally(() => (this.loading = null));
    return this.loading;
  }

  private async loadFiles(onProgress?: (loaded: number, total: number) => void): Promise<Loaded> {
    let done = 0;
    const files: ArrayBuffer[] = [];
    for (const { url, name, bytes } of Object.values(FILES)) {
      const before = done;
      files.push(
        await loadModelFile(PIPER_OPFS_DIR, AVA_MODEL_ID + name, url, (loaded) =>
          onProgress?.(before + loaded, TOTAL_BYTES)
        )
      );
      done += bytes;
    }
    const [encoder, decoder, wordList, voice] = files;
    const words = new Map<string, string>();
    for (const line of new TextDecoder().decode(wordList).split('\n')) {
      const tab = line.indexOf('\t');
      if (tab > 0) words.set(line.slice(0, tab), line.slice(tab + 1).trim());
    }
    const open = (bytes: ArrayBuffer) =>
      ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    return {
      encoder: await open(encoder),
      decoder: await open(decoder),
      voice: await open(voice),
      words,
    };
  }

  /** The sounds of a text, for `speak`. Every sentence begins with the sign for a start. */
  async read(text: string): Promise<number[]> {
    const { words } = await this.load();
    const sounds: number[] = [];
    let sentence: number[] = [];
    const finishSentence = () => {
      if (sentence.some((id) => id % STRESS >= FIRST_SOUND)) sounds.push(START, ...sentence, END);
      sentence = [];
    };
    const addWord = (word: number[]) => {
      if (word.length === 0) return;
      if ((sentence.at(-1) ?? 0) % STRESS >= FIRST_SOUND) sentence.push(SPACE);
      sentence.push(...word);
    };

    for (const { sign, text: piece } of splitForReading(text)) {
      if (sign !== undefined) {
        const id = SYMBOL_IDS.get(sign)!;
        if (sentence.length > 0 && sentence.at(-1) !== id) sentence.push(id);
        if ('.?!…'.includes(sign)) finishSentence();
      } else if (PERSIAN_RE.test(piece)) {
        for (const word of await this.readPersian(piece)) addWord(readPersianWord(word));
      } else {
        for (const [word] of piece.matchAll(/[A-Za-z]+(?:'[A-Za-z]+)?/g)) {
          addWord(readEnglishWord(word, words));
        }
      }
    }
    if (sentence.length > 0) {
      if (sentence.at(-1)! % STRESS >= FIRST_SOUND) sentence.push(SYMBOL_IDS.get('.')!);
      finishSentence();
    }
    return sounds;
  }

  private async readPersian(piece: string): Promise<string[]> {
    const written = piece.split(' ');
    const heard = (await this.runReader(piece)).split(/\s+/).filter(Boolean);
    if (written.length !== heard.length) {
      // The model joined or lost a word, which happens less in shorter pieces
      if (written.length < 4) return heard;
      const middle = Math.ceil(written.length / 2);
      return [
        ...(await this.readPersian(written.slice(0, middle).join(' '))),
        ...(await this.readPersian(written.slice(middle).join(' '))),
      ];
    }
    return heard.map((sounds, i) => correctPersianSounds(written[i], sounds, written[i - 1]));
  }

  private async runReader(piece: string): Promise<string> {
    const { encoder, decoder } = await this.load();
    const bytes = new TextEncoder().encode(piece);
    const input = BigInt64Array.from([...bytes].map((byte) => BigInt(byte + BYTE_OFFSET)));
    const ids = new BigInt64Array(input.length + 1);
    ids.set(input);
    ids[input.length] = BigInt(TEXT_END);
    const shape = [1, ids.length];
    const mask = new ort.Tensor('int64', new BigInt64Array(ids.length).fill(1n), shape);
    const { encoder_hidden_states } = await encoder.run({
      input_ids: new ort.Tensor('int64', ids, shape),
      attention_mask: mask,
    });

    // The model gives one group of sounds for each word. With more it repeats itself.
    const wordCount = piece.split(' ').length;
    let blanks = 0;
    const answer = [0];
    while (answer.length < MAX_READER_STEPS && (blanks < wordCount || answer.at(-1) === BLANK)) {
      const { logits } = await decoder.run({
        decoder_input_ids: new ort.Tensor('int64', BigInt64Array.from(answer.map(BigInt)), [
          1,
          answer.length,
        ]),
        encoder_hidden_states,
        encoder_attention_mask: mask,
      });
      const choices = (logits.data as Float32Array).subarray(-logits.dims[2]);
      let best = 0;
      for (let i = 1; i < choices.length; i++) if (choices[i] > choices[best]) best = i;
      if (best === TEXT_END) break;
      answer.push(best);
      if (best === BLANK) blanks++;
    }
    const letters = answer.filter((id) => id >= BYTE_OFFSET && id < BYTE_OFFSET + 256);
    return new TextDecoder().decode(Uint8Array.from(letters, (id) => id - BYTE_OFFSET)).trim();
  }

  async speak(sounds: number[], voiceId: string, rate: number): Promise<ArrayBuffer> {
    const { voice } = await this.load();
    const clips: Float32Array[] = [];
    for (let start = 0; start < sounds.length; ) {
      const next = sounds.indexOf(START, start + 1);
      const sentence = sounds.slice(start, next < 0 ? undefined : next);
      const shape = [1, sentence.length];
      const number = (value: number) => new ort.Tensor('float32', [value], [1]);
      const { audio } = await voice.run({
        tokens: new ort.Tensor('int64', BigInt64Array.from(sentence, (id) => BigInt(id % STRESS)), shape),
        stress: new ort.Tensor(
          'int64',
          BigInt64Array.from(sentence, (id) => BigInt(Math.floor(id / STRESS))),
          shape
        ),
        voice: new ort.Tensor('int64', [VOICE_NUMBERS[voiceId] ?? 0n], [1]),
        speed: number(rate),
        pitch_shift: number(0),
        pitch_range: number(PITCH_RANGE),
      });
      if (clips.length > 0) clips.push(new Float32Array(SAMPLE_RATE * PAUSE_SECONDS));
      clips.push(limitPeak(audio.data as Float32Array));
      start += sentence.length;
    }

    const samples = new Float32Array(clips.reduce((sum, { length }) => sum + length, 0));
    let position = 0;
    for (const clip of clips) {
      samples.set(clip, position);
      position += clip.length;
    }
    return pcmToWavBuffer(samples, SAMPLE_RATE);
  }

  async dispose(): Promise<void> {
    const loaded = this.loaded;
    this.loaded = null;
    if (!loaded) return;
    for (const session of [loaded.encoder, loaded.decoder, loaded.voice]) await session.release();
  }
}
