import { describe, expect, it } from 'vitest';
import { getTranslations } from '../src/shared/i18n';
import { getMissingModels } from '../src/shared/model-needs';
import { describeStatus, STATUS_DETAIL } from '../src/shared/status-text';
import { findModelOption } from '../src/shared/tiers';
import { isYouTubeUrl } from '../src/shared/transcript';
import { DEFAULT_SETTINGS, type ExtensionStateSnapshot } from '../src/shared/types';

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
  it('counts the listening model only when the video needs it', () => {
    const { asrModelId, mtModelId, ttsModelId } = DEFAULT_SETTINGS;
    const withCaptions = approxMB(mtModelId) + approxMB(ttsModelId);
    expect(getMissingModels(DEFAULT_SETTINGS, null, false).missingMB).toBe(withCaptions);
    expect(getMissingModels(DEFAULT_SETTINGS, null).missingMB).toBe(
      withCaptions + approxMB(asrModelId)
    );
    expect(
      getMissingModels({ ...DEFAULT_SETTINGS, outputMode: 'subtitles' }, null, false).missingMB
    ).toBe(approxMB(mtModelId));
  });

  it('knows which pages can have captions', () => {
    expect(isYouTubeUrl('https://www.youtube.com/watch?v=abc')).toBe(true);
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
