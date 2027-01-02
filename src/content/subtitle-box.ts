import { exportSubtitlesToSrt } from '../shared/captions/subtitles-export';
import type { RuntimeMessage } from '../shared/messages';
import type { PageSettings } from '../shared/page-settings';
import { detectTextDirection, isRtlLanguage } from '../shared/persian/persian';
import type { OutputMode } from '../shared/settings';
import type { SessionStatus, SubtitlePayload } from '../shared/types';
import { OVERLAY_FONT_STACKS, OVERLAY_SIZE_PRESETS, SUBTITLE_BOX_CSS } from './subtitle-style';

const HOST_ID = 'avadub-subtitle-overlay-host';
const POS_STORAGE_KEY = 'avadub_overlay_pos_v1';
const AUTO_HIDE_MS = 10000;

const STATUS_BADGE_TEXT: Record<SessionStatus, string> = {
  idle: '',
  starting: 'AvaDub • Starting...',
  downloading: 'AvaDub • Downloading...',
  listening: 'AvaDub • Listening',
  processing: 'AvaDub • Translating...',
  speaking: 'AvaDub • Dubbing',
  error: 'AvaDub • Error',
};

function triggerSrtDownload(subtitles: SubtitlePayload[], includeSource: boolean): void {
  const srt = exportSubtitlesToSrt(subtitles, includeSource);
  if (!srt) return;
  const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `avadub-subtitles-${new Date().toISOString().slice(0, 10)}.srt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class SubtitleOverlay {
  private host: HTMLElement | null = null;
  private statusPill: HTMLDivElement | null = null;
  private statusDot: HTMLSpanElement | null = null;
  private statusText: HTMLSpanElement | null = null;
  private muteBtn: HTMLButtonElement | null = null;
  private ccBtn: HTMLButtonElement | null = null;
  private box: HTMLDivElement | null = null;
  private translatedEl: HTMLDivElement | null = null;
  private sourceEl: HTMLDivElement | null = null;
  private hideTimer: number | null = null;
  private currentSettings: Partial<PageSettings> = {
    enableDubbing: true,
    showSourceSubtitle: true,
    subtitleFontSize: 20,
  };
  private localSubtitles: SubtitlePayload[] = [];
  /** What the mute button brings back. */
  private modeBeforeMute: OutputMode = 'dub-and-subtitles';

  private sendSettingPatch(patch: Partial<PageSettings>): void {
    this.currentSettings = { ...this.currentSettings, ...patch };
    this.syncToolbarButtons();
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      void chrome.runtime.sendMessage({
        type: 'CONTENT_UPDATE_SETTING_PATCH',
        settings: patch,
      } satisfies RuntimeMessage);
    }
  }

  private syncToolbarButtons(): void {
    if (this.muteBtn) {
      const dubOn = this.currentSettings.enableDubbing !== false;
      this.muteBtn.textContent = dubOn ? '🔊' : '🔇';
      this.muteBtn.title = dubOn ? 'Mute dub voice' : 'Unmute dub voice';
      this.muteBtn.classList.toggle('off', !dubOn);
    }
    if (this.ccBtn) {
      const showSrc = this.currentSettings.showSourceSubtitle !== false;
      this.ccBtn.classList.toggle('off', !showSrc);
      this.ccBtn.title = showSrc ? 'Hide original text' : 'Show original text';
    }
    const sizePreset =
      OVERLAY_SIZE_PRESETS[this.currentSettings.uiFontSize || 'normal'] ||
      OVERLAY_SIZE_PRESETS.normal;
    const translatedPx = this.currentSettings.subtitleFontSize || sizePreset.translatedPx;
    if (this.translatedEl) {
      this.translatedEl.style.fontSize = `${translatedPx}px`;
    }
    if (this.sourceEl) {
      const scaledSource = Math.max(11, Math.round(translatedPx * 0.65));
      this.sourceEl.style.fontSize = `${scaledSource}px`;
    }
    if (this.statusPill) {
      this.statusPill.style.fontSize = `${sizePreset.pillPx}px`;
    }
    const fontStack =
      OVERLAY_FONT_STACKS[this.currentSettings.uiFontFamily || 'system'] ||
      OVERLAY_FONT_STACKS.system;
    if (this.box) this.box.style.fontFamily = fontStack;
    if (this.statusPill) this.statusPill.style.fontFamily = fontStack;
  }

  private restoreSavedPosition(host: HTMLElement): void {
    try {
      const raw = window.localStorage?.getItem(POS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { left?: number; top?: number };
      if (
        typeof parsed.left === 'number' &&
        typeof parsed.top === 'number' &&
        Number.isFinite(parsed.left) &&
        Number.isFinite(parsed.top)
      ) {
        const clampedLeft = Math.max(8, Math.min(window.innerWidth - 120, parsed.left));
        const clampedTop = Math.max(8, Math.min(window.innerHeight - 70, parsed.top));
        host.style.left = `${clampedLeft}px`;
        host.style.top = `${clampedTop}px`;
        host.style.bottom = 'auto';
        host.style.transform = 'none';
      }
    } catch {
      // Ignore storage restrictions
    }
  }

  private ensureMounted(): void {
    if (this.host && document.contains(this.host)) return;

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.position = 'fixed';
    host.style.left = '50%';
    host.style.bottom = '54px';
    host.style.transform = 'translateX(-50%)';
    host.style.zIndex = '2147483646';
    host.style.pointerEvents = 'none';
    host.style.display = 'flex';
    host.style.flexDirection = 'column';
    host.style.alignItems = 'center';
    host.style.gap = '8px';
    host.style.maxWidth = '84vw';
    this.restoreSavedPosition(host);

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = SUBTITLE_BOX_CSS;

    const statusPill = document.createElement('div');
    statusPill.className = 'avadub-pill';
    const statusDot = document.createElement('span');
    statusDot.className = 'avadub-dot';
    const statusText = document.createElement('span');
    statusText.className = 'avadub-status-text';

    const sep = document.createElement('span');
    sep.className = 'avadub-sep';

    const muteBtn = document.createElement('button');
    muteBtn.className = 'avadub-ctrl';
    muteBtn.type = 'button';
    muteBtn.textContent = '🔊';
    muteBtn.addEventListener('click', () => {
      const { enableDubbing, outputMode } = this.currentSettings;
      const isMuted = enableDubbing === false;
      if (!isMuted && outputMode) this.modeBeforeMute = outputMode;
      const nextMode = isMuted ? this.modeBeforeMute : 'subtitles';
      this.sendSettingPatch({
        enableDubbing: isMuted,
        enableSubtitles: nextMode !== 'dub-only',
        outputMode: nextMode,
      });
    });

    const fontDownBtn = document.createElement('button');
    fontDownBtn.className = 'avadub-ctrl';
    fontDownBtn.type = 'button';
    fontDownBtn.textContent = 'A-';
    fontDownBtn.title = 'Smaller subtitles';
    fontDownBtn.addEventListener('click', () => {
      const nextSize = Math.max(14, (this.currentSettings.subtitleFontSize ?? 20) - 2);
      this.sendSettingPatch({ subtitleFontSize: nextSize });
    });

    const fontUpBtn = document.createElement('button');
    fontUpBtn.className = 'avadub-ctrl';
    fontUpBtn.type = 'button';
    fontUpBtn.textContent = 'A+';
    fontUpBtn.title = 'Larger subtitles';
    fontUpBtn.addEventListener('click', () => {
      const nextSize = Math.min(32, (this.currentSettings.subtitleFontSize ?? 20) + 2);
      this.sendSettingPatch({ subtitleFontSize: nextSize });
    });

    const ccBtn = document.createElement('button');
    ccBtn.className = 'avadub-ctrl';
    ccBtn.type = 'button';
    ccBtn.textContent = 'CC';
    ccBtn.addEventListener('click', () => {
      const nextShow = this.currentSettings.showSourceSubtitle === false;
      this.sendSettingPatch({ showSourceSubtitle: nextShow });
      if (this.sourceEl) {
        this.sourceEl.style.display = nextShow ? 'block' : 'none';
      }
    });

    const srtBtn = document.createElement('button');
    srtBtn.className = 'avadub-ctrl';
    srtBtn.type = 'button';
    srtBtn.textContent = 'SRT';
    srtBtn.title = 'Download Persian subtitles (.srt)';
    srtBtn.addEventListener('click', () => {
      const includeSource = this.currentSettings.showSourceSubtitle !== false;
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        void chrome.runtime
          .sendMessage({ type: 'AVADUB_EXPORT_SUBTITLES' } satisfies RuntimeMessage)
          .then((res: { ok?: boolean; subtitles?: SubtitlePayload[] }) => {
            const list =
              res?.subtitles && res.subtitles.length > 0 ? res.subtitles : this.localSubtitles;
            triggerSrtDownload(list, includeSource);
          })
          .catch(() => triggerSrtDownload(this.localSubtitles, includeSource));
      } else {
        triggerSrtDownload(this.localSubtitles, includeSource);
      }
    });

    const stopBtn = document.createElement('button');
    stopBtn.className = 'avadub-stop';
    stopBtn.type = 'button';
    stopBtn.textContent = '■ Stop';
    stopBtn.addEventListener('click', () => {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        void chrome.runtime.sendMessage({
          type: 'CONTENT_REQUEST_STOP',
        } satisfies RuntimeMessage);
      }
      this.clear();
    });

    statusPill.appendChild(statusDot);
    statusPill.appendChild(statusText);
    statusPill.appendChild(sep);
    statusPill.appendChild(muteBtn);
    statusPill.appendChild(fontDownBtn);
    statusPill.appendChild(fontUpBtn);
    statusPill.appendChild(ccBtn);
    statusPill.appendChild(srtBtn);
    statusPill.appendChild(stopBtn);

    const box = document.createElement('div');
    box.className = 'avadub-box';

    const translatedEl = document.createElement('div');
    translatedEl.className = 'avadub-translated';

    const sourceEl = document.createElement('div');
    sourceEl.className = 'avadub-source';

    box.appendChild(translatedEl);
    box.appendChild(sourceEl);

    shadow.appendChild(style);
    shadow.appendChild(box);
    shadow.appendChild(statusPill);

    this.enableDrag(host, box);
    document.documentElement.appendChild(host);

    this.host = host;
    this.statusPill = statusPill;
    this.statusDot = statusDot;
    this.statusText = statusText;
    this.muteBtn = muteBtn;
    this.ccBtn = ccBtn;
    this.box = box;
    this.translatedEl = translatedEl;
    this.sourceEl = sourceEl;
    this.syncToolbarButtons();
  }

  private enableDrag(host: HTMLElement, handle: HTMLElement): void {
    let dragging = false;
    let activePointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    const beginDrag = (clientX: number, clientY: number) => {
      dragging = true;
      const rect = host.getBoundingClientRect();
      host.style.left = `${rect.left}px`;
      host.style.top = `${rect.top}px`;
      host.style.bottom = 'auto';
      host.style.transform = 'none';
      startX = clientX;
      startY = clientY;
      origLeft = rect.left;
      origTop = rect.top;
      handle.style.cursor = 'grabbing';
    };

    const moveDrag = (clientX: number, clientY: number) => {
      if (!dragging) return;
      const dx = clientX - startX;
      const dy = clientY - startY;
      const nextLeft = Math.max(8, Math.min(window.innerWidth - 80, origLeft + dx));
      const nextTop = Math.max(8, Math.min(window.innerHeight - 50, origTop + dy));
      host.style.left = `${nextLeft}px`;
      host.style.top = `${nextTop}px`;
    };

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      activePointerId = null;
      handle.style.cursor = 'grab';
      try {
        const rect = host.getBoundingClientRect();
        window.localStorage?.setItem(
          POS_STORAGE_KEY,
          JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) })
        );
      } catch {
        // Ignore storage errors
      }
    };

    // Unified Pointer Events support desktop mouse, Windows pen, and Android/iOS touchscreens
    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      activePointerId = e.pointerId;
      try {
        handle.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore in jsdom
      }
      beginDrag(e.clientX, e.clientY);
    });

    window.addEventListener('pointermove', (e: PointerEvent) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      moveDrag(e.clientX, e.clientY);
    });

    window.addEventListener('pointerup', (e: PointerEvent) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endDrag();
    });

    window.addEventListener('pointercancel', endDrag);
  }

  showStatus(status: SessionStatus, detail: string, isRunning: boolean): void {
    if (!isRunning && status === 'idle') {
      this.statusPill?.classList.remove('visible');
      return;
    }
    this.ensureMounted();
    if (!this.statusPill || !this.statusDot || !this.statusText) return;
    this.statusDot.className = `avadub-dot ${status}`;
    this.statusText.textContent = detail
      ? `AvaDub • ${detail}`
      : STATUS_BADGE_TEXT[status] || 'AvaDub';
    this.statusPill.classList.add('visible');
  }

  show(subtitle: SubtitlePayload, settings: PageSettings): void {
    this.currentSettings = { ...settings };
    this.localSubtitles.push(subtitle);
    if (this.localSubtitles.length > 300) {
      this.localSubtitles.splice(0, this.localSubtitles.length - 300);
    }

    if (!settings.enableSubtitles) {
      this.box?.classList.remove('visible');
      return;
    }

    this.ensureMounted();
    if (!this.box || !this.translatedEl || !this.sourceEl) return;

    this.syncToolbarButtons();

    const targetDir = isRtlLanguage(subtitle.targetLang)
      ? 'rtl'
      : detectTextDirection(subtitle.translatedText);
    const sourceDir = isRtlLanguage(subtitle.sourceLang)
      ? 'rtl'
      : detectTextDirection(subtitle.sourceText);

    this.translatedEl.dir = targetDir;
    this.translatedEl.style.textAlign = targetDir === 'rtl' ? 'right' : 'left';
    this.translatedEl.style.fontSize = `${settings.subtitleFontSize ?? 20}px`;
    this.translatedEl.textContent = subtitle.translatedText;

    // Also filled while hidden, because it can be switched on during the line
    this.sourceEl.dir = sourceDir;
    this.sourceEl.style.textAlign = sourceDir === 'rtl' ? 'right' : 'left';
    this.sourceEl.textContent = subtitle.sourceText;
    this.sourceEl.style.display =
      settings.showSourceSubtitle && subtitle.sourceText ? 'block' : 'none';

    this.box.classList.add('visible');

    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
    }
    this.hideTimer = window.setTimeout(() => {
      this.box?.classList.remove('visible');
    }, AUTO_HIDE_MS);
  }

  updateSettings(settings: PageSettings): void {
    this.currentSettings = { ...settings };
    this.syncToolbarButtons();
    if (!settings.enableSubtitles) {
      this.box?.classList.remove('visible');
    } else if (this.sourceEl) {
      this.sourceEl.style.display = settings.showSourceSubtitle ? 'block' : 'none';
    }
  }

  clear(): void {
    this.localSubtitles = [];
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.box?.classList.remove('visible');
    this.statusPill?.classList.remove('visible');
  }
}
