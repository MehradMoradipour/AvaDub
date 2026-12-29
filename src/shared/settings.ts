import type { LanguageCode, TargetLanguageCode } from './languages';
import type { CustomModel } from './models/model-option';

export type UiLanguage = 'fa' | 'en';
export type UiFontFamily = 'system' | 'vazirmatn' | 'tahoma' | 'inter' | 'mono';
export type UiFontSize = 'compact' | 'normal' | 'large';

export type OutputMode = 'subtitles' | 'dub-and-subtitles' | 'dub-only';

export type EngineMode = 'local' | 'byok';
export type AsrProvider = 'local' | 'gemini' | 'openai';
export type MtProvider = 'local' | 'gemini' | 'openai';
export type TtsProvider = 'local' | 'azure' | 'gemini' | 'openai' | 'elevenlabs';
export type StageProvider = 'local' | 'azure' | 'gemini' | 'openai' | 'elevenlabs';
export type TranslationSourceMode = 'srt-lookahead' | 'live-audio';

export type AudioSourceMode = 'tab' | 'mic';

/** How many people speak in the video. 'auto' finds up to three. */
export type SpeakerCount = 'auto' | '1' | '2' | '3';

/** The part of the settings that a preset or Auto decides. */
export type Setup = Pick<
  AvaDubSettings,
  | 'asrProvider'
  | 'asrModelId'
  | 'mtProvider'
  | 'mtModelId'
  | 'ttsProvider'
  | 'ttsModelId'
  | 'outputMode'
>;

export function pickSetup(settings: Setup): Setup {
  const { asrProvider, asrModelId, mtProvider, mtModelId, ttsProvider, ttsModelId, outputMode } =
    settings;
  return { asrProvider, asrModelId, mtProvider, mtModelId, ttsProvider, ttsModelId, outputMode };
}

export interface AvaDubSettings {
  uiLanguage: UiLanguage;
  uiFontFamily: UiFontFamily;
  uiFontSize: UiFontSize;
  sourceLang: LanguageCode;
  targetLang: TargetLanguageCode;
  outputMode: OutputMode;
  /** The app chooses the models and takes lighter ones when memory runs low. */
  autoMode: boolean;
  asrModelId: string;
  mtModelId: string;
  ttsModelId: string;
  engineMode: EngineMode;
  translationSourceMode: TranslationSourceMode;
  asrProvider: AsrProvider;
  mtProvider: MtProvider;
  ttsProvider: TtsProvider;
  geminiApiKey: string;
  geminiModelId: string;
  geminiTtsModelId: string;
  geminiVoiceName: string;
  openaiApiKey: string;
  openaiVoiceName: string;
  elevenlabsApiKey: string;
  elevenlabsVoiceId: string;
  elevenlabsCustomVoiceId: string;
  azureSpeechKey: string;
  azureSpeechRegion: string;
  azureVoiceName: string;
  autoGenderVoice: boolean;
  maleVoiceId: string;
  femaleVoiceId: string;
  customGlossaryText: string;
  audioSource: AudioSourceMode;
  enableDubbing: boolean;
  enableSubtitles: boolean;
  showSourceSubtitle: boolean;
  useYoutubeCaptions: boolean;
  autoPauseVideo: boolean;
  smartSyncPause: boolean;
  originalVolume: number; // 0..1 (ducking level during dubbing)
  dubVolume: number; // 0..1
  dubRate: number; // 0.75..1.5
  vadThreshold: number;
  maxChunkSeconds: number;
  minSilenceMs: number;
  subtitleFontSize: number; // 14..32 px
  /** Belongs to the current video, so the next one starts with 'auto' again. */
  speakerCount: SpeakerCount;
  customModels: CustomModel[];
  /** Writes every translated line with its timing to a file on this computer. */
  developerMode: boolean;
}

/** Where the browser keeps the settings. */
export const SETTINGS_STORAGE_KEY = 'avadub_settings_v1';

export const DEFAULT_SETTINGS: AvaDubSettings = {
  uiLanguage: 'fa',
  uiFontFamily: 'system',
  uiFontSize: 'normal',
  sourceLang: 'en',
  targetLang: 'fa',
  outputMode: 'dub-and-subtitles',
  autoMode: true,
  asrModelId: 'onnx-community/whisper-base',
  mtModelId: 'firefox-en-fa',
  ttsModelId: 'ava-parisa',
  engineMode: 'local',
  translationSourceMode: 'srt-lookahead',
  asrProvider: 'local',
  mtProvider: 'local',
  ttsProvider: 'local',
  geminiApiKey: '',
  geminiModelId: 'gemini-3.5-flash-lite',
  geminiTtsModelId: 'gemini-3.8-flash-tts',
  geminiVoiceName: 'Aoede',
  openaiApiKey: '',
  openaiVoiceName: 'nova',
  elevenlabsApiKey: '',
  elevenlabsVoiceId: '21m00Tcm4TlvDq8ikWAM',
  elevenlabsCustomVoiceId: '',
  azureSpeechKey: '',
  azureSpeechRegion: 'eastus',
  azureVoiceName: 'fa-IR-DilaraNeural',
  autoGenderVoice: false,
  maleVoiceId: 'ava-man',
  femaleVoiceId: 'ava-parisa',
  customGlossaryText: '',
  audioSource: 'tab',
  enableDubbing: true,
  enableSubtitles: true,
  showSourceSubtitle: true,
  useYoutubeCaptions: false,
  autoPauseVideo: true,
  smartSyncPause: true,
  originalVolume: 0.15,
  dubVolume: 1.0,
  dubRate: 1.0,
  vadThreshold: 0.015,
  maxChunkSeconds: 4.8,
  minSilenceMs: 520,
  subtitleFontSize: 20,
  speakerCount: 'auto',
  customModels: [],
  developerMode: false,
};
