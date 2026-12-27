import type { HardwareTierId, LanguageCode, ModelProgress } from './types';

export type ProgressCallback = (progress: ModelProgress) => void;

export interface ASRResult {
  text: string;
  detectedLang?: string;
}

export interface ASREngine {
  readonly id: string;
  readonly isLocal: boolean;
  init(tier: HardwareTierId, hasWebGPU: boolean, onProgress?: ProgressCallback): Promise<void>;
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
    tier: HardwareTierId,
    hasWebGPU: boolean,
    preferChromeTranslator: boolean,
    onProgress?: ProgressCallback
  ): Promise<void>;
  translate(
    text: string,
    sourceLang: Exclude<LanguageCode, 'auto'>,
    targetLang: Exclude<LanguageCode, 'auto'>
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
    tier: HardwareTierId,
    targetLang: Exclude<LanguageCode, 'auto'>,
    voiceId: string,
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
  }): Promise<void>;
  sendAudioChunk(pcm16k: Float32Array): void;
  onAudioOutput(handler: (pcmChunk: Float32Array, sampleRate: number) => void): void;
  onTranscript(handler: (sourceText: string, translatedText: string) => void): void;
  disconnect(): Promise<void>;
}

export interface ProviderDescriptor {
  id: string;
  name: string;
  kind: 'local-pipeline' | 'live-e2e' | 'asr' | 'mt' | 'tts';
  requiresApiKey: boolean;
  status: 'active' | 'planned-phase-2';
}

export const PROVIDER_CATALOG: ProviderDescriptor[] = [
  {
    id: 'local-transformers-piper',
    name: 'AvaDub Local AI (Whisper + NLLB/Chrome + Piper ONNX)',
    kind: 'local-pipeline',
    requiresApiKey: false,
    status: 'active',
  },
  {
    id: 'gemini-live',
    name: 'Google Gemini Live Translate API',
    kind: 'live-e2e',
    requiresApiKey: true,
    status: 'planned-phase-2',
  },
  {
    id: 'elevenlabs-tts',
    name: 'ElevenLabs Streaming TTS',
    kind: 'tts',
    requiresApiKey: true,
    status: 'planned-phase-2',
  },
  {
    id: 'openai-realtime',
    name: 'OpenAI Realtime / Compatible API',
    kind: 'live-e2e',
    requiresApiKey: true,
    status: 'planned-phase-2',
  },
];
