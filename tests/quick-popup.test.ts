import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isYouTubeUrl } from '../src/shared/captions/transcript';
import { getTranslations } from '../src/shared/i18n';
import { NO_COMPARISON } from '../src/shared/logs/translation-log';
import type { RuntimeMessage } from '../src/shared/messages';
import { findModelOption } from '../src/shared/models/find-model';
import { NLLB_MODEL_ID } from '../src/shared/models/model-ids';
import { getMissingModels } from '../src/shared/models/model-needs';
import { SPEAKER_MODEL_OPTION } from '../src/shared/models/voice-models';
import { type AvaDubSettings, DEFAULT_SETTINGS } from '../src/shared/settings';
import { describeStatus, STATUS_DETAIL } from '../src/shared/status-text';
import type { ExtensionStateSnapshot, SpeakerInfo } from '../src/shared/types';

const t = getTranslations('en');
const approxMB = (id: string) => findModelOption(id)?.approxMB ?? 0;

function createState(patch: Partial<ExtensionStateSnapshot>): ExtensionStateSnapshot {
  const model = { modelId: '', status: 'idle' as const, progress: 0 };
  return {
    isRunning: true,
    isDownloading: false,
    activeTabId: 1,
    status: 'listening',
    statusDetail: '',
    lastError: null,
    hardware: null,
    storage: null,
    models: {
      asr: { ...model, stage: 'asr' },
      mt: { ...model, stage: 'mt' },
      tts: { ...model, stage: 'tts' },
    },
    recentSubtitles: [],
    auto: { phase: 'idle', result: null },
    comparison: NO_COMPARISON,
    isMemoryLow: false,
    logs: [],
    telemetry: {
      step: 'hearing',
      heardText: '',
      translatedText: '',
      lastAsrMs: 0,
      lastMtMs: 0,
      lastTtsMs: 0,
      modelsMemoryState: 'warm-ram',
    },
    audioLevel: 0,
    ...patch,
  };
}

describe('Toolbar popup', () => {
  it('counts only what the video needs and what is not there yet', () => {
    const { asrModelId, ttsModelId } = DEFAULT_SETTINGS;
    const missingMB = (patch: Partial<AvaDubSettings>, needsListening = false) =>
      getMissingModels({ ...DEFAULT_SETTINGS, ...patch }, null, needsListening).missingMB;

    expect(missingMB({})).toBe(approxMB(ttsModelId));
    expect(missingMB({}, true)).toBe(approxMB(ttsModelId) + approxMB(asrModelId));
    // The small translator is part of the extension, other languages need one more model
    expect(missingMB({ outputMode: 'subtitles' })).toBe(0);
    expect(missingMB({ outputMode: 'subtitles', sourceLang: 'de' })).toBe(
      approxMB('firefox-de-en')
    );
    expect(missingMB({ outputMode: 'subtitles', mtModelId: NLLB_MODEL_ID })).toBe(
      approxMB(NLLB_MODEL_ID)
    );
  });

  it('counts only the speaker model when each person gets a voice of the same download', () => {
    const settings: AvaDubSettings = { ...DEFAULT_SETTINGS, autoGenderVoice: true };
    const { missingMB } = getMissingModels(DEFAULT_SETTINGS, null, false);
    const withSpeakers = missingMB + SPEAKER_MODEL_OPTION.approxMB;
    expect(getMissingModels(settings, null, false).missingMB).toBe(withSpeakers);
    const withGanji = { ...settings, maleVoiceId: 'fa_IR-ganji-medium' };
    expect(getMissingModels(withGanji, null, false).missingMB).toBe(
      withSpeakers + approxMB(withGanji.maleVoiceId)
    );
    expect(getMissingModels({ ...settings, ttsProvider: 'azure' }, null, false).missingMB).toBe(0);
  });

  it('knows which pages can have captions', () => {
    expect(isYouTubeUrl('https://www.youtube.com/watch?v=abc')).toBe(true);
    expect(isYouTubeUrl('https://m.youtube.com/watch?v=abc')).toBe(true);
    expect(isYouTubeUrl('https://youtube.com:443/watch?v=abc')).toBe(true);
    expect(isYouTubeUrl('https://youtube.com.example.org/')).toBe(false);
    expect(isYouTubeUrl('http://www.youtube.com/watch?v=abc')).toBe(false);
    expect(isYouTubeUrl('https://example.com/?next=youtube.com')).toBe(false);
    expect(isYouTubeUrl('https://notyoutube.com/')).toBe(false);
    expect(isYouTubeUrl(undefined)).toBe(false);
  });

  it('describes what the app does in one plain sentence', () => {
    const { quick } = t;
    const describe_ = (patch: Partial<ExtensionStateSnapshot>) =>
      describeStatus(createState(patch), t);

    expect(describeStatus(null, t)).toBe(quick.loading);
    expect(describe_({ isRunning: false, status: 'idle' })).toBe(quick.ready);
    expect(describe_({ status: 'starting', statusDetail: 'Connecting tab audio...' })).toBe(
      quick.loading
    );
    expect(describe_({ status: 'processing', statusDetail: STATUS_DETAIL.noCaptions })).toBe(
      quick.noCaptions
    );
    expect(describe_({ status: 'processing', statusDetail: STATUS_DETAIL.preparing })).toBe(
      quick.preparing
    );
    expect(describe_({ statusDetail: STATUS_DETAIL.paused })).toBe(quick.paused);
    expect(describe_({ statusDetail: 'Buffered +12s' })).toBe(quick.running);
    expect(describe_({})).toBe(quick.listening);
  });

  it('shows the download progress as a percentage', () => {
    const state = createState({ isRunning: false, isDownloading: true });
    state.models.mt = { stage: 'mt', modelId: 'x', status: 'downloading', progress: 41.6 };
    expect(describeStatus(state, t)).toContain('42%');
    expect(describeStatus(state, getTranslations('fa'), 'fa')).toContain('۴۲٪');
  });

  it('has a text for every popup label in both languages', () => {
    const fa = getTranslations('fa').quick;
    expect(Object.keys(fa).sort()).toEqual(Object.keys(t.quick).sort());
    expect(fa.downloading).toContain('{percent}');
    expect(fa.firstDownload).toContain('{size}');
  });
});

describe('People in the video', () => {
  const sent: RuntimeMessage[] = [];

  async function openPopup(speakers: SpeakerInfo[], settings: Partial<AvaDubSettings> = {}) {
    const state = createState({});
    state.telemetry.speakers = speakers;
    const answer = {
      ok: true,
      state,
      settings: { ...DEFAULT_SETTINGS, uiLanguage: 'en', autoGenderVoice: true, ...settings },
    };
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    vi.stubGlobal('chrome', {
      runtime: {
        getManifest: () => ({ version: '0.3.0' }),
        onMessage: { addListener: vi.fn() },
        openOptionsPage: vi.fn(),
        sendMessage: async (message: RuntimeMessage) => {
          sent.push(message);
          return answer;
        },
      },
      tabs: { query: async () => [{ id: 1, url: 'https://www.youtube.com/watch?v=abc' }] },
      storage: {
        local: { get: async () => ({}), set: async () => {} },
        onChanged: { addListener: vi.fn() },
      },
    });
    const html = fs.readFileSync('src/pages/popup/quick.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'));
    vi.resetModules();
    await import('../src/pages/popup/quick');
    await vi.waitFor(() => expect(document.getElementById('toggle')?.textContent).toBe('Stop'));
    return (id: string) => document.getElementById(id) as HTMLElement;
  }

  afterEach(() => {
    sent.length = 0;
    vi.unstubAllGlobals();
  });

  it('joins two people that are the same person', async () => {
    const byId = await openPopup([
      { id: 1, isSpeaking: false },
      { id: 4, isSpeaking: true },
    ]);
    expect(byId('speaking-now').textContent).toBe('Speaking now: person 2');
    const select = byId('same-person') as HTMLSelectElement;
    expect([...select.options].map(({ text }) => text)).toEqual(['Choose', '1 and 2']);
    select.value = '1 4';
    select.dispatchEvent(new Event('change'));
    expect(sent).toContainEqual({ type: 'AVADUB_MERGE_SPEAKERS', speakers: [1, 4] });
    await vi.waitFor(() => expect(select.value).toBe(''));
  });

  it('shows only what the person can use now', async () => {
    let byId = await openPopup([{ id: 1, isSpeaking: true }]);
    expect(byId('speakers').hidden).toBe(false);
    expect(byId('same-person-row').hidden).toBe(true);
    byId = await openPopup([], { autoGenderVoice: false });
    expect(byId('speakers').hidden).toBe(true);
  });
});
