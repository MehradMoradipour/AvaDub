import * as ort from 'onnxruntime-web/wasm';
import { computeSpeakerFeatures, MEL_BINS } from '../../audio/speaker-features';
import { SPEAKER_MODEL_OPTION } from '../../shared/models/voice-models';
import { SPEAKER_OPFS_DIR } from '../files/model-cache';
import { loadModelFile } from '../files/opfs';

/** CAM++ of the 3D-Speaker project, 30 MB, trained to tell voices apart in any language. */
const MODEL_URL =
  'https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx';
const MODEL_FILE = `${SPEAKER_MODEL_OPTION.id}.onnx`;

/** Turns a second or two of speech into a voice print that is similar for the same person. */
export class LocalSpeakerModel {
  private session: ort.InferenceSession | null = null;

  async init(wasmBaseUrl: string): Promise<void> {
    if (this.session) return;
    ort.env.wasm.wasmPaths = `${wasmBaseUrl}ort/`;
    // Single-threaded WASM avoids pthread stalls in extensions without COOP/COEP
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = 'error';
    const bytes = await loadModelFile(SPEAKER_OPFS_DIR, MODEL_FILE, MODEL_URL);
    this.session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  }

  async makeVoicePrint(pcm16k: Float32Array): Promise<Float32Array> {
    if (!this.session) throw new Error('The speaker model is not loaded');
    const { data, frames } = computeSpeakerFeatures(pcm16k);
    const output = await this.session.run({
      [this.session.inputNames[0]]: new ort.Tensor('float32', data, [1, frames, MEL_BINS]),
    });
    return new Float32Array(output[this.session.outputNames[0]].data as Float32Array);
  }
}
