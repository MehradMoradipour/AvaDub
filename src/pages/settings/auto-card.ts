/** The card below the setup list: tests this computer and says what Auto found and changed. */
import { findPreset } from '../../shared/models/presets';
import type { Setup } from '../../shared/settings';
import { getDownloadPercent } from '../../shared/status-text';
import type { AutoPhase, AutoResult, PipelineStage } from '../../shared/types';
import { describeStage } from '../common/live';
import { createButton, createText, element, hasChanged, run, showNote, text } from '../common/page';
import { isAutoRunning, store } from '../common/store';
import { byId, formatMemory, formatPercent, formatSize } from '../common/ui';

const STAGES: PipelineStage[] = ['asr', 'mt', 'tts'];

function formatNumber(value: number): string {
  return value.toLocaleString(store.settings.uiLanguage, {
    maximumFractionDigits: value < 10 ? 1 : 0,
  });
}

function describePhase(phase: AutoPhase, percent: number | null): string {
  const t = text();
  if (phase === 'checking') return t.autoChecking;
  if (phase === 'testing') return t.autoTesting;
  if (phase === 'downloading') {
    return percent === null
      ? t.autoLoading
      : t.autoDownloading.replace(
          '{percent}',
          formatPercent(percent / 100, store.settings.uiLanguage)
        );
  }
  return phase === 'error' ? t.autoFailed : t.autoUntested;
}

function describeComputer({ cores, memory, graphicsSpeed }: AutoResult['computer']): string {
  const t = text();
  const { uiLanguage } = store.settings;
  const parts = [t.autoCores.replace('{count}', formatNumber(cores))];
  if (memory) {
    parts.push(
      t.autoMemory
        .replace('{total}', formatMemory(memory.totalMB, uiLanguage))
        .replace('{free}', formatMemory(memory.freeMB, uiLanguage))
    );
  }
  parts.push(
    graphicsSpeed === null
      ? t.autoNoGraphics
      : t.autoGraphics.replace('{speed}', formatNumber(graphicsSpeed))
  );
  return parts.join(' · ');
}

function describeSpeed(work: number | null): string {
  const t = text();
  if (!work) return '–';
  return work < 1
    ? t.autoSpeed.replace('{factor}', formatNumber(1 / work))
    : t.autoSlow.replace('{work}', formatNumber(work));
}

function describeSetup(setup: Setup): string {
  const stages = STAGES.filter((stage) => stage !== 'tts' || setup.outputMode !== 'subtitles');
  return stages.map((stage) => `${text().stages[stage]}: ${describeStage(setup, stage)}`).join('\n');
}

function describeChanges({ before, after }: AutoResult): string {
  const t = text();
  const changes = STAGES.filter(
    // Without a voice, the chosen one does not matter
    (stage) => stage !== 'tts' || after.outputMode !== 'subtitles'
  )
    .map((stage) => ({
      step: t.stages[stage],
      before: describeStage(before, stage),
      after: describeStage(after, stage),
    }))
    .filter((change) => change.before !== change.after);
  const modes = [before.outputMode, after.outputMode].map((mode) => mode === 'subtitles');
  if (modes[0] !== modes[1]) {
    const name = (isOff: boolean) => (isOff ? t.voiceOff : t.voiceOn);
    changes.push({ step: t.voice, before: name(modes[0]), after: name(modes[1]) });
  }
  if (changes.length === 0) return t.autoSame;
  return changes
    .map((change) =>
      t.autoFromTo
        .replace('{step}', change.step)
        .replace('{before}', change.before)
        .replace('{after}', change.after)
    )
    .join('\n');
}

/** Starts the test. `before` is the setup to compare with, when the page has just changed it. */
export function startTest(allowLargeDownload = false, before?: Setup): void {
  if (store.state?.isRunning) {
    showNote(text().autoStopFirst);
    return;
  }
  void run({ type: 'AVADUB_RUN_AUTO', allowLargeDownload, before });
}

function renderResult(result: AutoResult | null): void {
  const list = byId('auto-result');
  list.hidden = !result;
  if (!result || !hasChanged(list, result)) return;
  const t = text();
  const { uiLanguage } = store.settings;
  const rows: Array<[string, string]> = [
    [t.autoComputer, describeComputer(result.computer)],
    [t.autoUses, `${result.reason[uiLanguage]}\n${describeSetup(result.after)}`],
    [t.autoSpeedTitle, describeSpeed(result.workPerSpeechSecond)],
    [t.autoChange, describeChanges(result)],
  ];
  list.replaceChildren(
    ...rows.map(([name, detail]) => {
      const row = element('div', 'row');
      row.append(createText(name, detail));
      return row;
    })
  );

  const next = element('div', 'row next');
  next.append(createText(t.autoNext, result.nextStep[uiLanguage]));
  if (result.upgrade) {
    const size = formatSize(result.upgrade.downloadMB * 1e6, uiLanguage);
    next.append(
      createButton(t.downloadSize.replace('{size}', size), 'primary', () => startTest(true))
    );
  }
  list.append(next);
}

export function renderAutoCard(): void {
  const { settings, state } = store;
  const t = text();
  const { phase, result } = state?.auto ?? { phase: 'idle', result: null };
  const isRunning = isAutoRunning();
  const percent = state && isRunning ? getDownloadPercent(state.models) : null;
  const isAnswered = Boolean(result) && !isRunning && phase !== 'error';

  byId('auto-card').hidden = !settings.autoMode && !isRunning;
  byId('auto-title').textContent =
    isAnswered && result
      ? t.autoChose.replace('{name}', findPreset(result.presetId).name[settings.uiLanguage])
      : describePhase(phase, percent);
  byId('auto-detail').textContent = state?.isRunning
    ? t.autoStopFirst
    : isRunning
      ? t.autoWait
      : isAnswered && result
        ? t.autoTested.replace(
            '{time}',
            new Date(result.testedAt).toLocaleString(settings.uiLanguage, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })
          )
        : t.autoHint;

  const start = byId<HTMLButtonElement>('auto-start');
  start.hidden = isRunning;
  start.disabled = Boolean(state?.isRunning || state?.isDownloading);
  start.textContent = isAnswered ? t.autoAgain : phase === 'error' ? t.tryAgain : t.autoStart;
  start.classList.toggle('primary', !isAnswered);
  byId('auto-cancel').hidden = !isRunning;

  // Without a percentage, the bar moves to show that the test is still going on
  const progress = byId<HTMLProgressElement>('auto-progress');
  progress.hidden = !isRunning;
  if (percent === null) progress.removeAttribute('value');
  else progress.value = percent;

  renderResult(isAnswered ? result : null);
}

export function bindAutoCard(): void {
  byId('auto-start').addEventListener('click', () => startTest());
  byId('auto-cancel').addEventListener('click', () => void run({ type: 'AVADUB_CANCEL_DOWNLOAD' }));
}
