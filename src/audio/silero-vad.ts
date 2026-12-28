import * as ort from 'onnxruntime-web/wasm';
import { VAD_OPFS_DIR } from '../engines/model-cache';

export const SILERO_VAD_MODEL_URL =
  'https://huggingface.co/onnx-community/silero-vad/resolve/main/onnx/model_quantized.onnx';
export const SILERO_VAD_FILENAME = 'silero_vad_v5_q8.onnx';
export const SILERO_FRAME_SAMPLES = 512; // 32 ms at 16 kHz
export const SILERO_CONTEXT_SAMPLES = 64;

async function readVadOpfs(): Promise<ArrayBuffer | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(VAD_OPFS_DIR, { create: true });
    const handle = await dir.getFileHandle(SILERO_VAD_FILENAME);
    const file = await handle.getFile();
    return await file.arrayBuffer();
  } catch {
    return null;
  }
}

async function writeVadOpfs(data: ArrayBuffer): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(VAD_OPFS_DIR, { create: true });
    const handle = await dir.getFileHandle(SILERO_VAD_FILENAME, { create: true });
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
  } catch {
    // OPFS may be unavailable in restricted contexts
  }
}

/**
 * Lightweight neural Voice Activity Detector (Silero VAD v5 quantized, ~639 KB)
 * running locally on onnxruntime-web/wasm (<1 ms per 32 ms frame).
 * Distinguishes human speech from music, intros, and background sound effects.
 */
export class SileroVadEngine {
  private session: ort.InferenceSession | null = null;
  private initPromise: Promise<boolean> | null = null;
  private state = new Float32Array(2 * 1 * 128);
  private context = new Float32Array(SILERO_CONTEXT_SAMPLES);
  private inputBuf = new Float32Array(SILERO_CONTEXT_SAMPLES + SILERO_FRAME_SAMPLES);
  private readonly srTensor = new ort.Tensor('int64', BigInt64Array.from([16000n]), []);

  get isReady(): boolean {
    return this.session !== null;
  }

  async init(wasmBaseUrl?: string): Promise<boolean> {
    if (this.session) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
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

        let modelBytes = await readVadOpfs();
        if (!modelBytes) {
          const res = await fetch(SILERO_VAD_MODEL_URL);
          if (!res.ok) {
            throw new Error(`Silero VAD fetch failed (${res.status})`);
          }
          modelBytes = await res.arrayBuffer();
          await writeVadOpfs(modelBytes);
        }

        this.session = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
          executionProviders: ['wasm'],
        });
        this.resetState();
        return true;
      } catch {
        this.session = null;
        return false;
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  resetState(): void {
    this.state.fill(0);
    this.context.fill(0);
  }

  /**
   * Computes neural speech probability [0..1] for one 512-sample (32 ms) 16 kHz frame.
   * Must be called sequentially (not concurrently) on the same session.
   */
  async detectFrame(frame512: Float32Array): Promise<number> {
    if (!this.session || frame512.length !== SILERO_FRAME_SAMPLES) {
      return 0;
    }

    this.inputBuf.set(this.context, 0);
    this.inputBuf.set(frame512, SILERO_CONTEXT_SAMPLES);

    // Save tail for next frame's 64-sample context
    this.context.set(
      frame512.subarray(SILERO_FRAME_SAMPLES - SILERO_CONTEXT_SAMPLES)
    );

    const out = await this.session.run({
      input: new ort.Tensor('float32', this.inputBuf, [1, this.inputBuf.length]),
      state: new ort.Tensor('float32', this.state, [2, 1, 128]),
      sr: this.srTensor,
    });

    if (out.stateN?.data instanceof Float32Array) {
      this.state.set(out.stateN.data);
    }

    const prob = Number(out.output?.data?.[0] ?? 0);
    return Number.isFinite(prob) ? Math.max(0, Math.min(1, prob)) : 0;
  }

  async dispose(): Promise<void> {
    if (this.session) {
      try {
        await this.session.release();
      } catch {
        // Ignore release errors
      }
      this.session = null;
    }
    this.resetState();
  }
}
