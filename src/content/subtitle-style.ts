/** For the subtitle box and the buttons. In their shadow root the styles of the website do not reach them. */
export const SUBTITLE_BOX_CSS = `
  .avadub-pill {
    display: none;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.86);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid rgba(148, 163, 184, 0.25);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    color: #e2e8f0;
    font-family: "Vazirmatn", "Segoe UI", Tahoma, system-ui, sans-serif;
    font-size: 12px;
    font-weight: 600;
    pointer-events: auto;
    opacity: 0.78;
    transition: opacity 0.18s ease;
  }
  .avadub-pill:hover {
    opacity: 1;
  }
  .avadub-pill.visible {
    display: inline-flex;
  }
  .avadub-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #10b981;
    flex-shrink: 0;
  }
  .avadub-dot.downloading,
  .avadub-dot.starting,
  .avadub-dot.processing {
    background: #38bdf8;
  }
  .avadub-dot.error {
    background: #ef4444;
  }
  .avadub-status-text {
    margin-right: 2px;
  }
  .avadub-sep {
    width: 1px;
    height: 13px;
    background: rgba(148, 163, 184, 0.28);
  }
  .avadub-ctrl {
    border: none;
    background: rgba(255, 255, 255, 0.1);
    color: #f8fafc;
    border-radius: 999px;
    padding: 2px 7px;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    font-family: inherit;
    transition: background 0.15s ease;
  }
  .avadub-ctrl:hover {
    background: rgba(255, 255, 255, 0.24);
  }
  .avadub-ctrl.off {
    opacity: 0.5;
  }
  .avadub-stop {
    border: none;
    background: rgba(239, 68, 68, 0.24);
    color: #fecaca;
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    font-family: inherit;
  }
  .avadub-stop:hover {
    background: rgba(239, 68, 68, 0.48);
  }
  .avadub-box {
    display: none;
    flex-direction: column;
    gap: 4px;
    padding: 12px 20px;
    border-radius: 14px;
    background: rgba(15, 23, 42, 0.88);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid rgba(148, 163, 184, 0.28);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
    color: #f8fafc;
    cursor: grab;
    pointer-events: auto;
    touch-action: none;
    user-select: text;
    font-family: "Vazirmatn", "Vazir", "Segoe UI", Tahoma, system-ui, sans-serif;
  }
  @media (max-width: 600px) {
    .avadub-pill {
      flex-wrap: wrap;
      justify-content: center;
      max-width: 94vw;
      padding: 5px 8px;
    }
    .avadub-box {
      padding: 9px 13px;
      max-width: 94vw;
    }
  }
  .avadub-box.visible {
    display: flex;
  }
  .avadub-translated {
    font-size: 20px;
    font-weight: 600;
    line-height: 1.55;
    color: #ffffff;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.55);
  }
  .avadub-source {
    font-size: 13px;
    line-height: 1.4;
    color: #cbd5e1;
    opacity: 0.9;
  }
`;

export const OVERLAY_FONT_STACKS: Record<string, string> = {
  system: '"Vazirmatn", "Vazir", "Segoe UI", Tahoma, system-ui, sans-serif',
  vazirmatn: '"Vazirmatn", "Vazir", "Tahoma", system-ui, sans-serif',
  tahoma: 'Tahoma, "Segoe UI", Arial, sans-serif',
  inter: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

export const OVERLAY_SIZE_PRESETS: Record<
  'compact' | 'normal' | 'large',
  { translatedPx: number; sourcePx: number; pillPx: number }
> = {
  compact: { translatedPx: 17, sourcePx: 11.5, pillPx: 11 },
  normal: { translatedPx: 20, sourcePx: 13, pillPx: 12 },
  large: { translatedPx: 26, sourcePx: 16, pillPx: 14 },
};
