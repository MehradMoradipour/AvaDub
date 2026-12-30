import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeMessage } from '../src/shared/messages';
import {
  type AvaDubSettings,
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
} from '../src/shared/settings';

type StorageListener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;

describe('Settings in an open page', () => {
  let sent: RuntimeMessage[];
  let answers: Array<(response?: { ok: boolean }) => void>;
  let changeStorage: StorageListener;
  let store: typeof import('../src/pages/common/store');

  beforeEach(async () => {
    sent = [];
    answers = [];
    vi.stubGlobal('chrome', {
      runtime: {
        onMessage: { addListener: vi.fn() },
        sendMessage: (message: RuntimeMessage) => {
          sent.push(message);
          if (message.type === 'AVADUB_GET_STATE') {
            return Promise.resolve({ settings: DEFAULT_SETTINGS, state: null });
          }
          return new Promise<{ ok: boolean } | undefined>((resolve) => answers.push(resolve));
        },
      },
      storage: {
        onChanged: { addListener: (listener: StorageListener) => (changeStorage = listener) },
      },
    });
    vi.resetModules();
    store = await import('../src/pages/common/store');
    await store.connect(() => {});
  });

  const saveElsewhere = (settings: Partial<AvaDubSettings>) =>
    changeStorage(
      { [SETTINGS_STORAGE_KEY]: { newValue: { ...DEFAULT_SETTINGS, ...settings } } },
      'local'
    );

  it('follows a change that was made somewhere else', () => {
    saveElsewhere({ outputMode: 'subtitles' });
    expect(store.store.settings.outputMode).toBe('subtitles');
  });

  it('keeps its own change until it is saved', async () => {
    store.save({ dubVolume: 0.4 });
    saveElsewhere({ outputMode: 'dub-only' });
    expect(store.store.settings).toMatchObject({ dubVolume: 0.4, outputMode: 'dub-only' });
    answers.forEach((answer) => answer());
    await Promise.resolve();
    await Promise.resolve();
    saveElsewhere({ dubVolume: 0.9 });
    expect(store.store.settings.dubVolume).toBe(0.9);
  });

  it('restores saved settings after a rejected write without undoing a newer edit', async () => {
    store.save({ subtitleFontSize: 25 });
    store.save({ subtitleFontSize: 26 });
    answers[0]({ ok: false });
    await Promise.resolve();
    expect(store.store.settings.subtitleFontSize).toBe(26);
    answers[1]({ ok: false });
    await vi.waitFor(() => {
      expect(store.store.settings.subtitleFontSize).toBe(DEFAULT_SETTINGS.subtitleFontSize);
    });
  });

  it('exchanges the languages and takes a voice for the new one', () => {
    store.swapLanguages();
    expect(store.store.settings).toMatchObject({ sourceLang: 'fa', targetLang: 'en' });
    expect(store.store.settings.ttsModelId).toMatch(/^en_/);
    store.swapLanguages();
    expect(store.store.settings).toMatchObject({ sourceLang: 'en', targetLang: 'fa' });
  });

  it('chooses another target when the video is already in a language that the dub cannot speak', () => {
    store.save({ sourceLang: 'de', targetLang: 'fa' });
    store.swapLanguages();
    expect(store.store.settings).toMatchObject({ sourceLang: 'fa', targetLang: 'en' });
  });
});
