import { prebuiltAppConfig } from '@mlc-ai/web-llm';
import { describe, expect, it } from 'vitest';
import { NLLB_LANG_CODES, SOURCE_LANGUAGE_LIST, WHISPER_LANG_NAMES } from '../src/shared/languages';
import {
  findModelOption,
  getDownloadableModels,
  getVoiceForLanguage,
  resolveEffectiveDevice,
} from '../src/shared/models/find-model';
import { ASR_MODEL_OPTIONS } from '../src/shared/models/listening-models';
import { FIREFOX_MODEL_ID } from '../src/shared/models/model-ids';
import { MT_MODEL_OPTIONS } from '../src/shared/models/translation-models';
import { TTS_MODEL_OPTIONS } from '../src/shared/models/voice-models';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

describe('Model lists', () => {
  it('gracefully falls back from webgpu to wasm when WebGPU is unavailable', () => {
    expect(resolveEffectiveDevice('webgpu', false)).toBe('wasm');
    expect(resolveEffectiveDevice('webgpu', true)).toBe('webgpu');
    expect(resolveEffectiveDevice('wasm', true)).toBe('wasm');
  });

  it('recommends only a few models for each step', () => {
    for (const options of [ASR_MODEL_OPTIONS, MT_MODEL_OPTIONS]) {
      expect(options.filter((option) => !option.experimental).length).toBeLessThanOrEqual(4);
    }
    const persianVoices = TTS_MODEL_OPTIONS.filter(
      ({ experimental, lang }) => !experimental && lang === 'fa'
    );
    expect(persianVoices.length).toBeLessThanOrEqual(4);
  });

  it('starts with models that exist and need no graphics card', () => {
    const { asrModelId, mtModelId, ttsModelId } = DEFAULT_SETTINGS;
    for (const id of [asrModelId, mtModelId, ttsModelId]) expect(findModelOption(id)).toBeTruthy();
    expect(mtModelId).toBe(FIREFOX_MODEL_ID);
    expect(getDownloadableModels().map(({ id }) => id)).not.toContain(FIREFOX_MODEL_ID);
  });

  it('keeps a voice only when it speaks the language', () => {
    expect(getVoiceForLanguage('fa_IR-ganji-medium', 'prs')).toBe('fa_IR-ganji-medium');
    expect(getVoiceForLanguage('fa_IR-ganji-medium', 'en')).toMatch(/^en_/);
    expect(getVoiceForLanguage('browser-speech-synthesis', 'en')).toBe('browser-speech-synthesis');
  });

  it('maps Iranian Persian, Afghan Dari and all input languages for Whisper and NLLB', () => {
    expect(NLLB_LANG_CODES.fa).toBe('pes_Arab');
    expect(NLLB_LANG_CODES.prs).toBe('prs_Arab');
    expect(SOURCE_LANGUAGE_LIST.length).toBeGreaterThanOrEqual(15);
    for (const code of SOURCE_LANGUAGE_LIST) {
      if (code === 'auto') continue;
      expect(NLLB_LANG_CODES[code]).toBeTruthy();
      expect(WHISPER_LANG_NAMES[code]).toBeTruthy();
    }
  });

  it('names only WebLLM models that exist', () => {
    const validIds = new Set(prebuiltAppConfig.model_list.map((m) => m.model_id));
    for (const { id } of MT_MODEL_OPTIONS.filter((m) => m.mtKind === 'webllm')) {
      expect(validIds.has(id), `Missing from WebLLM: ${id}`).toBe(true);
    }
  });
});
