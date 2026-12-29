import { getDirection, type Translations } from '../../shared/i18n';
import type { AvaDubSettings, StageProvider, UiLanguage } from '../../shared/settings';
import { save, store } from './store';
import { applyTypographySettings } from './typography';

const TYPING_SAVE_DELAY_MS = 300;
const SLIDER_SAVE_DELAY_MS = 120;

/** The settings page opens with the pane named here. The popup sets it to link to a pane. */
export const PANE_STORAGE_KEY = 'avadub-settings-pane';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export interface SelectOption {
  value: string;
  label: string;
  /** Title above the options that share it. They come last in the menu. */
  group?: string;
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing page element #${id}`);
  return el as T;
}

/** Reads a text such as "settings.volume" from the translations. */
export function getText(t: Translations, path: string): string {
  const value = path
    .split('.')
    .reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], t);
  if (typeof value !== 'string') throw new Error(`Missing text ${path}`);
  return value;
}

/** Fills every element that names its text in `data-t` or `data-t-<attribute>`. */
export function translatePage(t: Translations, language: UiLanguage): void {
  const root = document.documentElement;
  root.lang = language;
  root.dir = getDirection(language);
  for (const el of document.querySelectorAll<HTMLElement>('[data-t]')) {
    el.textContent = getText(t, el.dataset.t as string);
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-t-label]')) {
    el.setAttribute('aria-label', getText(t, el.dataset.tLabel as string));
  }
}

const drawnOptions = new WeakMap<HTMLSelectElement, string>();

/** Rebuilds the options only when they changed, so an open menu stays open. */
export function fillSelect(select: HTMLSelectElement, options: SelectOption[], value: string): void {
  // A stored choice that the list no longer has stays visible until another one is picked
  const isKnown = options.some((option) => option.value === value);
  const all = isKnown ? options : [{ value, label: value }, ...options];
  const signature = JSON.stringify(all);
  if (drawnOptions.get(select) !== signature) {
    drawnOptions.set(select, signature);
    select.replaceChildren(
      ...all.filter(({ group }) => !group).map((option) => new Option(option.label, option.value))
    );
    for (const { group, ...option } of all) {
      if (!group) continue;
      const last = select.lastElementChild;
      const target =
        last instanceof HTMLOptGroupElement ? last : document.createElement('optgroup');
      target.label = group;
      target.append(new Option(option.label, option.value));
      select.append(target);
    }
  }
  select.value = value;
}

export function formatPercent(value: number, language: UiLanguage): string {
  return value.toLocaleString(language, { style: 'percent' });
}

export function formatSize(bytes: number, language: UiLanguage): string {
  const isLarge = bytes >= 1e9;
  const text = new Intl.NumberFormat(language, {
    style: 'unit',
    unit: isLarge ? 'gigabyte' : 'megabyte',
    // The short Persian form would mix Latin letters into the sentence
    unitDisplay: language === 'fa' ? 'long' : 'short',
    maximumFractionDigits: isLarge ? 1 : 0,
  }).format(bytes / (isLarge ? 1e9 : 1e6));
  // Keeps the number and its unit on one line
  return text.replace(' ', '\u00a0');
}

/** Memory is counted in steps of 1024, so a computer sold with 16 GB shows 16 GB. */
export function formatMemory(megabytes: number, language: UiLanguage): string {
  return formatSize((megabytes / 1024) * 1e9, language);
}

/** Shows the stored settings in every control that names its setting in `data-setting`. */
export function showSettings(settings: AvaDubSettings): void {
  applyTypographySettings(settings);
  for (const control of document.querySelectorAll<Control>('[data-setting]')) {
    const value = settings[control.dataset.setting as keyof AvaDubSettings];
    const isActive = control === document.activeElement;
    if (control instanceof HTMLSelectElement) {
      control.value = String(value);
    } else if (control.type === 'checkbox') {
      const { on } = control.dataset;
      (control as HTMLInputElement).checked = on ? value === on : Boolean(value);
    } else if (control.type === 'radio') {
      (control as HTMLInputElement).checked = control.value === value;
    } else if (control.type === 'range') {
      if (!isActive) control.value = String(Math.round(Number(value) * 100));
      showSliderValue(control as HTMLInputElement, settings.uiLanguage);
    } else if (!isActive) {
      control.value = String(value ?? '');
    }
  }
}

function showSliderValue(slider: HTMLInputElement, language: UiLanguage): void {
  const [value, min, max] = [slider.value, slider.min, slider.max].map(Number);
  slider.style.setProperty('--filled', `${((value - min) / (max - min)) * 100}%`);
  const text = formatPercent(value / 100, language);
  slider.setAttribute('aria-valuetext', text);
  const label = slider.closest('.row')?.querySelector('.value');
  if (label) label.textContent = text;
}

function readControl(control: Control): string | number | boolean {
  if (control instanceof HTMLInputElement) {
    if (control.type === 'range') return Number(control.value) / 100;
    if (control.type === 'checkbox') {
      const { on, off } = control.dataset;
      return on && off ? (control.checked ? on : off) : control.checked;
    }
    return control.value.trim();
  }
  return control.value;
}

function saveControl(event: Event, delayMs: number): void {
  const control = (event.target as Element).closest<Control>('[data-setting]');
  if (control) save({ [control.dataset.setting as string]: readControl(control) }, delayMs);
}

/** Saves every `data-setting` control when the person changes it. */
export function bindSettings(): void {
  document.addEventListener('input', (event) => {
    const { type } = event.target as Control;
    if (type === 'range') saveControl(event, SLIDER_SAVE_DELAY_MS);
    else if (['text', 'password', 'textarea'].includes(type)) {
      saveControl(event, TYPING_SAVE_DELAY_MS);
    }
  });
  // Saves at once on release, because the popup may close before the delay ends
  document.addEventListener('change', (event) => saveControl(event, 0));
}

export function hasKey(provider: StageProvider): boolean {
  const { settings } = store;
  const keys: Record<StageProvider, string> = {
    local: 'none needed',
    gemini: settings.geminiApiKey,
    openai: settings.openaiApiKey,
    azure: settings.azureSpeechKey,
    elevenlabs: settings.elevenlabsApiKey,
  };
  return Boolean(keys[provider]?.trim());
}

/** Whether a step of the current setup uses a service without a key. */
export function isKeyMissing(needsListening = true): boolean {
  const { settings } = store;
  const providers: StageProvider[] = [settings.mtProvider];
  if (needsListening) providers.push(settings.asrProvider);
  if (settings.outputMode !== 'subtitles') providers.push(settings.ttsProvider);
  return !providers.every(hasKey);
}
