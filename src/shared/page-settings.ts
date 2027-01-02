import type { AvaDubSettings } from './settings';

/**
 * What the part of AvaDub on the video page knows about the settings. It runs in the process of a
 * website, so the API keys and everything else it does not need stay away from it.
 */
export type PageSettings = Pick<
  AvaDubSettings,
  | 'sourceLang'
  | 'outputMode'
  | 'enableDubbing'
  | 'enableSubtitles'
  | 'showSourceSubtitle'
  | 'subtitleFontSize'
  | 'uiFontFamily'
  | 'uiFontSize'
>;

export function pickPageSettings(settings: AvaDubSettings): PageSettings {
  const {
    sourceLang,
    outputMode,
    enableDubbing,
    enableSubtitles,
    showSourceSubtitle,
    subtitleFontSize,
    uiFontFamily,
    uiFontSize,
  } = settings;
  return {
    sourceLang,
    outputMode,
    enableDubbing,
    enableSubtitles,
    showSourceSubtitle,
    subtitleFontSize,
    uiFontFamily,
    uiFontSize,
  };
}

const isSwitch = (value: unknown) => typeof value === 'boolean';

/** The settings that the buttons on the video change, and which values make sense. */
const PAGE_CHANGES: Partial<Record<keyof PageSettings, (value: unknown) => boolean>> = {
  outputMode: (value) =>
    ['subtitles', 'dub-and-subtitles', 'dub-only'].includes(value as string),
  enableDubbing: isSwitch,
  enableSubtitles: isSwitch,
  showSourceSubtitle: isSwitch,
  subtitleFontSize: (value) => typeof value === 'number' && Number.isInteger(value) && value >= 14 && value <= 32,
};

/** Leaves out of a change from the video page what its buttons cannot change. */
export function checkPageChange(change: Partial<PageSettings>): Partial<PageSettings> {
  return Object.fromEntries(
    Object.entries(change ?? {}).filter(([name, value]) =>
      Object.hasOwn(PAGE_CHANGES, name) && PAGE_CHANGES[name as keyof PageSettings]?.(value)
    )
  );
}
