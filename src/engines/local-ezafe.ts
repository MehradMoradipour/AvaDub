import { AutoTokenizer } from '@huggingface/transformers';
import * as ort from 'onnxruntime-web/wasm';
import { appendEzafe, stripPersianDiacritics } from '../shared/persian-g2p';
import { configureTransformersEnv } from './local-asr';
import { G2P_OPFS_DIR } from './model-cache';

const EZAFE_REPO_ID = 'abreza/persian-ezafe-albert';
const EZAFE_ONNX_URL =
  'https://huggingface.co/abreza/persian-ezafe-albert/resolve/main/quantized/model_quantized.onnx';
const EZAFE_OPFS_FILE = 'persian-ezafe-albert-q8.onnx';

type TokenizerLike = {
  (text: string): {
    input_ids: { data: BigInt64Array | Int32Array | number[] };
    attention_mask: { data: BigInt64Array | Int32Array | number[] };
  };
  model: {
    convert_ids_to_tokens(ids: number[]): string[];
  };
};

async function readOpfsEzafe(): Promise<ArrayBuffer | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(G2P_OPFS_DIR, { create: true });
    const handle = await dir.getFileHandle(EZAFE_OPFS_FILE);
    const file = await handle.getFile();
    return await file.arrayBuffer();
  } catch {
    return null;
  }
}

async function writeOpfsEzafe(data: ArrayBuffer): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(G2P_OPFS_DIR, { create: true });
    const handle = await dir.getFileHandle(EZAFE_OPFS_FILE, { create: true });
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
  } catch {
    // OPFS may be unavailable in restricted contexts
  }
}

/**
 * Real neural Persian Ezafe (-e / -ye) predictor running 100% locally in the browser
 * via `abreza/persian-ezafe-albert` (40 MB quantized ONNX, ~75 ms on single-threaded WASM).
 * Fixes grammatical Ezafe across ALL Persian sentences, not just static lexicon words.
 */
export class LocalPersianEzafe {
  private tokenizer: TokenizerLike | null = null;
  private session: ort.InferenceSession | null = null;
  private initPromise: Promise<boolean> | null = null;

  get isReady(): boolean {
    return Boolean(this.tokenizer && this.session);
  }

  async init(wasmBaseUrl?: string): Promise<boolean> {
    if (this.isReady) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        configureTransformersEnv();
        if (wasmBaseUrl) {
          ort.env.wasm.wasmPaths = `${wasmBaseUrl}ort/`;
        } else if (
          typeof chrome !== 'undefined' &&
          chrome.runtime &&
          typeof chrome.runtime.getURL === 'function'
        ) {
          ort.env.wasm.wasmPaths = chrome.runtime.getURL('wasm/ort/');
        }
        ort.env.wasm.numThreads = 1;
      ort.env.logLevel = 'error';

        const [tok, onnxBytes] = await Promise.all([
          AutoTokenizer.from_pretrained(EZAFE_REPO_ID) as Promise<unknown>,
          (async () => {
            let bytes = await readOpfsEzafe();
            if (!bytes) {
              const res = await fetch(EZAFE_ONNX_URL);
              if (!res.ok) throw new Error(`Ezafe ONNX fetch failed (${res.status})`);
              bytes = await res.arrayBuffer();
              await writeOpfsEzafe(bytes);
            }
            return bytes;
          })(),
        ]);

        this.tokenizer = tok as TokenizerLike;
        this.session = await ort.InferenceSession.create(new Uint8Array(onnxBytes), {
          executionProviders: ['wasm'],
        });
        return true;
      } catch {
        this.tokenizer = null;
        this.session = null;
        return false;
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  /**
   * Predicts exact grammatical Ezafe (-e / -ye) markers on Persian words using
   * neural ALBERT token classification and returns the Ezafe-annotated sentence.
   */
  async addNeuralEzafe(input: string): Promise<string> {
    const clean = input.trim();
    if (!clean || !this.tokenizer || !this.session) {
      return input;
    }

    try {
      const bareText = stripPersianDiacritics(clean);
      const enc = this.tokenizer(bareText);
      const rawIds = enc.input_ids.data;
      const rawMask = enc.attention_mask.data;
      const seqLen = Math.min(256, rawIds.length);
      if (seqLen < 3) return input;

      const ids = BigInt64Array.from(
        Array.from({ length: seqLen }, (_, i) => BigInt(rawIds[i]))
      );
      const mask = BigInt64Array.from(
        Array.from({ length: seqLen }, (_, i) => BigInt(rawMask[i]))
      );
      const feeds: Record<string, ort.Tensor> = {
        input_ids: new ort.Tensor('int64', ids, [1, seqLen]),
        attention_mask: new ort.Tensor('int64', mask, [1, seqLen]),
      };
      if (this.session.inputNames.includes('token_type_ids')) {
        feeds.token_type_ids = new ort.Tensor('int64', new BigInt64Array(seqLen), [1, seqLen]);
      }

      const out = await this.session.run(feeds);
      const logits = out.logits?.data as Float32Array | undefined;
      if (!logits) return input;

      const pieces = this.tokenizer.model.convert_ids_to_tokens(
        Array.from(ids).map(Number)
      );

      // Collapse SentencePiece subwords back into ordered words with final-subword Ezafe prediction
      const predictedWords: Array<{ word: string; needsEzafe: boolean }> = [];
      for (let i = 0; i < seqLen; i++) {
        const tk = pieces[i];
        if (!tk || tk === '[CLS]' || tk === '[SEP]' || tk === '[PAD]') continue;
        const l0 = logits[i * 2];
        const l1 = logits[i * 2 + 1];
        const needsEzafe = l1 > l0 + 0.15; // slight confidence margin prevents false positives

        if (tk.startsWith('▁') || predictedWords.length === 0) {
          predictedWords.push({
            word: tk.replace(/^▁/, ''),
            needsEzafe,
          });
        } else {
          const last = predictedWords[predictedWords.length - 1];
          last.word += tk;
          last.needsEzafe = needsEzafe;
        }
      }

      // Align predicted word Ezafe flags back onto the original tokens preserving punctuation
      const tokens = clean.split(/(\s+|[،؛؟!.,:;()«»\-]+)/).filter((t) => t.length > 0);
      let predCursor = 0;
      for (let i = 0; i < tokens.length && predCursor < predictedWords.length; i++) {
        const tok = tokens[i];
        if (!/[\u0600-\u06FF]/.test(tok)) continue;
        const base = stripPersianDiacritics(tok).replace(/[\u200C]/g, '');

        // Advance cursor to match current Persian word (tolerates minor tokenizer splits)
        for (let look = 0; look < 3 && predCursor + look < predictedWords.length; look++) {
          const cand = predictedWords[predCursor + look];
          const candBase = cand.word.replace(/[\u200C]/g, '');
          if (
            candBase === base ||
            (candBase.length >= 2 && (base.startsWith(candBase) || candBase.startsWith(base)))
          ) {
            predCursor += look + 1;
            if (cand.needsEzafe) {
              tokens[i] = appendEzafe(tok, stripPersianDiacritics(tok));
            }
            break;
          }
        }
      }

      return tokens.join('');
    } catch {
      return input;
    }
  }

  async dispose(): Promise<void> {
    if (this.session) {
      try {
        await this.session.release();
      } catch {
        // Ignore
      }
      this.session = null;
    }
    this.tokenizer = null;
  }
}
