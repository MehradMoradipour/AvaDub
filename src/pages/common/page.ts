/** What the popup and the panes of the settings page share. */
import { getTranslations, type Translations } from '../../shared/i18n';
import { buildGitHubIssueUrl, formatLogsAsReport } from '../../shared/logs/logger';
import type { RuntimeMessage } from '../../shared/messages';
import { getAppVersion } from '../../shared/version';
import { redraw, send, store, sync } from './store';
import { byId } from './ui';

const NOTE_MS = 3500;

let pageError: string | null = null;
let noteTimer: number | undefined;
let closedEngineError: string | null = null;

export function text(): Translations['settings'] {
  return getTranslations(store.settings.uiLanguage).settings;
}

export function element(tag: string, className = '', content = ''): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = content;
  return el;
}

export function createButton(label: string, className: string, onClick: () => void): HTMLElement {
  const button = element('button', `button ${className}`, label) as HTMLButtonElement;
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

export function onClick(id: string, action: () => unknown): void {
  byId(id).addEventListener('click', () => void action());
}

/** A name with a smaller line below it. */
export function createText(name: string, detail: string): HTMLElement {
  const el = element('span', 'text');
  el.append(element('span', '', name), element('small', '', detail));
  return el;
}

export function getLabel(
  item: { nameEn: string; nameFa: string } | { labelEn: string; labelFa: string }
): string {
  const isFa = store.settings.uiLanguage === 'fa';
  if ('nameEn' in item) return isFa ? item.nameFa : item.nameEn;
  return isFa ? item.labelFa : item.labelEn;
}

/** True when the content differs from the last time, so a list is only rebuilt when needed. */
export function hasChanged(list: HTMLElement, ...content: unknown[]): boolean {
  const signature = JSON.stringify([store.settings.uiLanguage, ...content]);
  if (list.dataset.signature === signature) return false;
  list.dataset.signature = signature;
  return true;
}

export function confirmDelete(title: string, hint = text().deleteHint): Promise<boolean> {
  const dialog = byId<HTMLDialogElement>('confirm');
  byId('confirm-title').textContent = title;
  byId('confirm-hint').textContent = hint;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), {
      once: true,
    });
  });
}

/** Shows a short message at the bottom of the page, such as "The model was deleted". */
export function showNote(message: string): void {
  const note = byId('note');
  note.textContent = message;
  note.classList.add('shown');
  window.clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => note.classList.remove('shown'), NOTE_MS);
}

export function showProblem(message: string): void {
  pageError = message;
  redraw();
}

export function getPageError(): string | null {
  return pageError;
}

export function getProblem(): string | null {
  const engineError = store.state?.lastError ?? null;
  if (!engineError) closedEngineError = null;
  return pageError ?? (engineError === closedEngineError ? null : engineError);
}

export function closeProblem(): void {
  pageError = null;
  closedEngineError = store.state?.lastError ?? null;
  redraw();
}

/** Sends a request, shows its error if it fails and reads the new state. True when it worked. */
export async function run(message: RuntimeMessage): Promise<boolean> {
  closeProblem();
  try {
    const res = await send<{ ok?: boolean; error?: string }>(message);
    if (res?.ok === false) {
      pageError = res.error || getTranslations(store.settings.uiLanguage).quick.problem;
    }
  } catch (err) {
    pageError = err instanceof Error ? err.message : String(err);
  }
  const hasWorked = pageError === null;
  await sync();
  return hasWorked;
}

function getReport(): string {
  const { settings, state } = store;
  return formatLogsAsReport({
    version: getAppVersion(),
    browserUA: navigator.userAgent,
    webgpu: Boolean(state?.hardware?.hasWebGPU),
    autoMode: settings.autoMode,
    asrModel: settings.asrModelId,
    mtModel: settings.mtModelId,
    ttsModel: settings.ttsModelId,
    logs: state?.logs ?? [],
  });
}

export function copyReport(): Promise<void> {
  return navigator.clipboard.writeText(getReport());
}

/** Opens a new issue on GitHub with the log. The person reads it there before sending it. */
export function reportProblem(): void {
  void copyReport().catch(() => {});
  const problem = getProblem();
  const title = problem ? `[Bug]: ${problem.slice(0, 72)}` : '[Bug]: ';
  void chrome.tabs.create({ url: buildGitHubIssueUrl(title, getReport()) });
}
