import { checkModelLink } from '../engines/files/model-link';
import { makePatient } from '../engines/files/patient-fetch';
import {
  LocalWhisperASR,
  setTransformersWasmBaseUrl,
} from '../engines/local/local-asr';
import { LocalPersianEzafe } from '../engines/local/local-ezafe';
import { LocalTranslator } from '../engines/local/local-translator';
import { LocalTTS, resolveVoiceId, setOrtWasmBaseUrl } from '../engines/local/local-tts';
import { isPersianLanguage, type LanguageCode, type TargetLanguageCode } from '../shared/languages';
import { isAvaVoice, setCustomModels } from '../shared/models/find-model';
import type { CustomModel } from '../shared/models/model-option';
import type { ModelProgress } from '../shared/types';

export type WorkerRequest =
  | { id: number; type: 'INIT_ENV'; wasmBaseUrl: string }
  | { id: number; type: 'SET_CUSTOM_MODELS'; models: CustomModel[] }
  | { id: number; type: 'CHECK_MODEL_LINK'; link: string }
  | {
      id: number;
      type: 'PRELOAD_ASR';
      hasWebGPU: boolean;
      asrModelId: string;
    }
  | {
      id: number;
      type: 'PRELOAD_MT_TTS';
      hasWebGPU: boolean;
      mtModelId: string;
      ttsModelId: string;
      sourceLang: LanguageCode;
      targetLang: TargetLanguageCode;
      needMt?: boolean;
      needTts: boolean;
    }
  | { id: number; type: 'ADD_NEURAL_EZAFE'; text: string }
  | {
      id: number;
      type: 'TRANSCRIBE';
      pcm16k: Float32Array;
      sourceLang: LanguageCode;
    }
  | {
      id: number;
      type: 'TRANSLATE';
      text: string;
      sourceLang: Exclude<LanguageCode, 'auto'>;
      targetLang: TargetLanguageCode;
      videoContext?: { title?: string; glossary?: string[] };
    }
  | {
      id: number;
      type: 'INIT_TTS_ONLY';
      ttsModelId: string;
      targetLang: TargetLanguageCode;
      /** Loads in the background, without showing a download. */
      quiet?: boolean;
    }
  /** Persian text to sounds, for the voices that read by themselves. */
  | { id: number; type: 'READ_TEXT'; text: string }
  | {
      id: number;
      type: 'SYNTHESIZE_PHONEMES';
      ttsModelId: string;
      targetLang: TargetLanguageCode;
      phonemeIds: number[];
      rate: number;
    }
  | { id: number; type: 'DISPOSE_STAGE'; stage: 'asr' | 'mt' | 'tts' | 'all' };

export type WorkerResponse =
  | { type: 'PROGRESS'; progress: ModelProgress }
  | { id: number; type: 'RESULT'; ok: true; data: unknown }
  | { id: number; type: 'RESULT'; ok: false; error: string };

self.fetch = makePatient(self.fetch.bind(self));

const asr = new LocalWhisperASR();
const translator = new LocalTranslator(new URL('./', self.location.href).href);
const tts = new LocalTTS();
const ezafe = new LocalPersianEzafe();
let workerWasmBaseUrl = '';

const emitProgress = (progress: ModelProgress) => {
  self.postMessage({ type: 'PROGRESS', progress } satisfies WorkerResponse);
};

/** Parisa and Mana find the linking sounds between words by themselves. */
const needsEzafe = ({
  ttsModelId,
  targetLang,
}: {
  ttsModelId: string;
  targetLang: TargetLanguageCode;
}) =>
  isPersianLanguage(targetLang) &&
  !tts.isUsingWebSpeech() &&
  !isAvaVoice(resolveVoiceId(ttsModelId, targetLang));

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case 'INIT_ENV': {
        workerWasmBaseUrl = req.wasmBaseUrl;
        setTransformersWasmBaseUrl(req.wasmBaseUrl);
        setOrtWasmBaseUrl(req.wasmBaseUrl);
        self.postMessage({ id: req.id, type: 'RESULT', ok: true, data: true } satisfies WorkerResponse);
        break;
      }
      case 'SET_CUSTOM_MODELS': {
        setCustomModels(req.models);
        self.postMessage({ id: req.id, type: 'RESULT', ok: true, data: true } satisfies WorkerResponse);
        break;
      }
      case 'CHECK_MODEL_LINK': {
        const data = await checkModelLink(req.link);
        self.postMessage({ id: req.id, type: 'RESULT', ok: true, data } satisfies WorkerResponse);
        break;
      }
      case 'PRELOAD_ASR': {
        await asr.init(req.asrModelId, req.hasWebGPU, emitProgress);
        self.postMessage({ id: req.id, type: 'RESULT', ok: true, data: true } satisfies WorkerResponse);
        break;
      }
      case 'PRELOAD_MT_TTS': {
        if (req.needMt !== false) {
          await translator.init(
            req.mtModelId,
            req.hasWebGPU,
            {
              source: req.sourceLang === 'auto' ? 'en' : req.sourceLang,
              target: req.targetLang,
            },
            emitProgress
          );
        }
        let espeakVoice = 'fa';
        let useWebSpeech = true;
        let neuralEzafeReady = false;
        if (req.needTts) {
          await tts.init(req.ttsModelId, req.targetLang, emitProgress);
          espeakVoice = tts.getEspeakVoice(req.ttsModelId, req.targetLang);
          useWebSpeech = tts.isUsingWebSpeech();
          if (needsEzafe(req)) {
            neuralEzafeReady = await ezafe.init(workerWasmBaseUrl);
          }
        }
        self.postMessage({
          id: req.id,
          type: 'RESULT',
          ok: true,
          data: { espeakVoice, useWebSpeech, neuralEzafeReady },
        } satisfies WorkerResponse);
        break;
      }
      case 'ADD_NEURAL_EZAFE': {
        if (!ezafe.isReady) {
          await ezafe.init(workerWasmBaseUrl);
        }
        const out = ezafe.isReady ? await ezafe.addNeuralEzafe(req.text) : req.text;
        self.postMessage({ id: req.id, type: 'RESULT', ok: true, data: out } satisfies WorkerResponse);
        break;
      }
      case 'TRANSCRIBE': {
        const res = await asr.transcribe(req.pcm16k, req.sourceLang);
        self.postMessage({ id: req.id, type: 'RESULT', ok: true, data: res } satisfies WorkerResponse);
        break;
      }
      case 'TRANSLATE': {
        const translated = await translator.translate(
          req.text,
          req.sourceLang,
          req.targetLang,
          req.videoContext
        );
        self.postMessage({
          id: req.id,
          type: 'RESULT',
          ok: true,
          data: translated,
        } satisfies WorkerResponse);
        break;
      }
      case 'INIT_TTS_ONLY': {
        await tts.init(req.ttsModelId, req.targetLang, req.quiet ? undefined : emitProgress);
        if (needsEzafe(req)) {
          await ezafe.init(workerWasmBaseUrl);
        }
        self.postMessage({
          id: req.id,
          type: 'RESULT',
          ok: true,
          data: {
            espeakVoice: tts.getEspeakVoice(req.ttsModelId, req.targetLang),
            useWebSpeech: tts.isUsingWebSpeech(),
            neuralEzafeReady: ezafe.isReady,
          },
        } satisfies WorkerResponse);
        break;
      }
      case 'READ_TEXT': {
        const data = await tts.readText(req.text);
        self.postMessage({ id: req.id, type: 'RESULT', ok: true, data } satisfies WorkerResponse);
        break;
      }
      case 'SYNTHESIZE_PHONEMES': {
        const wavBuffer = await tts.synthesizeFromPhonemes(
          req.ttsModelId,
          req.targetLang,
          req.phonemeIds,
          req.rate
        );
        self.postMessage(
          { id: req.id, type: 'RESULT', ok: true, data: wavBuffer } satisfies WorkerResponse,
          [wavBuffer]
        );
        break;
      }
      case 'DISPOSE_STAGE': {
        if (req.stage === 'asr' || req.stage === 'all') await asr.dispose();
        if (req.stage === 'mt' || req.stage === 'all') await translator.dispose();
        if (req.stage === 'tts' || req.stage === 'all') {
          await tts.dispose();
          await ezafe.dispose();
        }
        self.postMessage({ id: req.id, type: 'RESULT', ok: true, data: true } satisfies WorkerResponse);
        break;
      }
    }
  } catch (err) {
    const error =
      err instanceof Error
        ? err.message
        : typeof err === 'number' // All that the model runtime says when it breaks off
          ? 'The model stopped, most likely for lack of memory. Choose a smaller one.'
          : String(err);
    self.postMessage({ id: req.id, type: 'RESULT', ok: false, error } satisfies WorkerResponse);
  }
};
