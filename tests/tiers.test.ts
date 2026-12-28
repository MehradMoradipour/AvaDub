import { prebuiltAppConfig } from '@mlc-ai/web-llm';
import { describe, expect, it } from 'vitest';
import {
  buildHardwareCapabilities,
  getTierSpec,
  MT_MODEL_OPTIONS,
  NLLB_LANG_CODES,
  recommendTierForHardware,
  resolveEffectiveDevice,
  SOURCE_LANGUAGE_LIST,
  TIER_LIST,
  WHISPER_LANG_NAMES,
} from '../src/shared/tiers';

describe('Scalable local hardware tiers', () => {
  it('orders tiers monotonically from lightest to heaviest download footprint', () => {
    expect(TIER_LIST.map((t) => t.id)).toEqual([
      'ultra-light',
      'balanced',
      'high-quality',
      'max-quality',
    ]);
    for (let i = 1; i < TIER_LIST.length; i++) {
      expect(TIER_LIST[i].approxDownloadMB).toBeGreaterThan(
        TIER_LIST[i - 1].approxDownloadMB
      );
    }
  });

  it('recommends ultra-light on low-end CPU-only machines', () => {
    expect(
      recommendTierForHardware({
        hasWebGPU: false,
        deviceMemoryGB: 4,
        hardwareConcurrency: 4,
      })
    ).toBe('ultra-light');
  });

  it('recommends balanced on standard laptops without WebGPU or with modest WebGPU', () => {
    expect(
      recommendTierForHardware({
        hasWebGPU: false,
        deviceMemoryGB: 8,
        hardwareConcurrency: 8,
      })
    ).toBe('balanced');

    expect(
      recommendTierForHardware({
        hasWebGPU: true,
        deviceMemoryGB: 8,
        hardwareConcurrency: 4,
      })
    ).toBe('balanced');
  });

  it('recommends high-quality on WebGPU laptops and max-quality on high-end workstations', () => {
    expect(
      recommendTierForHardware({
        hasWebGPU: true,
        deviceMemoryGB: 8,
        hardwareConcurrency: 8,
      })
    ).toBe('high-quality');

    expect(
      recommendTierForHardware({
        hasWebGPU: true,
        deviceMemoryGB: 16,
        hardwareConcurrency: 12,
      })
    ).toBe('max-quality');
  });

  it('gracefully falls back from webgpu to wasm when WebGPU is unavailable', () => {
    expect(resolveEffectiveDevice('webgpu', false)).toBe('wasm');
    expect(resolveEffectiveDevice('webgpu', true)).toBe('webgpu');
    expect(resolveEffectiveDevice('wasm', true)).toBe('wasm');
  });

  it('builds complete capabilities snapshot with sane defaults', () => {
    const caps = buildHardwareCapabilities({
      hasWebGPU: true,
      supportsChromeTranslator: false,
    });
    expect(caps.deviceMemoryGB).toBe(8);
    expect(caps.hardwareConcurrency).toBe(4);
    expect(caps.recommendedTier).toBe('balanced');
    expect(getTierSpec('max-quality').asr.modelId).toContain('whisper-large-v3-turbo');
  });

  it('maps Iranian Persian (pes_Arab), Afghan Dari (prs_Arab), and 14+ input languages for Whisper & NLLB', () => {
    expect(NLLB_LANG_CODES.fa).toBe('pes_Arab');
    expect(NLLB_LANG_CODES.prs).toBe('prs_Arab');
    expect(SOURCE_LANGUAGE_LIST.length).toBeGreaterThanOrEqual(15);
    for (const code of SOURCE_LANGUAGE_LIST) {
      if (code === 'auto') continue;
      expect(NLLB_LANG_CODES[code]).toBeTruthy();
      expect(WHISPER_LANG_NAMES[code]).toBeTruthy();
    }
  });

  it('registers only real, verified sharded WebLLM model IDs (Qwen 2.5/3/3.5, Gemma 2/3/4, Llama 3.2, SmolLM3)', () => {
    const validIds = new Set(prebuiltAppConfig.model_list.map((m) => m.model_id));
    const webllmOptions = MT_MODEL_OPTIONS.filter((m) => m.mtKind === 'webllm');
    expect(webllmOptions.length).toBeGreaterThanOrEqual(15);
    for (const opt of webllmOptions) {
      expect(validIds.has(opt.id), `Missing from WebLLM prebuilt catalog: ${opt.id}`).toBe(true);
    }
  });
});
