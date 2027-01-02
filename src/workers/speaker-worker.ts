import { makePatient } from '../engines/files/patient-fetch';
import { LocalSpeakerModel } from '../engines/local/local-speaker';
import type { WorkerResponse } from './ai-worker';

export type SpeakerWorkerRequest =
  | { id: number; type: 'INIT_ENV'; wasmBaseUrl: string }
  | { id: number; type: 'MAKE_VOICE_PRINT'; pcm16k: Float32Array };

self.fetch = makePatient(self.fetch.bind(self));

const model = new LocalSpeakerModel();

self.onmessage = async (event: MessageEvent<SpeakerWorkerRequest>) => {
  const req = event.data;
  const reply = (response: WorkerResponse) => self.postMessage(response);
  try {
    let data: unknown = true;
    if (req.type === 'INIT_ENV') await model.init(req.wasmBaseUrl);
    else if (req.type === 'MAKE_VOICE_PRINT') data = await model.makeVoicePrint(req.pcm16k);
    reply({ id: req.id, type: 'RESULT', ok: true, data });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    reply({ id: req.id, type: 'RESULT', ok: false, error });
  }
};
