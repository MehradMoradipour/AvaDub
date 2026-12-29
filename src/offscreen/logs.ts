import type { VideoContextPack } from '../shared/captions/transcript';
import { describeBrowser, SessionRecorder } from '../shared/logs/session-log';
import { addTranslation, type TranslationLog } from '../shared/logs/translation-log';
import type { RuntimeMessage } from '../shared/messages';
import { getAppVersion } from '../shared/version';
import type { Engine } from './engine';

/** Saves the running session now and then, so a crash does not lose its numbers. */
const SESSION_CHECKPOINT_MS = 60000;

/** The session log, and the translation log of the developer mode. */
export class DubLogs {
  recorder: SessionRecorder | null = null;
  private checkpointTimer: ReturnType<typeof setInterval> | null = null;
  private translationLog: TranslationLog | null = null;

  constructor(private readonly engine: Engine) {}

  beginSessionRecord(): void {
    const { settings } = this.engine;
    const hw = this.engine.modelMemory.hardware;
    this.recorder = new SessionRecorder({
      appVersion: getAppVersion(),
      preset: settings.autoMode ? 'auto' : 'manual',
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
      models: {
        hearing: settings.asrProvider === 'local' ? settings.asrModelId : settings.asrProvider,
        translation: settings.mtProvider === 'local' ? settings.mtModelId : settings.mtProvider,
        voice: !this.engine.shouldDub()
          ? 'off'
          : settings.ttsProvider === 'local'
            ? settings.ttsModelId
            : settings.ttsProvider,
      },
      device: {
        browser: describeBrowser(navigator.userAgent, 'brave' in navigator),
        cores: navigator.hardwareConcurrency || 0,
        memoryGB: hw?.deviceMemoryGB ?? 0,
        webgpu: Boolean(hw?.hasWebGPU),
        shaderF16: Boolean(hw?.hasShaderF16),
      },
    });
    this.checkpointTimer = setInterval(() => this.sendSessionRecord(false), SESSION_CHECKPOINT_MS);
  }

  finishSessionRecord(): void {
    if (this.checkpointTimer !== null) {
      clearInterval(this.checkpointTimer);
      this.checkpointTimer = null;
    }
    this.sendSessionRecord(true);
    this.recorder = null;
  }

  private sendSessionRecord(finished: boolean): void {
    if (!this.recorder) return;
    this.recorder.addLate(this.engine.preparer.scheduler.takeMissedCount());
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_SESSION_RECORD',
      record: this.recorder.toRecord(finished),
    } satisfies RuntimeMessage);
  }

  /** Developer mode writes one log for each video. */
  beginTranslationLog(pack: VideoContextPack | null): void {
    this.finishTranslationLog();
    if (!this.engine.settings.developerMode) return;
    const { settings } = this.engine;
    const { hardware } = this.engine.modelMemory;
    const nameEngine = (provider: string, modelId: string) =>
      provider === 'local' ? modelId : provider;
    this.translationLog = {
      kind: 'avadub-translation-log',
      appVersion: getAppVersion(),
      createdAt: new Date().toISOString(),
      video: {
        id: pack?.videoId ?? '',
        title: pack?.title ?? '',
        glossary: pack?.glossary ?? [],
      },
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
      models: {
        asr: pack ? 'captions' : nameEngine(settings.asrProvider, settings.asrModelId),
        mt: nameEngine(settings.mtProvider, settings.mtModelId),
        tts: nameEngine(settings.ttsProvider, settings.ttsModelId),
      },
      device: {
        cores: hardware?.hardwareConcurrency ?? 0,
        memoryGB: hardware?.deviceMemoryGB ?? 0,
        webgpu: Boolean(hardware?.hasWebGPU),
      },
      lines: [],
    };
  }

  logTranslation(atMs: number, source: string, text: string, ms: number): void {
    if (!this.translationLog) return;
    // The model in use can differ from the chosen one, for example after a graphics card error
    const modelId =
      this.engine.settings.mtProvider === 'local'
        ? this.engine.report.models.mt.modelId
        : this.engine.settings.mtProvider;
    addTranslation(this.translationLog, { atMs, source }, modelId, { text, ms });
  }

  finishTranslationLog(): void {
    if (this.translationLog?.lines.length) this.sendTranslationLog(this.translationLog);
    this.translationLog = null;
  }

  sendTranslationLog(log: TranslationLog): void {
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_TRANSLATION_LOG',
      log,
    } satisfies RuntimeMessage);
  }
}
