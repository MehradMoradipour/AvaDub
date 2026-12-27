import type { TranslationPromptContext } from './prompts';
import type { HardwareTierId, LanguageCode, ModelProgress } from './types';
export { buildTtsTranslationSystemPrompt } from './prompts';
export type { TranslationPromptContext } from './prompts';

export type ProgressCallback = (progress: ModelProgress) => void;

export interface ASRResult {
  text: string;
  detectedLang?: string;
}

export interface ASREngine {
  readonly id: string;
  readonly isLocal: boolean;
  init(
    modelId: string,
    tier: HardwareTierId,
    hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void>;
  transcribe(
    pcm16k: Float32Array,
    sourceLang: LanguageCode
  ): Promise<ASRResult>;
  dispose(): Promise<void>;
}

export interface TranslatorEngine {
  readonly id: string;
  readonly isLocal: boolean;
  init(
    modelId: string,
    tier: HardwareTierId,
    hasWebGPU: boolean,
    onProgress?: ProgressCallback
  ): Promise<void>;
  translate(
    text: string,
    sourceLang: Exclude<LanguageCode, 'auto'>,
    targetLang: Exclude<LanguageCode, 'auto'>,
    videoContext?: TranslationPromptContext
  ): Promise<string>;
  dispose(): Promise<void>;
}

export interface TTSAudioOutput {
  blob?: Blob;
  audioBuffer?: AudioBuffer;
  spokenDirectly?: boolean;
}

export interface TTSEngine {
  readonly id: string;
  readonly isLocal: boolean;
  init(
    modelId: string,
    targetLang: Exclude<LanguageCode, 'auto'>,
    onProgress?: ProgressCallback
  ): Promise<void>;
  synthesize(
    text: string,
    targetLang: Exclude<LanguageCode, 'auto'>,
    options?: { rate?: number; volume?: number }
  ): Promise<TTSAudioOutput>;
  stop(): void;
  dispose(): Promise<void>;
}

/**
 * Interface reserved for Phase 2 end-to-end streaming APIs
 * (e.g., Google Gemini Live Translate, OpenAI Realtime API).
 */
export interface LiveStreamEngine {
  readonly id: string;
  readonly name: string;
  connect(config: {
    apiKey: string;
    sourceLang: LanguageCode;
    targetLang: Exclude<LanguageCode, 'auto'>;
    voiceName?: string;
    systemPrompt?: string;
  }): Promise<void>;
  sendAudioChunk(pcm16k: Float32Array): void;
  onAudioOutput(handler: (pcmChunk: Float32Array, sampleRate: number) => void): void;
  onTranscript(handler: (sourceText: string, translatedText: string) => void): void;
  disconnect(): Promise<void>;
}
