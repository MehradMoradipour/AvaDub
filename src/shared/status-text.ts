import type { Translations } from './i18n';
import type { UiLanguage } from './settings';
import type { ExtensionStateSnapshot } from './types';

/** Detail texts the engine sends with its status. The popup turns them into plain sentences. */
export const STATUS_DETAIL = {
  checkingCaptions: 'Checking for video transcript...',
  noCaptions: 'This video has no captions. Loading the listening model...',
  preparing: 'Preparing first 30s of Persian dub...',
  paused: 'Paused',
} as const;

type StatusState = Pick<
  ExtensionStateSnapshot,
  'isRunning' | 'isDownloading' | 'status' | 'statusDetail' | 'telemetry' | 'models'
>;

/** Average progress of the models that are loading now, or null when none reports one. */
export function getDownloadPercent(models: ExtensionStateSnapshot['models']): number | null {
  const active = Object.values(models).filter((model) => model.status === 'downloading');
  if (active.length === 0) return null;
  const sum = active.reduce((total, model) => total + model.progress, 0);
  return Math.max(0, Math.min(100, Math.round(sum / active.length)));
}

/** One short sentence that says what the app does right now. */
export function describeStatus(
  state: StatusState | null,
  t: Translations,
  locale: UiLanguage = 'en'
): string {
  const text = t.quick;
  if (!state) return text.loading;

  if (state.isDownloading) {
    const percent = getDownloadPercent(state.models);
    return percent === null
      ? text.loading
      : text.downloading.replace('{percent}', percent.toLocaleString(locale));
  }
  if (!state.isRunning) return text.ready;

  const { status, statusDetail } = state;
  if (status === 'starting' || status === 'downloading') return text.loading;
  if (statusDetail === STATUS_DETAIL.checkingCaptions) return text.checkingCaptions;
  if (statusDetail === STATUS_DETAIL.noCaptions) return text.noCaptions;
  if (statusDetail === STATUS_DETAIL.paused) return text.paused;
  if (status === 'processing' && statusDetail.startsWith('Preparing')) return text.preparing;
  if (status === 'listening' && state.telemetry.step === 'hearing' && !statusDetail) {
    return text.listening;
  }
  return text.running;
}
