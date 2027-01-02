/** The part of the Models pane where people add a model with a link from Hugging Face. */
import type { ModelLinkResult } from '../../engines/files/model-link';
import {
  findCustomModel,
  findModelOption,
  getVoiceForLanguage,
} from '../../shared/models/find-model';
import { MODEL_GUIDE } from '../../shared/models/model-guide';
import type { CustomModel } from '../../shared/models/model-option';
import { type AvaDubSettings, DEFAULT_SETTINGS } from '../../shared/settings';
import {
  confirmDelete,
  createButton,
  createText,
  element,
  hasChanged,
  run,
  text,
} from '../common/page';
import { redraw, save, send, store } from '../common/store';
import { byId, formatSize } from '../common/ui';

let isChecking = false;
let answer: ModelLinkResult | { ok: false; error: string } | null = null;

function describeModel({ stage, approxMB }: CustomModel): string {
  return `${text().stages[stage]} · ${formatSize(approxMB * 1e6, store.settings.uiLanguage)}`;
}

/** Adds the model and uses it, unless it is a voice for another language. */
function addModel(model: CustomModel): void {
  const { settings } = store;
  const { id, stage, lang } = model;
  const patch: Partial<AvaDubSettings> = {};
  const isInList = findModelOption(id) && !findCustomModel(id);
  if (!isInList) {
    patch.customModels = [...settings.customModels.filter((own) => own.id !== id), model];
  }
  if (stage !== 'tts' || (lang === 'en') === (settings.targetLang === 'en')) {
    patch[`${stage}ModelId`] = id;
    if (settings[`${stage}Provider`] !== 'local') patch[`${stage}Provider`] = 'local';
  }
  answer = null;
  byId<HTMLInputElement>('own-link').value = '';
  save(patch);
}

async function removeModel(model: CustomModel): Promise<void> {
  const t = text();
  const title = t.ownRemoveTitle.replace('{name}', model.nameEn);
  if (!(await confirmDelete(title, t.ownRemoveHint))) return;
  // First the files, because the app finds them through the list of own models
  if (store.state?.storage?.models[model.id]?.cached) {
    await run({ type: 'AVADUB_DELETE_MODEL', modelId: model.id });
  }
  const { settings } = store;
  const patch: Partial<AvaDubSettings> = {
    customModels: settings.customModels.filter(({ id }) => id !== model.id),
  };
  const field = `${model.stage}ModelId` as const;
  if (settings[field] === model.id) {
    patch[field] =
      model.stage === 'tts'
        ? getVoiceForLanguage(DEFAULT_SETTINGS.ttsModelId, settings.targetLang)
        : DEFAULT_SETTINGS[field];
  }
  save(patch);
}

async function checkLink(): Promise<void> {
  const link = byId<HTMLInputElement>('own-link').value.trim();
  if (!link || isChecking) return;
  isChecking = true;
  answer = null;
  redraw();
  try {
    answer = (await send<ModelLinkResult>({ type: 'AVADUB_CHECK_MODEL_LINK', link })) ?? null;
  } catch (err) {
    answer = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  isChecking = false;
  redraw();
}

function renderAnswer(): void {
  const t = text();
  const row = byId('own-answer');
  row.hidden = !answer && !isChecking;
  if (!hasChanged(row, answer, isChecking)) return;
  if (isChecking) row.replaceChildren(element('span', 'text value', t.ownChecking));
  else if (answer?.ok) {
    const { model } = answer;
    row.replaceChildren(
      createText(model.nameEn, describeModel(model)),
      createButton(t.ownAdd, 'primary', () => addModel(model))
    );
  } else if (answer) {
    const reason = 'reason' in answer ? answer.reason[store.settings.uiLanguage] : answer.error;
    row.replaceChildren(element('span', 'text warning', reason));
  }
}

function renderGuide(): void {
  const guide = byId('own-guide');
  if (!hasChanged(guide)) return;
  const { uiLanguage } = store.settings;
  const steps = document.createElement('ol');
  steps.append(...MODEL_GUIDE.steps.map((step) => element('li', '', step[uiLanguage])));
  const formats = element('div', 'group');
  formats.append(
    ...MODEL_GUIDE.formats.map(({ name, detail, example }) => {
      const row = element('div', 'row');
      const link = element('a', 'button', text().ownExample) as HTMLAnchorElement;
      link.href = example;
      link.target = '_blank';
      link.rel = 'noopener';
      row.append(createText(name[uiLanguage], detail[uiLanguage]), link);
      return row;
    })
  );
  guide.replaceChildren(steps, formats, element('p', 'hint', MODEL_GUIDE.note[uiLanguage]));
}

export function renderOwnModels(): void {
  const { settings } = store;
  const t = text();
  byId('own-title').textContent = MODEL_GUIDE.title[settings.uiLanguage];
  byId<HTMLButtonElement>('own-check').disabled = isChecking;
  renderAnswer();
  renderGuide();

  const list = byId('own-models');
  if (!hasChanged(list, settings.customModels)) return;
  list.replaceChildren(
    ...settings.customModels.map((model) => {
      const row = element('div', 'row');
      const remove = createButton(t.ownRemove, 'destructive', () => void removeModel(model));
      remove.setAttribute('aria-label', `${t.ownRemove} ${model.nameEn}`);
      row.append(createText(model.nameEn, describeModel(model)), remove);
      return row;
    })
  );
  list.hidden = settings.customModels.length === 0;
}

export function bindOwnModels(): void {
  byId('own-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void checkLink();
  });
}
