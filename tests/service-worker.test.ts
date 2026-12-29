import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_LOG_STORAGE_KEY } from '../src/shared/session-log';
import { DEFAULT_SETTINGS } from '../src/shared/types';
import type { RuntimeMessage } from '../src/shared/types';

type Listener = (
  message: RuntimeMessage,
  sender: { origin: string; tab?: { id: number } },
  sendResponse: (response?: unknown) => void
) => boolean;

const TAB = 7;
const EXTENSION = 'chrome-extension://avadub';
const WEBSITE = 'https://www.youtube.com';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function createStorageArea(data: Record<string, unknown>) {
  return {
    data,
    get: vi.fn(async (key: string) => ({ [key]: data[key] })),
    set: vi.fn(async (values: Record<string, unknown>) => void Object.assign(data, values)),
    setAccessLevel: vi.fn(async (_options: { accessLevel: string }) => {}),
  };
}

/** Loads a fresh worker, as the browser does after it stopped the last one. */
async function wakeWorker(
  stores: { local: object; session: object },
  running = true,
  startCapture = async (_tabId: number) => ({ ok: true })
) {
  let listener: Listener | undefined;
  const sent: RuntimeMessage[] = [];
  const toTab: RuntimeMessage[] = [];
  vi.stubGlobal('chrome', {
    storage: {
      local: createStorageArea(stores.local as Record<string, unknown>),
      session: createStorageArea(stores.session as Record<string, unknown>),
    },
    runtime: {
      id: 'avadub',
      ContextType: { OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT' },
      getURL: (path: string) => path,
      getContexts: async () => (running ? [{}] : []),
      onMessage: { addListener: (fn: Listener) => (listener = fn) },
      sendMessage: async (message: RuntimeMessage) => {
        sent.push(message);
        if (message.type === 'OFFSCREEN_START_CAPTURE') return startCapture(message.tabId);
        return message.type === 'OFFSCREEN_GET_STATE'
          ? { ok: true, state: { isRunning: true, activeTabId: TAB, status: 'listening' } }
          : { ok: true };
      },
    },
    tabCapture: {
      getMediaStreamId: (_options: unknown, reply: (id: string) => void) => reply('stream'),
    },
    tabs: {
      get: async () => ({ url: 'https://www.youtube.com/watch?v=fixture' }),
      onRemoved: { addListener: vi.fn() },
      sendMessage: async (_tab: number, message: RuntimeMessage) => void toTab.push(message),
    },
    scripting: { executeScript: vi.fn() },
    action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() },
  });
  vi.resetModules();
  await import('../src/background/service-worker');
  /** Without a tab the message comes from a page of the extension, otherwise from a website. */
  const dispatch = (
    message: RuntimeMessage,
    tabId?: number,
    origin = tabId ? WEBSITE : EXTENSION
  ) =>
    new Promise<unknown>((resolve) => {
      const waits = listener!(message, { origin, ...(tabId && { tab: { id: tabId } }) }, resolve);
      if (!waits) resolve(undefined);
    });
  return { dispatch, sent, toTab };
}

const subtitle = (id: string) => ({
  type: 'OFFSCREEN_SUBTITLE_EVENT' as const,
  tabId: TAB,
  subtitle: {
    id,
    timestamp: 0,
    sourceText: 'Hello',
    translatedText: 'سلام',
    sourceLang: 'en',
    targetLang: 'fa',
    latencyMs: 1,
  },
});

describe('Background worker after the browser stopped it', () => {
  let stores: { local: Record<string, unknown>; session: Record<string, unknown> };

  beforeEach(() => {
    stores = { local: {}, session: {} };
  });

  it.each([true, false])('ignores a superseded capture acknowledgement (ok=%s)', async ok => {
    let reply!: (result: { ok: boolean }) => void;
    const first = new Promise<{ ok: boolean }>(resolve => { reply = resolve; });
    let started!: () => void;
    const pending = new Promise<void>(resolve => { started = resolve; });
    const { dispatch, toTab } = await wakeWorker(stores, true, async id => {
      if (id !== TAB) return { ok: true };
      started();
      return first;
    });
    const start = (tabId: number) =>
      dispatch({ type: 'AVADUB_START_TAB', tabId, settings: DEFAULT_SETTINGS });
    const old = start(TAB);
    await pending;
    await dispatch({ type: 'AVADUB_STOP' });
    await start(TAB + 1);
    const before = toTab.length;
    reply({ ok });
    expect(await old).toMatchObject({ state: { isRunning: true, activeTabId: TAB + 1 } });
    expect(toTab).toHaveLength(before);
  });

  it('still forwards the video position of the running tab', async () => {
    const { dispatch, sent } = await wakeWorker(stores);
    const sync = {
      videoId: 'abc',
      currentTimeMs: 1000,
      paused: false,
      playbackRate: 1,
      event: 'timeupdate' as const,
    };
    await dispatch({ type: 'CONTENT_VIDEO_SYNC', sync }, TAB);
    await dispatch({ type: 'CONTENT_VIDEO_SYNC', sync }, TAB + 1);
    await flush();
    expect(sent.filter((message) => message.type === 'OFFSCREEN_VIDEO_SYNC')).toHaveLength(1);
  });

  it('ignores a stale stop and subtitle from another tab after wake', async () => {
    const { dispatch, sent, toTab } = await wakeWorker(stores);
    await dispatch({ type: 'CONTENT_REQUEST_STOP' }, TAB + 1);
    await dispatch({ ...subtitle('old'), tabId: TAB + 1 });
    const result = await dispatch({ type: 'AVADUB_EXPORT_SUBTITLES' });
    expect(result).toMatchObject({ subtitles: [] });
    expect(sent.some(m => m.type === 'OFFSCREEN_STOP_CAPTURE')).toBe(false);
    expect(toTab).toHaveLength(0);
  });

  it('still stops the dub and tells the tab', async () => {
    const { dispatch, sent, toTab } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_STOP' });
    expect(sent.map((message) => message.type)).toContain('OFFSCREEN_STOP_CAPTURE');
    expect(toTab.map((message) => message.type)).toContain('CONTENT_CLEAR_SUBTITLE');
  });

  it('uses the saved settings and keeps the subtitles for the export', async () => {
    stores.local.avadub_settings_v1 = { subtitleFontSize: 31 };
    const first = await wakeWorker(stores);
    await first.dispatch(subtitle('a'));
    await flush();
    const [shown] = first.toTab;
    expect(shown.type === 'CONTENT_SHOW_SUBTITLE' && shown.settings.subtitleFontSize).toBe(31);

    const second = await wakeWorker(stores);
    await second.dispatch(subtitle('b'));
    const res = (await second.dispatch({ type: 'AVADUB_EXPORT_SUBTITLES' })) as {
      subtitles: Array<{ id: string }>;
    };
    expect(res.subtitles.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('sets the number of speakers back to auto for the next video', async () => {
    const settings = () => stores.local.avadub_settings_v1 as { speakerCount: string };
    const navigate = {
      type: 'CONTENT_VIDEO_SYNC' as const,
      sync: {
        videoId: 'next',
        currentTimeMs: 0,
        paused: false,
        playbackRate: 1,
        event: 'navigate' as const,
      },
    };
    const { dispatch, sent } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_UPDATE_SETTINGS', settings: { speakerCount: '2' } });
    expect(settings().speakerCount).toBe('2');
    await dispatch(navigate, TAB);
    await flush();
    expect(settings().speakerCount).toBe('auto');
    const updates = sent.filter((message) => message.type === 'OFFSCREEN_UPDATE_SETTINGS');
    expect(updates.map((message) => message.settings.speakerCount)).toEqual(['2', 'auto']);
  });

  it('tells the running dub that two speakers are one person', async () => {
    const { dispatch, sent } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_MERGE_SPEAKERS', speakers: [1, 3] });
    expect(sent).toContainEqual({ type: 'OFFSCREEN_MERGE_SPEAKERS', speakers: [1, 3] });
  });

  it('stores session records one after the other', async () => {
    const { dispatch } = await wakeWorker(stores);
    const record = (id: string) =>
      ({ type: 'OFFSCREEN_SESSION_RECORD', record: { id } }) as unknown as RuntimeMessage;
    void dispatch(record('one'));
    void dispatch(record('two'));
    await flush();
    await flush();
    expect(stores.local[SESSION_LOG_STORAGE_KEY]).toEqual([{ id: 'two' }, { id: 'one' }]);
  });

  it('keeps the last Auto result while a new test runs or after it was cancelled', async () => {
    stores.local.avadub_auto_result_v2 = { presetId: 'light' };
    const { dispatch } = await wakeWorker(stores);
    for (const phase of ['testing', 'idle'] as const) {
      await dispatch({ type: 'OFFSCREEN_STATE_EVENT', state: { auto: { phase, result: null } } });
      expect(await dispatch({ type: 'AVADUB_GET_STATE' })).toMatchObject({
        state: { auto: { phase, result: { presetId: 'light' } } },
      });
    }
  });

  it('leaves messages without an answer unanswered', async () => {
    const { dispatch } = await wakeWorker(stores, false);
    await expect(dispatch(subtitle('a'))).resolves.toBeUndefined();
  });

  it('moves settings from the first Persian voices to the new ones', async () => {
    const old = {
      targetLang: 'fa',
      ttsModelId: 'fa_IR-mana-medium',
      femaleVoiceId: 'fa_IR-mana-medium',
      maleVoiceId: 'fa_IR-ganji-medium',
    };
    const read = async (settings: object) => {
      const stores = { local: { avadub_settings_v1: settings }, session: {} };
      const { dispatch } = await wakeWorker(stores, false);
      return ((await dispatch({ type: 'AVADUB_GET_STATE' })) as { settings: typeof old }).settings;
    };
    expect(await read(old)).toMatchObject({
      ttsModelId: 'ava-parisa',
      femaleVoiceId: 'ava-parisa',
      maleVoiceId: 'ava-man',
    });
    // A choice of another voice stays
    const chosen = { ...old, ttsModelId: 'fa_IR-amir-medium', femaleVoiceId: 'fa-haaniye_low' };
    expect(await read(chosen)).toMatchObject({
      ttsModelId: 'fa_IR-amir-medium',
      femaleVoiceId: 'fa-haaniye_low',
      maleVoiceId: 'fa_IR-ganji-medium',
    });
    // This listening model never ran, because one of its files is missing
    const gone = { ...old, asrModelId: 'onnx-community/moonshine-tiny-ja-ONNX' };
    expect(await read(gone)).toMatchObject({ asrModelId: 'onnx-community/whisper-base' });
    // Since the app has Auto, the first Mana voice is in the list again for those who want it
    expect(await read({ ...old, autoMode: false })).toMatchObject({
      ttsModelId: 'fa_IR-mana-medium',
      femaleVoiceId: 'fa_IR-mana-medium',
    });
  });

  it('gives every change to the running dub and to the page with the video', async () => {
    const { dispatch, sent, toTab } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_GET_STATE' });
    await dispatch({ type: 'AVADUB_UPDATE_SETTINGS', settings: { dubVolume: 0.3 } });
    expect(sent).toContainEqual({
      type: 'OFFSCREEN_UPDATE_SETTINGS',
      settings: expect.objectContaining({ dubVolume: 0.3 }),
    });
    expect(toTab.map(({ type }) => type)).toEqual(['CONTENT_UPDATE_SETTINGS']);

    // Another language or source needs other captions
    for (const settings of [
      { sourceLang: 'de' },
      { translationSourceMode: 'live-audio' },
      { translationSourceMode: 'srt-lookahead' },
    ] as const) {
      toTab.length = 0;
      await dispatch({ type: 'AVADUB_UPDATE_SETTINGS', settings });
      const isAsked = toTab.some(({ type }) => type === 'CONTENT_REQUEST_TRANSCRIPT');
      expect(isAsked, JSON.stringify(settings)).toBe(
        !('translationSourceMode' in settings && settings.translationSourceMode === 'live-audio')
      );
    }
  });

  it('never gives an API key to the video page', async () => {
    const keys = {
      geminiApiKey: 'secret-1',
      openaiApiKey: 'secret-2',
      elevenlabsApiKey: 'secret-3',
      azureSpeechKey: 'secret-4',
    };
    stores.local.avadub_settings_v1 = keys;
    const { dispatch, sent, toTab } = await wakeWorker(stores);
    expect(chrome.storage.local.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: 'TRUSTED_CONTEXTS',
    });
    await dispatch({ type: 'AVADUB_START_TAB', tabId: TAB, settings: { ...DEFAULT_SETTINGS, ...keys } });
    await dispatch({ type: 'AVADUB_UPDATE_SETTINGS', settings: { sourceLang: 'de' } });
    await dispatch(subtitle('a'));
    await flush();
    const types = toTab.map(({ type }) => type);
    expect(types).toContain('CONTENT_SHOW_SUBTITLE');
    expect(types.filter((type) => type === 'CONTENT_UPDATE_SETTINGS')).toHaveLength(2);
    expect(JSON.stringify(toTab)).not.toContain('secret');

    const patch = { type: 'CONTENT_UPDATE_SETTING_PATCH', settings: { subtitleFontSize: 24 } } as const;
    expect(await dispatch(patch, TAB)).toEqual({ ok: true });
    expect(await dispatch({ type: 'AVADUB_GET_STATE' }, TAB)).toBeUndefined();
    // The settings page opens in a tab too, and it needs the keys
    expect(await dispatch({ type: 'AVADUB_GET_STATE' }, TAB + 1, EXTENSION)).toMatchObject({
      settings: { ...keys, subtitleFontSize: 24 },
    });
    // So does the engine
    expect(sent).toContainEqual({
      type: 'OFFSCREEN_UPDATE_SETTINGS',
      settings: expect.objectContaining(keys),
    });
  });

  it('lets the video page change only what its buttons show', async () => {
    const { dispatch, sent } = await wakeWorker(stores);
    const settings = {
      outputMode: 'subtitles',
      enableDubbing: false,
      showSourceSubtitle: 'yes',
      subtitleFontSize: 500,
      sourceLang: 'de',
      geminiApiKey: 'other',
      mtProvider: 'gemini',
    } as unknown as { outputMode: 'subtitles' };
    await dispatch({ type: 'CONTENT_UPDATE_SETTING_PATCH', settings }, TAB);
    const { settings: saved } = (await dispatch({ type: 'AVADUB_GET_STATE' })) as {
      settings: object;
    };
    expect(saved).toEqual({ ...DEFAULT_SETTINGS, outputMode: 'subtitles', enableDubbing: false });

    // These messages belong to the settings page and the engine
    const before = sent.length;
    for (const message of [
      { type: 'AVADUB_UPDATE_SETTINGS', settings: { mtProvider: 'gemini' } },
      { type: 'AVADUB_STOP' },
      { type: 'AVADUB_CLEAR_CACHE' },
      { type: 'OFFSCREEN_STATE_EVENT', state: { isRunning: false } },
    ] as const) {
      expect(await dispatch(message, TAB), message.type).toBeUndefined();
    }
    await flush();
    expect(sent).toHaveLength(before);
    expect(await dispatch({ type: 'AVADUB_EXPORT_SUBTITLES' }, TAB)).toMatchObject({ ok: true });
  });

  it('keeps the lines for the export when no subtitles are shown', async () => {
    stores.local.avadub_settings_v1 = { outputMode: 'dub-only', enableSubtitles: false };
    const { dispatch, toTab } = await wakeWorker(stores);
    await dispatch(subtitle('a'));
    await flush();
    expect(toTab).toEqual([]);
    const { subtitles } = (await dispatch({ type: 'AVADUB_EXPORT_SUBTITLES' })) as {
      subtitles: object[];
    };
    expect(subtitles).toHaveLength(1);
  });
});
