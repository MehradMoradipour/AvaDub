import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { completePatch } from '../src/pages/common/store';
import { formatSize, getText } from '../src/pages/common/ui';
import { getTranslations, type Translations } from '../src/shared/i18n';
import { NLLB_MODEL_ID } from '../src/shared/models/model-ids';
import { ALL_LOCAL, findPreset, isAllLocal, PRESETS, recommendLevel } from '../src/shared/models/presets';
import { type AvaDubSettings, DEFAULT_SETTINGS } from '../src/shared/settings';

const PAGES = ['popup/quick.html', 'settings/settings.html'].map((name) =>
  fs.readFileSync(`src/pages/${name}`, 'utf8')
);

function collect(attribute: string): string[] {
  const pattern = new RegExp(`${attribute}="([^"]+)"`, 'g');
  return PAGES.flatMap((html) => [...html.matchAll(pattern)].map((match) => match[1]));
}

function listTexts(node: unknown, path = ''): Record<string, string> {
  if (typeof node === 'string') return { [path]: node };
  return Object.assign(
    {},
    ...Object.entries(node as object).map(([key, value]) => listTexts(value, `${path}.${key}`))
  );
}

describe('Popup and settings page', () => {
  it.each(['en', 'fa'] as const)('has every text the pages ask for (%s)', (language) => {
    const t: Translations = getTranslations(language);
    const paths = [...collect('data-t'), ...collect('data-t-label')];
    expect(paths.length).toBeGreaterThan(100);
    for (const path of paths) expect(getText(t, path)).not.toBe('');
  });

  it('uses the same placeholders in both languages', () => {
    const fa = listTexts(getTranslations('fa'));
    const placeholders = (text: string) => text.match(/\{\w+\}/g) ?? [];
    for (const [path, text] of Object.entries(listTexts(getTranslations('en')))) {
      expect(placeholders(fa[path]), path).toEqual(placeholders(text));
    }
  });

  it('connects its controls to settings that exist', () => {
    for (const name of collect('data-setting')) expect(DEFAULT_SETTINGS).toHaveProperty(name);
  });

  it('marks a preset as active after it was chosen', () => {
    for (const preset of PRESETS) {
      const settings: AvaDubSettings = {
        ...DEFAULT_SETTINGS,
        ...preset.apply(DEFAULT_SETTINGS, null),
      };
      const active = PRESETS.filter((other) => other.isActive(settings, null));
      expect(active.map(({ id }) => id)).toEqual([preset.id]);
    }
  });

  it('has four levels and recommends the one that fits the computer', () => {
    expect(PRESETS.filter(({ group }) => group === 'level')).toHaveLength(4);
    const recommend = (hardwareConcurrency: number, totalMB: number, hasWebGPU = true) =>
      recommendLevel(
        { hasWebGPU, hasShaderF16: hasWebGPU, deviceMemoryGB: 8, hardwareConcurrency },
        { totalMB, freeMB: 1000 }
      );
    expect(recommend(2, 4000, false)).toBe('ultra-light');
    expect(recommend(8, 8192, false)).toBe('balanced');
    expect(recommend(8, 8192)).toBe('high-quality');
    expect(recommend(10, 16384)).toBe('max-quality');
    expect(recommendLevel(null, null)).toBe('ultra-light');
  });

  it('brings every step back to this computer and keeps the chosen models', () => {
    const chosen = { ...DEFAULT_SETTINGS, asrModelId: 'onnx-community/whisper-small' };
    const online = { ...chosen, ...findPreset('gemini-full').apply(chosen, null) };
    expect(isAllLocal(online)).toBe(false);
    const { asrModelId, mtModelId, ttsModelId } = online;
    const local = { ...online, ...ALL_LOCAL };
    expect(isAllLocal(local)).toBe(true);
    expect(local).toMatchObject({ asrModelId, mtModelId, ttsModelId });
  });

  it('changes the settings that belong together', () => {
    expect(completePatch({ outputMode: 'subtitles' }, DEFAULT_SETTINGS)).toMatchObject({
      enableDubbing: false,
      enableSubtitles: true,
    });
    expect(completePatch({ uiFontSize: 'large' }, DEFAULT_SETTINGS).subtitleFontSize).toBe(26);

    const withOwnVoice = { ...DEFAULT_SETTINGS, ttsModelId: 'fa_IR-ganji-medium' };
    expect(completePatch({ targetLang: 'prs' }, withOwnVoice)).toEqual({ targetLang: 'prs' });
    expect(completePatch({ targetLang: 'en' }, withOwnVoice).ttsModelId).toMatch(/^en_/);
  });

  it('switches Auto off when a model is chosen by hand, but not for a voice', () => {
    expect(completePatch({ mtModelId: NLLB_MODEL_ID }, DEFAULT_SETTINGS).autoMode).toBe(false);
    expect(completePatch({ asrProvider: 'gemini' }, DEFAULT_SETTINGS).autoMode).toBe(false);
    expect(completePatch({ ttsModelId: 'fa_IR-ganji-medium' }, DEFAULT_SETTINGS)).not.toHaveProperty(
      'autoMode'
    );
    for (const preset of PRESETS) {
      const patch = preset.apply(DEFAULT_SETTINGS, null);
      expect(completePatch(patch, DEFAULT_SETTINGS).autoMode).toBe(preset.id === 'auto');
    }
  });

  it('writes sizes in the language of the page', () => {
    expect(formatSize(860e6, 'en')).toBe('860\u00a0MB');
    expect(formatSize(1.088e9, 'en')).toBe('1.1\u00a0GB');
    expect(formatSize(860e6, 'fa')).toContain('۸۶۰');
  });
});
