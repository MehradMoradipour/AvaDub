import { getTranslations } from '../../shared/i18n';
import { findModelOption } from '../../shared/models/find-model';
import { getMissingModels } from '../../shared/models/model-needs';
import { describeStatus, getDownloadPercent } from '../../shared/status-text';
import {
  confirmDelete,
  createButton,
  element,
  getLabel,
  hasChanged,
  onClick,
  run,
  showNote,
  text,
} from '../common/page';
import { isAutoRunning, store } from '../common/store';
import { byId, formatSize } from '../common/ui';
import { deleteModel, getProvider, STAGES } from './model-choice';

export function renderDownload(): void {
  const { settings, state } = store;
  const t = text();
  const { missingCount, missingMB } = getMissingModels(
    settings,
    state?.storage,
    true,
    state?.hardware
  );
  const isLoading = Boolean(state?.isDownloading);
  const hasFailed = STAGES.some((stage) => state?.models[stage].status === 'error');
  const usesLocal = STAGES.some((stage) => getProvider(stage) === 'local');

  // The Auto card and the comparison show their own progress
  byId('download-section').hidden = isAutoRunning() || state?.comparison?.phase === 'running';

  const start = byId('download-start');
  start.hidden = isLoading || missingCount === 0;
  start.textContent = hasFailed ? t.tryAgain : t.downloadStart;
  byId('download-cancel').hidden = !isLoading;
  byId('download-hint').hidden = isLoading || missingCount === 0;

  const progress = byId<HTMLProgressElement>('download-progress');
  progress.hidden = !isLoading;
  progress.value = state ? (getDownloadPercent(state.models) ?? 0) : 0;

  const size = formatSize(missingMB * 1e6, settings.uiLanguage);
  byId('download-text').textContent = isLoading
    ? describeStatus(state, getTranslations(settings.uiLanguage), settings.uiLanguage)
    : missingCount > 0
      ? `${hasFailed ? `${t.downloadFailed} ` : ''}${t.downloadMissing.replace('{size}', size)}`
      : usesLocal
        ? t.downloadReady
        : t.downloadNone;
}

export function renderInstalled(): void {
  const { settings, state } = store;
  const t = text();
  const models = Object.values(state?.storage?.models ?? {}).filter(
    ({ cached, bytes }) => cached && bytes > 0
  );
  const list = byId('installed');
  byId('delete-all').hidden = models.length === 0;

  if (!hasChanged(list, models)) return;
  list.replaceChildren(
    ...models.map(({ modelId, bytes }) => {
      const option = findModelOption(modelId);
      const name = option ? getLabel(option) : modelId;
      const row = element('div', 'row');
      const remove = createButton(t.delete, 'destructive', () => void deleteModel(modelId));
      remove.setAttribute('aria-label', `${t.delete} ${name}`);
      const size = element('span', 'value', formatSize(bytes, settings.uiLanguage));
      row.append(element('span', 'text', name), size, remove);
      return row;
    })
  );
  const total = element('div', 'row');
  if (models.length > 0) {
    const sum = formatSize(state?.storage?.totalCachedBytes ?? 0, settings.uiLanguage);
    total.append(element('strong', 'text', t.total), element('span', 'value', sum));
  } else {
    total.append(element('span', 'text value', t.storageEmpty));
  }
  list.append(total);
}

export function bindDownloads(): void {
  onClick('download-start', () => run({ type: 'AVADUB_PRELOAD_MODELS', settings: store.settings }));
  onClick('download-cancel', async () => {
    if (await run({ type: 'AVADUB_CANCEL_DOWNLOAD' })) showNote(text().cancelled);
  });
  onClick('delete-all', async () => {
    if (!(await confirmDelete(text().deleteAllTitle))) return;
    if (await run({ type: 'AVADUB_CLEAR_CACHE' })) showNote(text().allDeleted);
  });
}
