import { getMissingModels, lacksGraphicsCard } from '../../shared/models/model-needs';
import {
  ALL_LOCAL,
  findPreset,
  isAllLocal,
  type ModelPreset,
  PRESETS,
  recommendLevel,
} from '../../shared/models/presets';
import { pickSetup } from '../../shared/settings';
import { element, onClick, text } from '../common/page';
import { save, store } from '../common/store';
import { byId, formatSize } from '../common/ui';
import { startTest } from './auto-card';

const PRESET_LISTS: Record<ModelPreset['group'], string> = {
  simple: 'local-presets',
  level: 'level-presets',
  online: 'online-presets',
};

function choosePreset(preset: ModelPreset): void {
  const { settings, state } = store;
  const before = pickSetup(settings);
  const isAuto = preset.id === 'auto';
  // Until the new test is done, Auto goes back to what the last one found
  const known = isAuto ? state?.auto?.result?.presetId : undefined;
  const setup = known ? findPreset(known) : preset;
  save({ ...setup.apply(settings, state?.hardware ?? null), autoMode: isAuto });
  if (isAuto) startTest(false, before);
}

function createPresets(): void {
  for (const preset of PRESETS) {
    const row = element('label', 'row preset');
    row.dataset.preset = preset.id;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'preset';
    input.addEventListener('change', () => choosePreset(preset));
    const label = element('span', 'text');
    label.append(element('span', 'name'), element('small', 'detail'));
    row.append(input, label, element('span', 'value note'));
    byId(PRESET_LISTS[preset.group]).append(row);
  }
}

export function renderPresets(): void {
  const { settings, state } = store;
  const t = text();
  const hardware = state?.hardware ?? null;
  const active = PRESETS.find((preset) => preset.isActive(settings, hardware));
  const level = hardware && recommendLevel(hardware, store.memory);
  for (const preset of PRESETS) {
    const row = document.querySelector(`[data-preset="${preset.id}"]`) as HTMLElement;
    (row.querySelector('input') as HTMLInputElement).checked = preset === active;
    const name = row.querySelector('.name') as HTMLElement;
    name.textContent = preset.name[settings.uiLanguage];
    if (preset.id === 'auto') name.append(element('span', 'tag', t.recommended));
    if (preset.id === level) name.append(element('span', 'tag', `★ ${t.levelFits}`));
    (row.querySelector('.detail') as HTMLElement).textContent = preset.detail[settings.uiLanguage];
    // The row in use can have other models than it starts with
    const setup =
      preset === active ? settings : { ...settings, ...preset.apply(settings, hardware) };
    const needsGraphicsCard =
      setup.mtProvider === 'local' && lacksGraphicsCard(setup.mtModelId, hardware);
    (row.querySelector('input') as HTMLInputElement).disabled = needsGraphicsCard;
    const { missingMB } = getMissingModels(setup, state?.storage, true, hardware);
    (row.querySelector('.note') as HTMLElement).textContent = needsGraphicsCard
      ? t.needsGraphicsCard
      : missingMB > 0
        ? t.toDownload.replace('{size}', formatSize(missingMB * 1e6, settings.uiLanguage))
        : preset.group === 'online'
          ? ''
          : t.installed;
  }

  const allLocal = byId<HTMLButtonElement>('all-local');
  allLocal.disabled = isAllLocal(settings);
  allLocal.textContent = isAllLocal(settings) ? t.allLocalOn : t.allLocalUse;
}

export function bindPresets(): void {
  createPresets();
  onClick('all-local', () => save(ALL_LOCAL));
}
