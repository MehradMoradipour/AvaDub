import * as ort from 'onnxruntime-web/wasm';
import { pcmToWavBuffer } from '../../audio/wav';
import { preparePersianForTts } from '../../shared/persian/persian';
import { toMimicSounds } from './mimic-voice';
import type {
  ProgressCallback,
  TTSAudioOutput,
  TTSEngine,
} from '../../shared/providers';
import { isPersianLanguage, type TargetLanguageCode } from '../../shared/languages';
import { findCustomModel, isAvaVoice } from '../../shared/models/find-model';
import {
  DEFAULT_ENGLISH_VOICE,
  DEFAULT_PERSIAN_VOICE,
  OLD_MANA_VOICE,
} from '../../shared/models/model-ids';
import { AvaVoice } from './ava-voice';
import { PIPER_OPFS_DIR } from '../files/model-cache';
import { loadModelFile } from '../files/opfs';

const HF_RHASSPY_PIPER_BASE =
  'https://huggingface.co/rhasspy/piper-voices/resolve/main';

export const PIPER_VOICE_URLS: Record<string, string> = {
  [OLD_MANA_VOICE]:
    'https://huggingface.co/MahtaFetrat/Mana-Persian-Piper/resolve/main/fa_IR-mana-medium.onnx',
  'fa_IR-magnoliasis-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/magnoliasis/medium/fa_IR-magnoliasis-medium.onnx`,
  'fa_IR-mantatts-par': 'https://huggingface.co/kiarashQ/fa-ir-tts-piper-ar-mantatts-v1/resolve/main/fa_IR-mantatts-par.onnx',
  'fa-haaniye_low': 'https://huggingface.co/csukuangfj/vits-piper-fa-haaniye_low/resolve/main/fa-haaniye_low.onnx',
  'fa_en-rezahedayatfar-ibrahimwalk-medium':
    'https://huggingface.co/mah92/Reza-And-Ibrahim-FA_EN-Piper-TTS-Model/resolve/main/fa_en-rezahedayatfar-ibrahimwalk-medium.onnx',
  'fa_IR-ganji-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/ganji/medium/fa_IR-ganji-medium.onnx`,
  'fa_IR-ganji_adabi-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/ganji_adabi/medium/fa_IR-ganji_adabi-medium.onnx`,
  'fa_IR-reza_ibrahim-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/reza_ibrahim/medium/fa_IR-reza_ibrahim-medium.onnx`,
  'fa_IR-amir-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/amir/medium/fa_IR-amir-medium.onnx`,
  'fa_IR-gyro-medium': `${HF_RHASSPY_PIPER_BASE}/fa/fa_IR/gyro/medium/fa_IR-gyro-medium.onnx`,
  'en_US-hfc_female-medium': `${HF_RHASSPY_PIPER_BASE}/en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx`,
  'en_US-lessac-medium': `${HF_RHASSPY_PIPER_BASE}/en/en_US/lessac/medium/en_US-lessac-medium.onnx`,
  'en_US-kristin-medium': `${HF_RHASSPY_PIPER_BASE}/en/en_US/kristin/medium/en_US-kristin-medium.onnx`,
  'en_US-joe-medium': `${HF_RHASSPY_PIPER_BASE}/en/en_US/joe/medium/en_US-joe-medium.onnx`,
  'en_US-norman-medium': `${HF_RHASSPY_PIPER_BASE}/en/en_US/norman/medium/en_US-norman-medium.onnx`,
  'en_US-john-medium': `${HF_RHASSPY_PIPER_BASE}/en/en_US/john/medium/en_US-john-medium.onnx`,
};

function getVoiceUrl(voiceId: string): string | undefined {
  return PIPER_VOICE_URLS[voiceId] ?? findCustomModel(voiceId)?.url;
}

/** The voice itself, or the standard one of the language when the app does not know it. */
export function resolveVoiceId(voiceId: string, targetLang: TargetLanguageCode): string {
  if (isAvaVoice(voiceId) || getVoiceUrl(voiceId)) return voiceId;
  return isPersianLanguage(targetLang) ? DEFAULT_PERSIAN_VOICE : DEFAULT_ENGLISH_VOICE;
}

export interface PiperVoiceConfig {
  audio: { sample_rate: number };
  espeak?: { voice: string };
  /** Every Piper voice has this table. A voice from Mimic 3 has none. */
  phoneme_id_map?: Record<string, number[]>;
  inference: {
    noise_scale: number;
    length_scale: number;
    noise_w: number;
  };
  speaker_id_map?: Record<string, number>;
}

let customOrtBaseUrl: string | null = null;

export function setOrtWasmBaseUrl(baseUrl: string): void {
  customOrtBaseUrl = baseUrl;
}

const clampRate = (rate: number) => Math.max(0.75, Math.min(1.5, rate));

/** One voice for each of up to three people in a video. */
const MAX_LOADED_VOICES = 3;

interface LoadedVoice {
  session: ort.InferenceSession;
  config: PiperVoiceConfig;
}

export class LocalTTS implements TTSEngine {
  readonly id = 'local-piper-or-webspeech';
  readonly isLocal = true;

  private activeBackend: 'piper-onnx' | 'web-speech' = 'piper-onnx';
  /** Loaded voices, the one used last at the end. */
  private voices = new Map<string, LoadedVoice>();
  /** Parisa, Mana and the man share one model. */
  private readonly ava = new AvaVoice();
  /** Loading, speaking and unloading take turns, so no voice is unloaded while it speaks. */
  private lastTurn: Promise<unknown> = Promise.resolve();

  private takeTurn<T>(task: () => Promise<T>): Promise<T> {
    const turn = this.lastTurn.then(task);
    this.lastTurn = turn.catch(() => {});
    return turn;
  }

  private useVoice(voiceId: string): LoadedVoice | undefined {
    const voice = this.voices.get(voiceId);
    if (voice) {
      this.voices.delete(voiceId);
      this.voices.set(voiceId, voice);
    }
    return voice;
  }

  getEspeakVoice(modelId: string, targetLang: TargetLanguageCode): string {
    const voice = this.voices.get(resolveVoiceId(modelId, targetLang));
    return voice?.config.espeak?.voice || 'fa';
  }

  isUsingWebSpeech(): boolean {
    return this.activeBackend === 'web-speech';
  }

  async init(
    modelId: string,
    targetLang: TargetLanguageCode,
    onProgress?: ProgressCallback
  ): Promise<void> {
    if (modelId === 'browser-speech-synthesis') {
      this.activeBackend = 'web-speech';
      onProgress?.({
        stage: 'tts',
        modelId: 'browser-speech-synthesis',
        status: 'ready',
        progress: 100,
      });
      return;
    }

    this.activeBackend = 'piper-onnx';
    const resolvedVoice = resolveVoiceId(modelId, targetLang);

    if (isAvaVoice(resolvedVoice) ? this.ava.isLoaded : this.useVoice(resolvedVoice)) {
      onProgress?.({
        stage: 'tts',
        modelId: resolvedVoice,
        status: 'ready',
        progress: 100,
      });
      return;
    }

    onProgress?.({
      stage: 'tts',
      modelId: resolvedVoice,
      status: 'downloading',
      progress: 0,
    });

    try {
      if (customOrtBaseUrl) {
        ort.env.wasm.wasmPaths = `${customOrtBaseUrl}ort/`;
      } else if (
        typeof chrome !== 'undefined' &&
        chrome.runtime &&
        typeof chrome.runtime.getURL === 'function'
      ) {
        ort.env.wasm.wasmPaths = chrome.runtime.getURL('wasm/ort/');
      }
      // Single-threaded WASM avoids pthread stalls in extensions without COOP/COEP
      ort.env.wasm.numThreads = 1;
      ort.env.logLevel = 'error';

      const showDownload = (loaded: number, total: number) => {
        const pct = total > 0 ? Math.round(Math.min(99, (loaded * 100) / total)) : 0;
        onProgress?.({
          stage: 'tts',
          modelId: resolvedVoice,
          status: 'downloading',
          progress: pct,
          loadedBytes: loaded,
          totalBytes: total || undefined,
        });
      };
      if (isAvaVoice(resolvedVoice)) await this.ava.load(showDownload);
      else await this.loadPiperVoice(resolvedVoice, showDownload);

      onProgress?.({
        stage: 'tts',
        modelId: resolvedVoice,
        status: 'ready',
        progress: 100,
      });
    } catch (err) {
      // A second voice that fails must not silence the first one
      if (this.voices.size === 0 && !this.ava.isLoaded) this.activeBackend = 'web-speech';
      const msg = err instanceof Error ? err.message : String(err);
      onProgress?.({
        stage: 'tts',
        modelId: resolvedVoice,
        status: 'error',
        progress: 0,
        error: msg,
      });
      throw new Error(`TTS (${resolvedVoice}): ${msg}`);
    }
  }

  private async loadPiperVoice(
    voiceId: string,
    onProgress: (loaded: number, total: number) => void
  ): Promise<void> {
    const url = getVoiceUrl(voiceId)!;
    const file = `${voiceId}.onnx`;
    const configBytes = await loadModelFile(PIPER_OPFS_DIR, `${file}.json`, `${url}.json`);
    const config = JSON.parse(new TextDecoder().decode(configBytes)) as PiperVoiceConfig;
    const bytes = await loadModelFile(PIPER_OPFS_DIR, file, url, onProgress);

    await this.takeTurn(async () => {
      if (this.voices.has(voiceId)) return;
      for (const [oldest, { session }] of this.voices) {
        if (this.voices.size < MAX_LOADED_VOICES) break;
        this.voices.delete(oldest);
        await session.release();
      }
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ['wasm'],
      });
      this.voices.set(voiceId, { session, config });
    });
  }

  /** The sounds of a Persian text, for a voice that reads by itself. */
  readText(text: string): Promise<number[]> {
    return this.takeTurn(() => this.ava.read(text));
  }

  /**
   * Runs Piper ONNX inference from pre-computed phoneme IDs using native
   * length_scale tempo control (zero pitch shift!). Runs cleanly inside ai-worker.ts.
   */
  async synthesizeFromPhonemes(
    modelId: string,
    targetLang: TargetLanguageCode,
    phonemeIds: number[],
    rate = 1.0
  ): Promise<ArrayBuffer> {
    if (phonemeIds.length === 0) return new ArrayBuffer(0);
    const voiceId = resolveVoiceId(modelId, targetLang);
    if (isAvaVoice(voiceId)) {
      return this.takeTurn(() => this.ava.speak(phonemeIds, voiceId, clampRate(rate)));
    }
    // The voice may have made room for another one
    if (!this.voices.has(voiceId)) await this.init(voiceId, targetLang);
    return this.takeTurn(async () => {
      const voice = this.useVoice(voiceId);
      return voice ? this.speakPhonemes(voice, phonemeIds, rate) : new ArrayBuffer(0);
    });
  }

  private async speakPhonemes(
    { session, config }: LoadedVoice,
    phonemeIds: number[],
    rate: number
  ): Promise<ArrayBuffer> {
    const scaledLength = config.inference.length_scale / clampRate(rate);
    const sounds = config.phoneme_id_map ? phonemeIds : toMimicSounds(phonemeIds);
    const feeds: Record<string, ort.Tensor> = {
      input: new ort.Tensor('int64', BigInt64Array.from(sounds.map(BigInt)), [1, sounds.length]),
      input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(sounds.length)]), [1]),
      scales: new ort.Tensor('float32', [
        config.inference.noise_scale,
        scaledLength,
        config.inference.noise_w,
      ]),
    };

    if (config.speaker_id_map && Object.keys(config.speaker_id_map).length > 0) {
      feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
    }

    const output = await session.run(feeds);
    const audioData = output.output.data as Float32Array;
    return pcmToWavBuffer(audioData, config.audio.sample_rate);
  }

  async synthesize(
    text: string,
    targetLang: TargetLanguageCode,
    options?: { rate?: number; volume?: number }
  ): Promise<TTSAudioOutput> {
    const cleanText = isPersianLanguage(targetLang)
      ? preparePersianForTts(text, targetLang === 'prs' ? 'prs' : 'fa')
      : text.trim();
    if (!cleanText) return {};

    await this.speakWithWebSpeech(cleanText, targetLang, options);
    return { spokenDirectly: true };
  }

  private speakWithWebSpeech(
    text: string,
    targetLang: TargetLanguageCode,
    options?: { rate?: number; volume?: number }
  ): Promise<void> {
    if (typeof speechSynthesis === 'undefined') {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang =
        targetLang === 'fa' ? 'fa-IR' : targetLang === 'prs' ? 'fa-AF' : 'en-US';
      utterance.rate = Math.max(0.75, Math.min(1.5, options?.rate ?? 1.0));
      utterance.volume = Math.max(0, Math.min(1, options?.volume ?? 1.0));

      const voices = speechSynthesis.getVoices();
      const voicePrefix = targetLang === 'prs' ? 'fa' : targetLang.toLowerCase();
      const match =
        voices.find((v) => v.lang.toLowerCase() === utterance.lang.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(voicePrefix));
      if (match) {
        utterance.voice = match;
      }

      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      speechSynthesis.speak(utterance);
    });
  }

  stop(): void {
    if (typeof speechSynthesis !== 'undefined') {
      speechSynthesis.cancel();
    }
  }

  async dispose(): Promise<void> {
    this.stop();
    await this.takeTurn(async () => {
      for (const { session } of this.voices.values()) await session.release();
      this.voices.clear();
      await this.ava.dispose();
    });
  }
}
