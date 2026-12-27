import { detectTextDirection, isRtlLanguage } from '../shared/persian';
import type {
  AvaDubSettings,
  RuntimeMessage,
  SessionStatus,
  SubtitlePayload,
} from '../shared/types';
import { YouTubeCaptionDeduplicator } from './yt-captions';

const HOST_ID = 'avadub-subtitle-overlay-host';
const AUTO_HIDE_MS = 10000;

const STATUS_BADGE_TEXT: Record<SessionStatus, string> = {
  idle: '',
  starting: 'AvaDub • Starting...',
  downloading: 'AvaDub • Downloading models...',
  listening: 'AvaDub • Listening',
  processing: 'AvaDub • Translating...',
  speaking: 'AvaDub • Dubbing',
  error: 'AvaDub • Error',
};

class SubtitleOverlay {
  private host: HTMLElement | null = null;
  private statusPill: HTMLDivElement | null = null;
  private statusDot: HTMLSpanElement | null = null;
  private statusText: HTMLSpanElement | null = null;
  private box: HTMLDivElement | null = null;
  private translatedEl: HTMLDivElement | null = null;
  private sourceEl: HTMLDivElement | null = null;
  private hideTimer: number | null = null;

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
    host.style.maxWidth = '82vw';

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .avadub-pill {
        display: none;
        align-items: center;
        gap: 8px;
        padding: 5px 12px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.88);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(148, 163, 184, 0.25);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
        color: #e2e8f0;
        font-family: "Vazirmatn", "Segoe UI", Tahoma, system-ui, sans-serif;
        font-size: 12px;
        font-weight: 600;
        pointer-events: auto;
      }
      .avadub-pill.visible {
        display: inline-flex;
      }
      .avadub-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #10b981;
      }
      .avadub-dot.downloading,
      .avadub-dot.starting,
      .avadub-dot.processing {
        background: #38bdf8;
      }
      .avadub-dot.error {
        background: #ef4444;
      }
      .avadub-stop {
        border: none;
        background: rgba(239, 68, 68, 0.22);
        color: #fecaca;
        border-radius: 999px;
        padding: 2px 8px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        font-family: inherit;
      }
      .avadub-stop:hover {
        background: rgba(239, 68, 68, 0.45);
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
        user-select: text;
        font-family: "Vazirmatn", "Vazir", "Segoe UI", Tahoma, system-ui, sans-serif;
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

    const statusPill = document.createElement('div');
    statusPill.className = 'avadub-pill';
    const statusDot = document.createElement('span');
    statusDot.className = 'avadub-dot';
    const statusText = document.createElement('span');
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
    this.box = box;
    this.translatedEl = translatedEl;
    this.sourceEl = sourceEl;
  }

  private enableDrag(host: HTMLElement, handle: HTMLElement): void {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    handle.addEventListener('mousedown', (e: MouseEvent) => {
      if (e.button !== 0) return;
      dragging = true;
      const rect = host.getBoundingClientRect();
      host.style.left = `${rect.left}px`;
      host.style.top = `${rect.top}px`;
      host.style.bottom = 'auto';
      host.style.transform = 'none';
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      handle.style.cursor = 'grabbing';
    });

    window.addEventListener('mousemove', (e: MouseEvent) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      host.style.left = `${Math.max(8, Math.min(window.innerWidth - 80, origLeft + dx))}px`;
      host.style.top = `${Math.max(8, Math.min(window.innerHeight - 50, origTop + dy))}px`;
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      handle.style.cursor = 'grab';
    });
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

  show(subtitle: SubtitlePayload, settings: AvaDubSettings): void {
    if (!settings.enableSubtitles) {
      this.box?.classList.remove('visible');
      return;
    }

    this.ensureMounted();
    if (!this.box || !this.translatedEl || !this.sourceEl) return;

    const targetDir = isRtlLanguage(subtitle.targetLang)
      ? 'rtl'
      : detectTextDirection(subtitle.translatedText);
    const sourceDir = isRtlLanguage(subtitle.sourceLang)
      ? 'rtl'
      : detectTextDirection(subtitle.sourceText);

    this.translatedEl.dir = targetDir;
    this.translatedEl.style.textAlign = targetDir === 'rtl' ? 'right' : 'left';
    this.translatedEl.textContent = subtitle.translatedText;

    if (settings.showSourceSubtitle && subtitle.sourceText) {
      this.sourceEl.style.display = 'block';
      this.sourceEl.dir = sourceDir;
      this.sourceEl.style.textAlign = sourceDir === 'rtl' ? 'right' : 'left';
      this.sourceEl.textContent = subtitle.sourceText;
    } else {
      this.sourceEl.style.display = 'none';
    }

    this.box.classList.add('visible');

    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
    }
    this.hideTimer = window.setTimeout(() => {
      this.box?.classList.remove('visible');
    }, AUTO_HIDE_MS);
  }

  updateSettings(settings: AvaDubSettings): void {
    if (!settings.enableSubtitles) {
      this.box?.classList.remove('visible');
    } else if (this.sourceEl) {
      this.sourceEl.style.display = settings.showSourceSubtitle ? 'block' : 'none';
    }
  }

  clear(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.box?.classList.remove('visible');
    this.statusPill?.classList.remove('visible');
  }
}

const overlay = new SubtitleOverlay();
const ytDedup = new YouTubeCaptionDeduplicator();

function startYouTubeCaptionWatcher(): void {
  if (!location.hostname.includes('youtube.com')) return;

  window.setInterval(() => {
    const segments = document.querySelectorAll('.ytp-caption-segment');
    if (!segments.length) return;
    const combined = Array.from(segments)
      .map((el) => el.textContent ?? '')
      .join(' ');
    const readyPhrase = ytDedup.feed(combined);
    if (readyPhrase && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      void chrome.runtime.sendMessage({
        type: 'CONTENT_YT_CAPTION',
        text: readyPhrase,
      } satisfies RuntimeMessage);
    }
  }, 300);
}

function controlActiveVideo(action: 'pause' | 'play'): void {
  const videos = Array.from(document.querySelectorAll('video'));
  if (!videos.length) return;
  // Pick the largest visible video player on the page
  const primary = videos.sort(
    (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight
  )[0];
  if (!primary) return;

  if (action === 'pause') {
    if (!primary.paused) {
      primary.dataset.avadubPaused = '1';
      primary.pause();
    }
  } else if (action === 'play') {
    if (primary.dataset.avadubPaused === '1') {
      delete primary.dataset.avadubPaused;
      void primary.play().catch(() => {});
    }
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message: RuntimeMessage) => {
    if (message.type === 'CONTENT_SHOW_SUBTITLE') {
      overlay.show(message.subtitle, message.settings);
    } else if (message.type === 'CONTENT_SHOW_STATUS') {
      overlay.showStatus(message.status, message.detail, message.isRunning);
    } else if (message.type === 'CONTENT_VIDEO_CONTROL') {
      controlActiveVideo(message.action);
    } else if (message.type === 'CONTENT_UPDATE_SETTINGS') {
      overlay.updateSettings(message.settings);
    } else if (message.type === 'CONTENT_CLEAR_SUBTITLE') {
      controlActiveVideo('play');
      overlay.clear();
      ytDedup.reset();
    }
  });
  startYouTubeCaptionWatcher();
}

export { SubtitleOverlay };
