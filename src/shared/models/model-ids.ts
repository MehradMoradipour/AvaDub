import { getFirefoxModelId } from './firefox-models';

/** English to Persian on the processor. It is part of the extension, so it always works. */
export const FIREFOX_MODEL_ID = getFirefoxModelId('en-fa');
export const NLLB_MODEL_ID = 'Xenova/nllb-200-distilled-600M';
/** Writes the most natural spoken Persian. The second one is for graphics cards without 16-bit numbers. */
export const GEMMA_MODEL_ID = 'gemma-4-E2B-it-q4f16_1-MLC';
export const GEMMA_OLDER_GPU_MODEL_ID = 'gemma-4-E2B-it-q4f32_1-MLC';
export const GEMMA_2_MODEL_ID = 'gemma-2-2b-it-q4f16_1-MLC-1k';
/** Hears all languages. It is loaded only for videos without captions. */
export const LISTENING_MODEL_ID = 'onnx-community/whisper-base';
export const TINY_LISTENING_MODEL_ID = 'onnx-community/whisper-tiny';
export const ACCURATE_LISTENING_MODEL_ID = 'onnx-community/whisper-small';
export const BEST_LISTENING_MODEL_ID = 'onnx-community/whisper-large-v3-turbo';
export const DEFAULT_PERSIAN_VOICE = 'ava-parisa';
/** The standard voice up to version 0.3.0. */
export const OLD_MANA_VOICE = 'fa_IR-mana-medium';
/** The model that Parisa, Mana and the man share. */
export const AVA_MODEL_ID = 'tiny-ava-v2';
export const DEFAULT_ENGLISH_VOICE = 'en_US-hfc_female-medium';
