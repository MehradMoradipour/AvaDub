import type { LanguageCode } from '../../shared/languages';
import {
  FIREFOX_MODEL_CACHE,
  getModelFiles,
  getTranslationRoute,
  type ModelPair,
} from '../../shared/models/firefox-models';

/** Interface of public/wasm/translator.wasm, see native/translator/src/lib.rs. */
interface TranslatorExports {
  memory: WebAssembly.Memory;
  alloc(length: number): number;
  dealloc(pointer: number, length: number): void;
  load(
    model: number,
    modelLength: number,
    sourceVocab: number,
    sourceVocabLength: number,
    targetVocab: number,
    targetVocabLength: number,
    shortlist: number,
    shortlistLength: number
  ): number;
  unload(engine: number): void;
  translate(engine: number, text: number, textLength: number): bigint;
}

type WasmBuffer = [pointer: number, length: number];
export type DownloadProgress = (loadedBytes: number, totalBytes: number) => void;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Characters outside the vocabulary, such as Persian digits, arrive as their UTF-8 bytes,
 * for example "<0xDB><0xB1>" for "۱".
 */
export function decodeByteTokens(text: string): string {
  return text.replace(/(?:<0x[0-9A-F]{2}>)+/g, (run) => {
    const bytes = run.match(/[0-9A-F]{2}(?=>)/g) ?? [];
    return decoder.decode(Uint8Array.from(bytes, (byte) => Number.parseInt(byte, 16)));
  });
}

/** The models translate one sentence at a time. */
export function splitSentences(text: string, language: string): string[] {
  const segmenter = new Intl.Segmenter(language, { granularity: 'sentence' });
  return Array.from(segmenter.segment(text), (part) => part.segment.trim()).filter(Boolean);
}

// The bundled model sometimes reads an academic major as a military rank and a
// course paper as a newspaper. Only rephrase complete, unambiguous noun phrases.
const SUBJECT = 'history|economics|physics|biology|chemistry|math|mathematics|computer science|political science';
const STUDENT = new RegExp(
  "(\\b(?:am|is|was)|['’][ms])\\s+an?\\s+(" + SUBJECT + '|government)\\s+major' +
    '(?=$|[.,?!;:…]|\\s+(?:at\\b|in (?:college|university)\\b))',
  'gi'
);
// "Due to" can give a reason. Only move a deadline when the entire sentence fits.
const DEADLINE = new RegExp(
  '^(my|our|your|his|her|their)\\s+(' + SUBJECT + ')\\s+paper\\s+(is|was)\\s+due\\s+' +
    '(?:on\\s+)?(today|tomorrow|yesterday|(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?=[.!…]?$)',
  'i'
);
// Capitalization cues the rank in the bundled model. Leave "major general issue" alone.
const RANK = /(\b(?:(?:am|is|was|became) a|promoted to) )major general(?=[.!?…]?$)/i;

export function prepareEnglishForPersian(sentence: string): string {
  return sentence
    .replace(STUDENT, (_, verb: string, subject: string) => {
      const field = subject.toLowerCase() === 'government' ? 'political science' : subject;
      return verb + ' a student of ' + field;
    })
    .replace(RANK, '$1Major General')
    .replace(DEADLINE, (_, owner: string, subject: string, tense: string, date: string) =>
      'The deadline for ' + owner.toLowerCase() + ' paper on ' + subject + ' ' + tense + ' ' + date
    );
}

async function gunzip(data: ArrayBuffer): Promise<Uint8Array> {
  const stream = (new Response(data).body as ReadableStream).pipeThrough(
    new DecompressionStream('gzip')
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Runs the translation models of Firefox. They are small (about 15 MB), need only the
 * processor, and translate a sentence in a fraction of a second.
 */
export class FirefoxTranslator {
  private runtime: Promise<TranslatorExports> | null = null;
  private engines = new Map<ModelPair, Promise<number>>();

  constructor(private readonly extensionBaseUrl: string) {}

  /** Loads what the language pair needs. Other source languages download one more model. */
  async load(
    source: Exclude<LanguageCode, 'auto'>,
    target: Exclude<LanguageCode, 'auto'>,
    onDownload?: DownloadProgress
  ): Promise<void> {
    for (const pair of getTranslationRoute(source, target)) {
      await this.getEngine(pair, onDownload);
    }
  }

  async translate(
    text: string,
    source: Exclude<LanguageCode, 'auto'>,
    target: Exclude<LanguageCode, 'auto'>
  ): Promise<string> {
    const directEnFa = source === 'en' && target === 'fa';
    let result = text;
    for (const pair of getTranslationRoute(source, target)) {
      const engine = await this.getEngine(pair);
      const runtime = await this.getRuntime();
      const [from] = pair.split('-');
      try {
        result = splitSentences(result, from)
          .map((sentence) => this.translateSentence(
            runtime, engine, directEnFa ? prepareEnglishForPersian(sentence) : sentence
          ))
          .join(' ');
      } catch (err) {
        // A crash leaves the memory of the runtime in an unknown state, so start a new one
        this.dispose();
        throw err;
      }
    }
    return result;
  }

  /** Drops the runtime with its whole memory. The next call starts a new one. */
  dispose(): void {
    this.runtime = null;
    this.engines.clear();
  }

  private getRuntime(): Promise<TranslatorExports> {
    this.runtime ??= (async () => {
      const response = await fetch(`${this.extensionBaseUrl}wasm/translator.wasm`);
      const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
      return instance.exports as unknown as TranslatorExports;
    })().catch((err) => {
      this.runtime = null;
      throw err;
    });
    return this.runtime;
  }

  private getEngine(pair: ModelPair, onDownload?: DownloadProgress): Promise<number> {
    let engine = this.engines.get(pair);
    if (!engine) {
      engine = this.createEngine(pair, onDownload).catch((err) => {
        this.engines.delete(pair);
        throw err;
      });
      this.engines.set(pair, engine);
    }
    return engine;
  }

  private async createEngine(pair: ModelPair, onDownload?: DownloadProgress): Promise<number> {
    const urls = getModelFiles(pair, this.extensionBaseUrl);
    const progress = new Map<string, [loaded: number, total: number]>();
    const read = async (url: string) =>
      gunzip(
        await this.readFile(url, (loaded, total) => {
          progress.set(url, [loaded, total]);
          const files = [...progress.values()];
          onDownload?.(
            files.reduce((sum, file) => sum + file[0], 0),
            files.reduce((sum, file) => sum + file[1], 0)
          );
        })
      );
    const [runtime, model, vocab, shortlist] = await Promise.all([
      this.getRuntime(),
      read(urls.model),
      read(urls.vocab),
      read(urls.shortlist),
    ]);

    const modelBuffer = this.copyIn(runtime, model);
    const vocabBuffer = this.copyIn(runtime, vocab);
    const shortlistBuffer = this.copyIn(runtime, shortlist);
    const engine = runtime.load(
      ...modelBuffer,
      ...vocabBuffer,
      ...vocabBuffer,
      ...shortlistBuffer
    );
    for (const buffer of [modelBuffer, vocabBuffer, shortlistBuffer]) runtime.dealloc(...buffer);
    if (!engine) throw new Error(`The translation model ${pair} could not be read`);
    return engine;
  }

  /** The extension's own files are read directly, downloaded ones are kept in the browser cache. */
  private async readFile(url: string, onProgress: DownloadProgress): Promise<ArrayBuffer> {
    if (url.startsWith(this.extensionBaseUrl)) return (await fetch(url)).arrayBuffer();

    const cache = await caches.open(FIREFOX_MODEL_CACHE);
    const cached = await cache.match(url);
    if (cached) return cached.arrayBuffer();

    const response = await fetch(url);
    if (!response.ok || !response.body) {
      throw new Error(`Failed to download ${url} (${response.status})`);
    }
    const total = Number(response.headers.get('content-length') ?? 0);
    let loaded = 0;
    const counted = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          loaded += chunk.byteLength;
          onProgress(loaded, total);
          controller.enqueue(chunk);
        },
      })
    );
    const data = await new Response(counted).arrayBuffer();
    await cache.put(
      url,
      new Response(data, { headers: { 'content-length': String(data.byteLength) } })
    );
    return data;
  }

  private copyIn(runtime: TranslatorExports, data: Uint8Array): WasmBuffer {
    const pointer = runtime.alloc(data.length);
    new Uint8Array(runtime.memory.buffer).set(data, pointer);
    return [pointer, data.length];
  }

  private translateSentence(
    runtime: TranslatorExports,
    engine: number,
    sentence: string
  ): string {
    const input = this.copyIn(runtime, encoder.encode(sentence));
    const packed = BigInt.asUintN(64, runtime.translate(engine, ...input));
    runtime.dealloc(...input);
    const pointer = Number(packed >> 32n);
    const length = Number(packed & 0xffffffffn);
    const output = decoder.decode(new Uint8Array(runtime.memory.buffer, pointer, length));
    runtime.dealloc(pointer, length);
    return decodeByteTokens(output);
  }
}
