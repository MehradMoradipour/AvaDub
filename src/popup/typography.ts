import type { AvaDubSettings, UiFontFamily } from '../shared/types';

const UI_FONT_STACKS: Record<UiFontFamily, string> = {
  system:
    "'Vazirmatn', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Tahoma, sans-serif",
  vazirmatn: "'Vazirmatn', 'Vazir', Tahoma, system-ui, sans-serif",
  tahoma: "Tahoma, 'Segoe UI', Arial, sans-serif",
  inter: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

export function applyTypographySettings(settings: AvaDubSettings): void {
  const root = document.documentElement;
  root.style.setProperty(
    '--ui-font',
    UI_FONT_STACKS[settings.uiFontFamily] || UI_FONT_STACKS.system
  );
  root.classList.toggle('ui-size-compact', settings.uiFontSize === 'compact');
  root.classList.toggle('ui-size-large', settings.uiFontSize === 'large');
}
