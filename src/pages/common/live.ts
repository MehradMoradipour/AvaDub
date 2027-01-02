/** What the dub does right now. The popup and the Activity pane show the same parts. */
import { exportSubtitlesToSrt, exportSubtitlesToVtt } from '../../shared/captions/subtitles-export';
import { getTranslations, type Translations } from '../../shared/i18n';
import type { LanguageCode } from '../../shared/languages';
import { findModelOption } from '../../shared/models/find-model';
import { isRtlLanguage } from '../../shared/persian/persian';
import type { Setup } from '../../shared/settings';
import type { LiveStep, PipelineStage, SubtitlePayload } from '../../shared/types';
import { element, getLabel, hasChanged, showNote } from './page';
import { send, store } from './store';
import { byId, formatMemory } from './ui';

const STEPS = ['hear', 'text', 'translate', 'speak'] as const;
/** Which of the four steps the engine works on. */
const STEP_NUMBERS: Record<LiveStep, number> = {
  idle: 0,
  downloading: 0,
  'loading-cache': 0,
  error: 0,
  hearing: 1,
  transcribing: 2,
  translating: 3,
  speaking: 4,
};

function translations(): Translations {
  return getTranslations(store.settings.uiLanguage);
}

export function formatTime(ms: number | undefined): string {
  if (!ms) return '–';
  return new Intl.NumberFormat(store.settings.uiLanguage, {
    style: 'unit',
    unit: 'second',
    maximumFractionDigits: 2,
  }).format(ms / 1000);
}

/** The model of a step, or the online service that does its work. */
export function describeStage(setup: Setup, stage: PipelineStage): string {
  const provider = setup[`${stage}Provider`];
  if (provider !== 'local') return translations().settings.providers[provider];
  const option = findModelOption(setup[`${stage}ModelId`]);
  // "Whisper Base · Balanced" is short enough without its comment
  return option ? getLabel(option).split(' · ')[0] : setup[`${stage}ModelId`];
}

/** The running dub reads the captions of the video, so no model listens. */
function usesCaptions(): boolean {
  const { state } = store;
  return Boolean(state?.isRunning) && state?.models.asr.modelId === 'youtube-srt';
}

/** The models of a running dub, which can differ from the settings when memory is low. */
function describeEngines(): string {
  const { settings, state } = store;
  const running = state?.isRunning ? state.models.mt.modelId : '';
  const mtModelId = findModelOption(running) ? running : settings.mtModelId;
  const stages: PipelineStage[] = ['asr', 'mt'];
  if (settings.outputMode !== 'subtitles') stages.push('tts');
  return stages
    .map((stage) =>
      stage === 'asr' && usesCaptions()
        ? translations().live.stepCaptions
        : describeStage({ ...settings, mtModelId }, stage)
    )
    .join(' · ');
}

export function createLine(line: {
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
}): HTMLElement {
  const row = element('div', 'row line');
  const add = (tag: string, content: string, language: string) => {
    if (!content) return;
    const el = element(tag, '', content);
    el.dir = isRtlLanguage(language as LanguageCode) ? 'rtl' : 'ltr';
    row.append(el);
  };
  add('span', line.translatedText, line.targetLang);
  add('small', line.sourceText, line.sourceLang);
  return row;
}

function renderSteps(): void {
  const { settings, state } = store;
  const { live } = translations();
  const telemetry = state?.telemetry;
  const isRunning = Boolean(state?.isRunning);
  const current = isRunning ? STEP_NUMBERS[telemetry?.step ?? 'idle'] : 0;
  const values = {
    hear: isRunning ? (usesCaptions() ? live.stepCaptions : live.stepLive) : '–',
    text: usesCaptions() ? live.stepOff : formatTime(telemetry?.lastAsrMs),
    translate: formatTime(telemetry?.lastMtMs),
    speak: settings.enableDubbing ? formatTime(telemetry?.lastTtsMs) : live.stepOff,
  };

  const list = byId('steps');
  if (hasChanged(list, 'steps')) {
    list.replaceChildren(
      ...STEPS.map((step) => {
        const item = element('li');
        item.append(element('span', '', live.steps[step]), element('small', 'value'));
        return item;
      })
    );
  }
  STEPS.forEach((step, index) => {
    const item = list.children[index] as HTMLElement;
    item.dataset.state =
      values[step] === live.stepOff
        ? 'off'
        : current === index + 1
          ? 'active'
          : current > index + 1
            ? 'done'
            : '';
    (item.lastElementChild as HTMLElement).textContent = values[step];
  });
}

function getFacts(): Array<[label: string, value: string]> {
  const { settings, state, memory } = store;
  const { live } = translations();
  const { uiLanguage } = settings;
  const { telemetry, hardware, apiUsage } = state ?? {};
  const format = (value: number) => value.toLocaleString(uiLanguage);
  const total =
    (telemetry?.lastAsrMs ?? 0) + (telemetry?.lastMtMs ?? 0) + (telemetry?.lastTtsMs ?? 0);
  return [
    [live.engines, describeEngines()],
    [live.total, formatTime(total)],
    [
      live.graphics,
      hardware ? (hardware.hasWebGPU ? live.graphicsYes : live.graphicsNo) : '–',
    ],
    [live.cores, hardware ? format(hardware.hardwareConcurrency) : '–'],
    [
      live.memory,
      memory
        ? live.memoryFree
            .replace('{free}', formatMemory(memory.freeMB, uiLanguage))
            .replace('{total}', formatMemory(memory.totalMB, uiLanguage))
        : '–',
    ],
    [live.memoryState, live.memoryStates[telemetry?.modelsMemoryState ?? 'unloaded']],
    [
      live.requests,
      live.requestCount
        .replace('{session}', format(apiUsage?.requestsSession ?? 0))
        .replace('{minute}', format(apiUsage?.requestsLastMin ?? 0)),
    ],
  ];
}

function renderRecentLines(lines: SubtitlePayload[]): void {
  const list = byId('recent');
  if (!hasChanged(list, lines.map(({ id }) => id))) return;
  const empty = element('div', 'row value', translations().live.recentEmpty);
  list.replaceChildren(...(lines.length > 0 ? lines.map(createLine) : [empty]));
}

export function renderSoundLevel(): void {
  const { state } = store;
  const level = state?.isRunning ? Math.min(1, state.audioLevel) : 0;
  byId('sound-level').style.setProperty('--level', level.toFixed(2));
}

export function renderLive(): void {
  const { settings, state } = store;
  const { live } = translations();
  const { heardText = '', translatedText = '' } = state?.telemetry ?? {};

  renderSoundLevel();
  renderSteps();

  const last = byId('last-line');
  const isEmpty = !heardText && !translatedText;
  if (hasChanged(last, heardText, translatedText)) {
    last.replaceChildren(
      isEmpty
        ? element('div', 'row value', live.waiting)
        : createLine({ ...settings, sourceText: heardText, translatedText })
    );
  }

  byId('memory-low').hidden = !state?.isMemoryLow;
  const facts = getFacts();
  const list = byId('facts');
  if (hasChanged(list, facts)) {
    list.replaceChildren(
      ...facts.map(([label, value]) => {
        const row = element('div', 'row');
        row.append(element('span', 'text', label), element('span', 'value', value));
        return row;
      })
    );
  }
  renderRecentLines(state?.recentSubtitles ?? []);
}

export function saveFile(content: string, type: string, name: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function getToday(): string {
  return new Date().toISOString().slice(0, 10);
}

async function exportSubtitles(format: 'srt' | 'vtt'): Promise<void> {
  const res = await send<{ subtitles?: SubtitlePayload[] }>({ type: 'AVADUB_EXPORT_SUBTITLES' });
  const lines = res?.subtitles?.length ? res.subtitles : (store.state?.recentSubtitles ?? []);
  if (lines.length === 0) {
    showNote(translations().live.exportEmpty);
    return;
  }
  const write = format === 'srt' ? exportSubtitlesToSrt : exportSubtitlesToVtt;
  const type = format === 'srt' ? 'text/plain' : 'text/vtt';
  saveFile(
    write(lines, store.settings.showSourceSubtitle),
    `${type};charset=utf-8`,
    `avadub-subtitles-${getToday()}.${format}`
  );
}

export function bindLive(): void {
  byId('export-srt').addEventListener('click', () => void exportSubtitles('srt'));
  byId('export-vtt').addEventListener('click', () => void exportSubtitles('vtt'));
}
