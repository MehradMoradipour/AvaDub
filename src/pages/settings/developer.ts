/** Developer mode in the Activity pane: the translation log and the model comparison. */
import { TRANSLATION_LOG_STORAGE_KEY } from '../../shared/logs/translation-log';
import { isModelInstalled, lacksGraphicsCard } from '../../shared/models/model-needs';
import type { SelectableModelOption } from '../../shared/models/model-option';
import { createText, element, getLabel, hasChanged, run, showNote, text } from '../common/page';
import { redraw, save, store } from '../common/store';
import { byId, formatSize } from '../common/ui';

let hasLog = false;
/** Models the person ticked or cleared. The others follow what is installed. */
const picked = new Map<string, boolean>();

function isInstalled({ id }: SelectableModelOption): boolean {
  return isModelInstalled(id, store.state?.storage);
}

function canRun({ id }: SelectableModelOption): boolean {
  return !lacksGraphicsCard(id, store.state?.hardware);
}

function getPickedIds(options: SelectableModelOption[]): string[] {
  return options
    .filter((option) => canRun(option) && (picked.get(option.id) ?? isInstalled(option)))
    .map(({ id }) => id);
}

export function renderDeveloper(options: SelectableModelOption[]): void {
  const { settings, state } = store;
  const t = text();
  byId<HTMLInputElement>('developer-mode').checked = settings.developerMode;
  byId('comparison').hidden = !settings.developerMode;

  const pickedIds = getPickedIds(options);
  const list = byId('compare-models');
  if (hasChanged(list, options, options.map(isInstalled), options.map(canRun))) {
    list.replaceChildren(
      ...options.map((option) => {
        const row = element('label', 'row choice');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.setAttribute('role', 'switch');
        input.value = option.id;
        input.addEventListener('change', () => {
          picked.set(option.id, input.checked);
          redraw();
        });
        const size = formatSize(option.approxMB * 1e6, settings.uiLanguage);
        const note = !canRun(option)
          ? t.needsGraphicsCard
          : isInstalled(option)
            ? t.installed
            : t.toDownload.replace('{size}', size);
        input.disabled = !canRun(option);
        row.append(createText(getLabel(option), note), input);
        return row;
      })
    );
  }
  for (const input of list.querySelectorAll('input')) input.checked = pickedIds.includes(input.value);

  const { phase, done, total } = state?.comparison ?? { phase: 'idle', done: 0, total: 0 };
  const isRunning = phase === 'running';
  const isBusy = Boolean(state?.isRunning || state?.isDownloading);
  const start = byId<HTMLButtonElement>('compare-start');
  start.hidden = isRunning;
  start.disabled = !hasLog || isBusy || pickedIds.length === 0;
  byId('compare-cancel').hidden = !isRunning;
  const progress = byId<HTMLProgressElement>('compare-progress');
  progress.hidden = !isRunning;
  progress.value = total > 0 ? (done / total) * 100 : 0;
  byId('compare-text').textContent = isRunning
    ? t.compareRunning
        .replace('{done}', done.toLocaleString(settings.uiLanguage))
        .replace('{total}', total.toLocaleString(settings.uiLanguage))
    : !hasLog
      ? t.compareNoLog
      : phase === 'done'
        ? t.compareDone
        : phase === 'error'
          ? t.compareFailed
          : t.compareReady;
}

/** The log file needs access to the download folder, which only a click can ask for. */
async function switchDeveloperMode(isOn: boolean): Promise<void> {
  if (!isOn || (await chrome.permissions.request({ permissions: ['downloads'] }))) {
    save({ developerMode: isOn });
  } else {
    showNote(text().developerRefused);
    redraw();
  }
}

export async function bindDeveloper(getOptions: () => SelectableModelOption[]): Promise<void> {
  const input = byId<HTMLInputElement>('developer-mode');
  input.addEventListener('change', () => void switchDeveloperMode(input.checked));
  byId('compare-start').addEventListener('click', () => {
    void run({ type: 'AVADUB_COMPARE_MODELS', modelIds: getPickedIds(getOptions()) });
  });
  byId('compare-cancel').addEventListener(
    'click',
    () => void run({ type: 'AVADUB_CANCEL_DOWNLOAD' })
  );
  chrome.storage.local.onChanged.addListener((changes) => {
    if (!changes[TRANSLATION_LOG_STORAGE_KEY]) return;
    hasLog = Boolean(changes[TRANSLATION_LOG_STORAGE_KEY].newValue);
    redraw();
  });
  const stored = await chrome.storage.local.get(TRANSLATION_LOG_STORAGE_KEY);
  hasLog = Boolean(stored[TRANSLATION_LOG_STORAGE_KEY]);
}
