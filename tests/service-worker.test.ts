import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_LOG_STORAGE_KEY } from '../src/shared/session-log';
import type { RuntimeMessage } from '../src/shared/types';

type Listener = (
  message: RuntimeMessage,
  sender: { tab?: { id: number } },
  sendResponse: (response?: unknown) => void
) => boolean;

const TAB = 7;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function createStorageArea(data: Record<string, unknown>) {
  return {
    data,
    get: vi.fn(async (key: string) => ({ [key]: data[key] })),
    set: vi.fn(async (values: Record<string, unknown>) => void Object.assign(data, values)),
  };
}

/** Loads a fresh worker, as the browser does after it stopped the last one. */
async function wakeWorker(stores: { local: object; session: object }, running = true) {
  let listener: Listener | undefined;
  const sent: RuntimeMessage[] = [];
  const toTab: RuntimeMessage[] = [];
  vi.stubGlobal('chrome', {
    storage: {
      local: createStorageArea(stores.local as Record<string, unknown>),
      session: createStorageArea(stores.session as Record<string, unknown>),
    },
    runtime: {
      ContextType: { OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT' },
      getURL: (path: string) => path,
      getContexts: async () => (running ? [{}] : []),
      onMessage: { addListener: (fn: Listener) => (listener = fn) },
      sendMessage: async (message: RuntimeMessage) => {
        sent.push(message);
        return message.type === 'OFFSCREEN_GET_STATE'
          ? { ok: true, state: { isRunning: true, activeTabId: TAB, status: 'listening' } }
          : { ok: true };
      },
    },
    tabs: {
      onRemoved: { addListener: vi.fn() },
      sendMessage: async (_tab: number, message: RuntimeMessage) => void toTab.push(message),
    },
    scripting: { executeScript: vi.fn() },
    action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() },
  });
  vi.resetModules();
  await import('../src/background/service-worker');
  const dispatch = (message: RuntimeMessage, tabId?: number) =>
    new Promise<unknown>((resolve) => {
      const waits = listener!(message, tabId ? { tab: { id: tabId } } : {}, resolve);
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
    stores.local.avadub_auto_result_v1 = { presetId: 'light' };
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
      autoMode: false,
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
  });
});
