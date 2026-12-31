import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_LOG_STORAGE_KEY } from '../src/shared/logs/session-log';
import { TRANSLATION_LOG_STORAGE_KEY } from '../src/shared/logs/translation-log';
import type { RuntimeMessage } from '../src/shared/messages';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

type Listener = (
  message: RuntimeMessage,
  sender: { url: string; id: string; frameId: number; tab?: { id: number } },
  sendResponse: (response?: unknown) => void
) => boolean;

const TAB = 7;
const EXTENSION = 'chrome-extension://avadub/popup.html';
const WEBSITE = 'https://www.youtube.com/watch?v=fixture';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function createStorageArea(data: Record<string, unknown>) {
  return {
    data,
    get: vi.fn(async (key: string) => ({ [key]: data[key] })),
    set: vi.fn(async (values: Record<string, unknown>) => void Object.assign(data, values)),
    setAccessLevel: vi.fn(async (_options: { accessLevel: string }) => {}),
  };
}

/** Compares only the named parts, also inside of the settings and the log. */
const makeLoose = (wanted: object) =>
  Object.fromEntries(
    Object.entries(wanted).map(([name, value]) => [
      name,
      typeof value === 'object' && !Array.isArray(value) ? expect.objectContaining(value) : value,
    ])
  );

/** Loads a fresh worker, as the browser does after it stopped the last one. */
async function wakeWorker(
  stores: { local: object; session: object },
  running = true,
  startCapture = async (_tabId: number) => ({ ok: true }),
  restrictStorage?: () => Promise<void>
) {
  let listener: Listener | undefined;
  let onCapture: ((event: { tabId: number; status: string }) => void) | undefined;
  const sent: RuntimeMessage[] = [];
  const toTab: RuntimeMessage[] = [];
  const local = createStorageArea(stores.local as Record<string, unknown>);
  if (restrictStorage) local.setAccessLevel.mockImplementation(restrictStorage);
  vi.stubGlobal('chrome', {
    storage: {
      local,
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
      onStatusChanged: { addListener: (fn: typeof onCapture) => (onCapture = fn) },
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
    url = tabId ? WEBSITE : EXTENSION
  ) =>
    new Promise<unknown>((resolve) => {
      const waits = listener!(message, { id: 'avadub', frameId: 0, url, ...(tabId && { tab: { id: tabId } }) }, resolve);
      if (!waits) resolve(undefined);
    });
  const captureEnded = async (tabId: number) => {
    onCapture?.({ tabId, status: 'stopped' });
    await flush();
  };
  return { dispatch, sent, toTab, captureEnded };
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

  it('reports no error of a start that a newer start has ended', async () => {
    let close!: (reason: Error) => void;
    const answers = [new Promise<never>((_, reject) => (close = reject)), { ok: true }];
    const { dispatch } = await wakeWorker(stores, true, async () => answers.shift()!);
    const start = () =>
      dispatch({ type: 'AVADUB_START_TAB', tabId: TAB, settings: DEFAULT_SETTINGS });
    const old = start();
    await flush();
    const newer = start();
    await flush();
    close(new Error('The message channel closed before a response was received'));
    expect(await newer).toMatchObject({ ok: true, state: { isRunning: true } });
    expect(await old).toMatchObject({ ok: true });

    answers.push(Promise.reject(new Error('The hidden page is gone')));
    expect(await start()).toMatchObject({ ok: false, error: 'The hidden page is gone' });
  });

  it('clears the starting overlay and badge when the capture channel rejects', async () => {
    const { dispatch, toTab } = await wakeWorker(stores, true, async () => {
      throw new Error('Channel closed');
    });
    const result = await dispatch({ type: 'AVADUB_START_TAB', tabId: TAB, settings: DEFAULT_SETTINGS });
    expect(result).toEqual({ ok: false, error: 'Channel closed' });
    expect(toTab.at(-1)?.type).toBe('CONTENT_CLEAR_SUBTITLE');
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    const { state } = await import('../src/background/state');
    expect(state).toMatchObject({ status: 'error', activeTabId: null, isRunning: false });
  });

  it.each(['event', 'snapshot'])('clears the video once after the engine stops itself via %s', async via => {
    const { dispatch, toTab } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_GET_STATE' });
    await dispatch(subtitle('saved'));
    const stopped = { isRunning: false, activeTabId: null, isDownloading: false, audioLevel: 0 };
    chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ ok: true, state: stopped });
    if (via === 'event') await dispatch({ type: 'OFFSCREEN_STATE_EVENT', state: stopped });
    else await dispatch({ type: 'AVADUB_GET_STATE' });
    expect(toTab.at(-1)?.type).toBe('CONTENT_CLEAR_SUBTITLE');
    await dispatch({ type: 'OFFSCREEN_STATE_EVENT', state: stopped });
    await dispatch({ type: 'AVADUB_GET_STATE' });
    expect(toTab.filter(m => m.type === 'CONTENT_CLEAR_SUBTITLE')).toHaveLength(1);
    expect(await dispatch({ type: 'AVADUB_EXPORT_SUBTITLES' })).toMatchObject({
      subtitles: [{ id: 'saved' }],
    });
  });

  it('clears a lost engine once, preserves the export and ignores another tab ending', async () => {
    const { dispatch, toTab, captureEnded } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_GET_STATE' });
    await dispatch(subtitle('saved'));
    await dispatch({ type: 'OFFSCREEN_STATE_EVENT', state: { audioLevel: 0.8 } });
    chrome.runtime.getContexts = vi.fn().mockResolvedValue([]);
    await captureEnded(TAB + 1);
    expect(toTab.at(-1)?.type).toBe('CONTENT_SHOW_SUBTITLE');
    await captureEnded(TAB);
    expect(toTab.at(-1)?.type).toBe('CONTENT_CLEAR_SUBTITLE');
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    expect(await dispatch({ type: 'AVADUB_GET_STATE' })).toMatchObject({
      state: { isRunning: false, activeTabId: null, status: 'idle', audioLevel: 0 },
    });
    expect(await dispatch({ type: 'AVADUB_EXPORT_SUBTITLES' })).toMatchObject({
      subtitles: [{ id: 'saved' }],
    });
    expect(toTab.filter(m => m.type === 'CONTENT_CLEAR_SUBTITLE')).toHaveLength(1);
  });

  it('removes a stale badge on cold wake without injecting a script into a missing tab', async () => {
    const { captureEnded } = await wakeWorker(stores, false);
    chrome.tabs.sendMessage = vi.fn().mockRejectedValue(new Error('Tab closed'));
    await captureEnded(TAB);
    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '' });
    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(TAB, { type: 'CONTENT_CLEAR_SUBTITLE' });
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('does not let a delayed engine snapshot undo Stop', async () => {
    const { dispatch } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_GET_STATE' });
    let reply!: (result: object) => void;
    const held = new Promise<object>(resolve => { reply = resolve; });
    chrome.runtime.sendMessage = vi.fn().mockReturnValueOnce(held).mockResolvedValue({ ok: true });
    const pending = dispatch({ type: 'AVADUB_GET_STATE' });
    await flush();
    await dispatch({ type: 'AVADUB_STOP' });
    reply({ ok: true, state: { isRunning: true, activeTabId: TAB } });
    expect(await pending).toMatchObject({ state: { isRunning: false, activeTabId: null } });
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
  });

  it('ignores a delayed running event after Stop and after switching tabs', async () => {
    const { dispatch, toTab } = await wakeWorker(stores);
    const late = {
      type: 'OFFSCREEN_STATE_EVENT',
      state: { isRunning: true, activeTabId: TAB, lastError: null },
    } as const;
    await dispatch({ type: 'AVADUB_STOP' });
    await dispatch(late);
    await flush();
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    await dispatch({ type: 'AVADUB_START_TAB', tabId: TAB + 1, settings: DEFAULT_SETTINGS });
    await dispatch(late);
    await dispatch(subtitle('stale'));
    await dispatch({ ...subtitle('fresh'), tabId: TAB + 1 });
    const result = await dispatch({ type: 'AVADUB_EXPORT_SUBTITLES' });
    expect(result).toMatchObject({ subtitles: [{ id: 'fresh' }] });
    expect(toTab.filter(m => m.type === 'CONTENT_SHOW_SUBTITLE')).toHaveLength(1);
  });

  it('forwards playback controls only to the current session', async () => {
    const { dispatch, toTab } = await wakeWorker(stores);
    const control = { type: 'OFFSCREEN_VIDEO_CONTROL', action: 'play', tabId: TAB } as const;
    await dispatch(control);
    await dispatch({ ...control, tabId: TAB + 1 });
    await dispatch({ type: 'AVADUB_STOP' });
    await dispatch(control);
    expect(toTab.filter(m => m.type === 'CONTENT_VIDEO_CONTROL')).toHaveLength(1);
  });

  it('keeps a live engine on a transient send failure and clears a missing one', async () => {
    const { dispatch, toTab } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_GET_STATE' });
    const sync = {
      videoId: 'abc', currentTimeMs: 1000, paused: false, playbackRate: 1, event: 'timeupdate' as const,
    };
    chrome.runtime.sendMessage = vi.fn().mockRejectedValue(new Error('Channel closed'));
    await dispatch({ type: 'CONTENT_VIDEO_SYNC', sync }, TAB);
    await flush();
    expect(toTab).toHaveLength(0);
    chrome.runtime.getContexts = vi.fn().mockResolvedValue([]);
    await dispatch({ type: 'CONTENT_VIDEO_SYNC', sync }, TAB);
    await flush();
    expect(toTab).toEqual([{ type: 'CONTENT_CLEAR_SUBTITLE' }]);
  });

  it('does not show Starting if Stop arrived while the content script was loading', async () => {
    const { dispatch } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_GET_STATE' });
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const send = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
    chrome.tabs.sendMessage = send;
    const start = dispatch({ type: 'AVADUB_START_TAB', tabId: TAB, settings: DEFAULT_SETTINGS });
    await flush();
    expect(send).toHaveBeenCalledOnce();
    await dispatch({ type: 'AVADUB_STOP' });
    release();
    await start;
    expect(send).toHaveBeenLastCalledWith(TAB, { type: 'CONTENT_CLEAR_SUBTITLE' });
  });

  it('clears the previous overlay when a new tab starts without a separate Stop', async () => {
    const { dispatch } = await wakeWorker(stores);
    await dispatch({ type: 'AVADUB_GET_STATE' });
    const send = vi.fn().mockResolvedValue(undefined);
    chrome.tabs.sendMessage = send;
    await dispatch({ type: 'AVADUB_START_TAB', tabId: TAB + 1, settings: DEFAULT_SETTINGS });
    expect(send).toHaveBeenCalledWith(TAB, { type: 'CONTENT_CLEAR_SUBTITLE' });
    expect(send).not.toHaveBeenCalledWith(TAB + 1, { type: 'CONTENT_CLEAR_SUBTITLE' });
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

  it('blocks settings and capture until storage is restricted, but still allows stop and retry', async () => {
    let allowed = false;
    stores.local.avadub_settings_v1 = { speakerCount: '2' };
    const { dispatch, sent } = await wakeWorker(stores, true, undefined, async () => {
      if (!allowed) throw new Error('test-only storage details');
    });
    const update = { type: 'AVADUB_UPDATE_SETTINGS', settings: { dubVolume: 0.25 } } as const;
    const start = { type: 'AVADUB_START_TAB', tabId: TAB, settings: DEFAULT_SETTINGS } as const;
    const failure = await dispatch(update);
    expect(failure).toMatchObject({ ok: false });
    expect(JSON.stringify(failure)).not.toContain('test-only');
    expect(await dispatch(start)).toMatchObject({ ok: false });
    expect(await dispatch({ type: 'CONTENT_UPDATE_SETTING_PATCH', settings: { subtitleFontSize: 24 } }, TAB))
      .toEqual({ ok: false });
    expect(stores.local).toEqual({ avadub_settings_v1: { speakerCount: '2' } });
    expect(sent.some(m => m.type === 'OFFSCREEN_START_CAPTURE')).toBe(false);
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    chrome.tabs.sendMessage = vi.fn().mockRejectedValue(new Error('No listener'));
    expect(await dispatch({ type: 'AVADUB_STOP' })).toMatchObject({ ok: true });
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    expect(sent.some(m => m.type === 'OFFSCREEN_STOP_CAPTURE')).toBe(true);
    allowed = true;
    expect(await dispatch(start)).toMatchObject({ ok: true });
    expect(await dispatch(update)).toMatchObject({ ok: true, settings: { dubVolume: 0.25 } });
  });

  it('waits for one pending storage restriction and lets a stop cancel that start', async () => {
    let unlock!: () => void;
    const pending = new Promise<void>(resolve => { unlock = resolve; });
    const { dispatch, sent } = await wakeWorker(stores, true, undefined, () => pending);
    const start = dispatch({ type: 'AVADUB_START_TAB', tabId: TAB, settings: DEFAULT_SETTINGS });
    await flush();
    expect(stores.local).toEqual({});
    expect(chrome.storage.local.setAccessLevel).toHaveBeenCalledOnce();
    await dispatch({ type: 'AVADUB_STOP' });
    unlock();
    await start;
    expect(sent.some(m => m.type === 'OFFSCREEN_START_CAPTURE')).toBe(false);
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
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

  it('rejects invalid video payloads and blocks other tabs from exporting or editing', async () => {
    const { dispatch, sent } = await wakeWorker(stores);
    await dispatch(subtitle('private'));
    await flush();
    const other = TAB + 1;
    expect(await dispatch({ type: 'AVADUB_EXPORT_SUBTITLES' }, other)).toEqual({ ok: false });
    expect(await dispatch({ type: 'CONTENT_UPDATE_SETTING_PATCH', settings: { subtitleFontSize: 24 } }, other))
      .toEqual({ ok: false });
    const pack = {
      videoId: 'fixture', lang: 'en', glossary: [], title: 'Test',
      cues: [{ index: 0, text: 'Hi', startMs: 0, endMs: 1000 }],
    };
    for (const bad of [null, {}, { type: 'CONTENT_VIDEO_SYNC', sync: {} },
      { type: 'CONTENT_VIDEO_TRANSCRIPT', pack: { ...pack, cues: [null] } },
      { type: 'CONTENT_VIDEO_TRANSCRIPT', pack: { ...pack, cues: [{ ...pack.cues[0], endMs: -1 }] } },
    ]) await dispatch(bad as RuntimeMessage, TAB);
    for (const url of ['https://other.invalid', 'http://www.youtube.com/', 'ftp://youtube.com/',
      'https://www.youtube.com:8443/', 'https://example.org@www.youtube.com/']) {
      await dispatch({ type: 'CONTENT_VIDEO_TRANSCRIPT', pack }, TAB, url);
    }
    await dispatch({ type: 'CONTENT_VIDEO_TRANSCRIPT', pack }, TAB);
    await flush();
    expect(sent.filter(m => m.type === 'OFFSCREEN_VIDEO_TRANSCRIPT')).toHaveLength(1);
    expect(sent.some(m => m.type === 'OFFSCREEN_VIDEO_SYNC')).toBe(false);
    expect(sent.some(m => m.type === 'OFFSCREEN_UPDATE_SETTINGS')).toBe(false);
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
      constructor: 'not an allowed field',
      toString: 'not an allowed field',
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

  it('tries again when Chrome says that the tab is still being recorded', async () => {
    const { dispatch, sent } = await wakeWorker(stores);
    const closeDocument = vi.fn(async () => {});
    const createDocument = vi.fn(async () => {});
    const errors = ['Cannot capture a tab with an active stream.', undefined];
    Object.assign(chrome, { offscreen: { closeDocument, createDocument, Reason: {} } });
    chrome.tabCapture.getMediaStreamId = ((_options: unknown, reply: (id: string) => void) => {
      const message = errors.shift();
      Object.assign(chrome.runtime, { lastError: message && { message } });
      reply(message ? '' : 'second stream');
    }) as typeof chrome.tabCapture.getMediaStreamId;
    const answer = await dispatch({
      type: 'AVADUB_START_TAB',
      tabId: TAB,
      settings: DEFAULT_SETTINGS,
    });
    expect(answer).toMatchObject({ ok: true });
    expect(closeDocument).toHaveBeenCalledOnce();
    expect(sent.find(({ type }) => type === 'OFFSCREEN_START_CAPTURE')).toMatchObject({
      streamId: 'second stream',
    });
  });

  it('names the reason when the tab cannot be recorded, and does not try again', async () => {
    const { dispatch, sent } = await wakeWorker(stores);
    let calls = 0;
    chrome.tabCapture.getMediaStreamId = ((_options: unknown, reply: (id: string) => void) => {
      calls += 1;
      Object.assign(chrome.runtime, { lastError: { message: 'Chrome pages cannot be captured' } });
      reply('');
    }) as typeof chrome.tabCapture.getMediaStreamId;
    const answer = await dispatch({
      type: 'AVADUB_START_TAB',
      tabId: TAB,
      settings: DEFAULT_SETTINGS,
    });
    expect(answer).toEqual({ ok: false, error: 'Chrome pages cannot be captured' });
    expect(calls).toBe(1);
    expect(sent.some(({ type }) => type === 'OFFSCREEN_START_CAPTURE')).toBe(false);
  });

  /** What the pages ask, and what the engine gets for it. The type check wants every message. */
  type FromPages = Extract<RuntimeMessage['type'], `AVADUB_${string}`>;
  const settings = DEFAULT_SETTINGS;
  const voice = { voiceId: 'ava-parisa', targetLang: 'fa', rate: 1, volume: 1 } as const;
  const passedOn: {
    [T in FromPages]: [Omit<Extract<RuntimeMessage, { type: T }>, 'type'>, object | null];
  } = {
    AVADUB_GET_STATE: [{}, { type: 'OFFSCREEN_GET_STATE' }],
    AVADUB_START_TAB: [{ tabId: TAB, settings }, { type: 'OFFSCREEN_START_CAPTURE', tabId: TAB }],
    AVADUB_STOP: [{}, { type: 'OFFSCREEN_STOP_CAPTURE' }],
    AVADUB_UPDATE_SETTINGS: [
      { settings: { dubRate: 1.3 } },
      { type: 'OFFSCREEN_UPDATE_SETTINGS', settings: { dubRate: 1.3 } },
    ],
    AVADUB_PRELOAD_MODELS: [{ settings }, { type: 'OFFSCREEN_PRELOAD_MODELS' }],
    AVADUB_RUN_AUTO: [
      { allowLargeDownload: true },
      { type: 'OFFSCREEN_RUN_AUTO', allowLargeDownload: true },
    ],
    AVADUB_CHECK_MODEL_LINK: [{ link: 'a/b' }, { type: 'OFFSCREEN_CHECK_MODEL_LINK', link: 'a/b' }],
    AVADUB_COMPARE_MODELS: [
      { modelIds: ['m'] },
      { type: 'OFFSCREEN_COMPARE_MODELS', modelIds: ['m'], log: { lines: [] } },
    ],
    AVADUB_CANCEL_DOWNLOAD: [{}, { type: 'OFFSCREEN_CANCEL_DOWNLOAD' }],
    AVADUB_CLEAR_CACHE: [{}, { type: 'OFFSCREEN_CLEAR_CACHE' }],
    AVADUB_CLEAR_LOGS: [{}, { type: 'OFFSCREEN_CLEAR_LOGS' }],
    AVADUB_DELETE_MODEL: [{ modelId: 'm' }, { type: 'OFFSCREEN_DELETE_MODEL', modelId: 'm' }],
    AVADUB_INSPECT_STORAGE: [{}, { type: 'OFFSCREEN_INSPECT_STORAGE' }],
    AVADUB_DETECT_HARDWARE: [{}, { type: 'OFFSCREEN_DETECT_HARDWARE' }],
    AVADUB_PREVIEW_VOICE: [voice, { type: 'OFFSCREEN_PREVIEW_VOICE', ...voice }],
    AVADUB_EXPORT_SUBTITLES: [{}, null],
    AVADUB_MERGE_SPEAKERS: [
      { speakers: [1, 2] },
      { type: 'OFFSCREEN_MERGE_SPEAKERS', speakers: [1, 2] },
    ],
    AVADUB_RUN_DEMO: [{ settings }, { type: 'OFFSCREEN_RUN_DEMO' }],
  };

  it.each(Object.entries(passedOn))('answers %s and passes it on', async (type, [rest, toEngine]) => {
    stores.local[TRANSLATION_LOG_STORAGE_KEY] = { lines: [] };
    const { dispatch, sent } = await wakeWorker(stores);
    // A test and a comparison wait until no dub runs
    if (/AUTO|COMPARE/.test(type)) await dispatch({ type: 'AVADUB_STOP' });
    const answer = await dispatch({ type, ...rest } as RuntimeMessage);
    expect(answer).toMatchObject({ ok: true });
    if (toEngine) expect(sent).toContainEqual(expect.objectContaining(makeLoose(toEngine)));
    expect(await dispatch({ type, ...rest } as RuntimeMessage, TAB)).toEqual(
      type === 'AVADUB_EXPORT_SUBTITLES' ? answer : undefined
    );
  });
});
