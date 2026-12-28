import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_LOG_STORAGE_KEY } from '../src/shared/session-log';
import { DEFAULT_SETTINGS } from '../src/shared/types';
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
    tier: 'balanced' as const,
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

  it('leaves messages without an answer unanswered', async () => {
    const { dispatch } = await wakeWorker(stores, false);
    await expect(dispatch(subtitle('a'))).resolves.toBeUndefined();
  });
});
