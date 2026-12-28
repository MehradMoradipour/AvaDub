/** The card below the setup list: tests this computer and says what Auto chose and why. */
import { findPreset } from '../shared/presets';
import { getDownloadPercent } from '../shared/status-text';
import type { AutoPhase, AutoResult } from '../shared/types';
import { createButton, createText, hasChanged, run, text } from './page';
import { isAutoRunning, store } from './store';
import { byId, formatPercent, formatSize } from './ui';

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

function describeResult({ reason, workPerSpeechSecond }: AutoResult): string {
  const { uiLanguage } = store.settings;
  if (!workPerSpeechSecond || workPerSpeechSecond >= 1) return reason[uiLanguage];
  const factor = 1 / workPerSpeechSecond;
  const speed = factor.toLocaleString(uiLanguage, { maximumFractionDigits: factor < 10 ? 1 : 0 });
  return `${reason[uiLanguage]} ${text().autoSpeed.replace('{factor}', speed)}`;
}

function startTest(allowLargeDownload: boolean): void {
  void run({ type: 'AVADUB_RUN_AUTO', allowLargeDownload });
}

export function renderAutoCard(): void {
  const { settings, state } = store;
  const t = text();
  const { phase, result } = state?.auto ?? { phase: 'idle', result: null };
  const isRunning = isAutoRunning();
  const percent = state && isRunning ? getDownloadPercent(state.models) : null;

  byId('auto-card').hidden = !settings.autoMode && !isRunning;
  byId('auto-title').textContent = result
    ? t.autoChose.replace('{name}', findPreset(result.presetId).name[settings.uiLanguage])
    : describePhase(phase, percent);
  byId('auto-detail').textContent = result
    ? describeResult(result)
    : state?.isRunning
      ? t.autoStopFirst
      : isRunning
        ? ''
        : t.autoHint;

  const start = byId<HTMLButtonElement>('auto-start');
  start.hidden = isRunning;
  start.disabled = Boolean(state?.isRunning || state?.isDownloading);
  start.textContent = result ? t.autoAgain : phase === 'error' ? t.tryAgain : t.autoStart;
  start.classList.toggle('primary', !result);
  byId('auto-cancel').hidden = !isRunning;
  const progress = byId<HTMLProgressElement>('auto-progress');
  progress.hidden = percent === null;
  progress.value = percent ?? 0;

  const upgrade = result?.upgrade ?? null;
  const offer = byId('auto-upgrade');
  offer.hidden = !upgrade;
  if (!upgrade || !hasChanged(offer, upgrade)) return;
  const size = formatSize(upgrade.downloadMB * 1e6, settings.uiLanguage);
  offer.replaceChildren(
    createText(
      findPreset(upgrade.presetId).name[settings.uiLanguage],
      upgrade.reason[settings.uiLanguage]
    ),
    createButton(t.downloadSize.replace('{size}', size), 'primary', () => startTest(true))
  );
}

export function bindAutoCard(): void {
  byId('auto-start').addEventListener('click', () => startTest(false));
  byId('auto-cancel').addEventListener('click', () => void run({ type: 'AVADUB_CANCEL_DOWNLOAD' }));
}
