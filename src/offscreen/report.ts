import { formatBytes } from '../shared/format';
import { reportScope, RingLogger } from '../shared/logs/logger';
import type { RuntimeMessage } from '../shared/messages';
import { isModelInstalled } from '../shared/models/model-needs';
import type {
  ExtensionStateSnapshot,
  LiveTelemetry,
  ModelProgress,
  PipelineStage,
  SessionStatus,
} from '../shared/types';
import type { Engine } from './engine';

/** What the pages of the extension see: the state, live numbers and the log. */
export class Report {
  private logger = new RingLogger();
  private logsEmitTimer: number | null = null;
  private lastProgressEmitKey = '';
  private lastProgressEmitAt = 0;
  status: SessionStatus = 'idle';
  statusDetail = '';
  lastError: string | null = null;
  telemetry: LiveTelemetry = {
    step: 'idle',
    heardText: '',
    translatedText: '',
    lastAsrMs: 0,
    lastMtMs: 0,
    lastTtsMs: 0,
    modelsMemoryState: 'unloaded',
  };

  models: Record<PipelineStage, ModelProgress> = {
    asr: { stage: 'asr', modelId: '', status: 'idle', progress: 0 },
    mt: { stage: 'mt', modelId: '', status: 'idle', progress: 0 },
    tts: { stage: 'tts', modelId: '', status: 'idle', progress: 0 },
  };
  audioLevel = 0;
  private lastEmittedAudioLevel = -1;
  lastLevelEmit = 0;

  constructor(private readonly engine: Engine) {}

  emitState(partial: Partial<ExtensionStateSnapshot>): void {
    void chrome.runtime.sendMessage({
      type: 'OFFSCREEN_STATE_EVENT',
      state: partial,
    } satisfies RuntimeMessage).catch(() => {
      // The worker can disconnect mid-update. On wake it reads the latest snapshot.
    });
  }

  setStatus(status: SessionStatus, detail = ''): void {
    this.status = status;
    this.statusDetail = detail;
    this.emitState({ status, statusDetail: detail });
  }

  updateTelemetry(patch: Partial<LiveTelemetry>): void {
    this.telemetry = { ...this.telemetry, ...patch };
    this.emitState({ telemetry: { ...this.telemetry } });
  }

  getStateSnapshot(): Partial<ExtensionStateSnapshot> {
    return {
      isRunning: this.engine.isRunning,
      isDownloading: this.engine.loader.isDownloading,
      activeTabId: this.engine.activeTabId,
      status: this.status,
      statusDetail: this.statusDetail,
      lastError: this.lastError,
      hardware: this.engine.modelMemory.hardware,
      storage: this.engine.modelMemory.storage,
      models: { ...this.models },
      logs: this.logger.getAll(),
      telemetry: { ...this.telemetry },
      apiUsage: { ...this.engine.limits.apiUsage },
      audioLevel: this.audioLevel,
      ...(this.engine.autoTest.auto && { auto: this.engine.autoTest.auto }),
      comparison: this.engine.modelComparison.comparison,
      isMemoryLow: this.engine.modelMemory.isMemoryLow,
    };
  }

  log(
    level: 'info' | 'warn' | 'error',
    scope: string,
    message: string,
    data?: Record<string, string | number | boolean | null | undefined>
  ): void {
    this.logger.push(level, scope, message, data);
    if (level === 'error') {
      this.engine.logs.recorder?.addError(reportScope(scope));
      if (this.logsEmitTimer !== null) {
        clearTimeout(this.logsEmitTimer);
        this.logsEmitTimer = null;
      }
      this.emitState({ logs: this.logger.getAll() });
      return;
    }
    if (this.logsEmitTimer === null) {
      this.logsEmitTimer = setTimeout(() => {
        this.logsEmitTimer = null;
        this.emitState({ logs: this.logger.getAll() });
      }, 250) as unknown as number;
    }
  }

  clearLogs(): void {
    this.logger.clear();
    this.emitState({ logs: [] });
  }

  handleModelProgress(p: ModelProgress): void {
    const alreadyCached = isModelInstalled(p.modelId, this.engine.modelMemory.storage);
    const effectiveStatus = p.status === 'downloading' && alreadyCached ? 'loading' : p.status;
    const normalized: ModelProgress = { ...p, status: effectiveStatus };

    this.models[p.stage] = normalized;
    const bytesText =
      p.loadedBytes && p.totalBytes
        ? ` (${formatBytes(p.loadedBytes)} / ${formatBytes(p.totalBytes)})`
        : '';
    const shortName = p.modelId.split('/').pop() || p.modelId;
    const detail =
      effectiveStatus === 'loading'
        ? `Loading ${shortName} from cache (${p.progress}%)`
        : effectiveStatus === 'downloading'
          ? `Downloading ${shortName}: ${p.progress}%${bytesText}`
          : effectiveStatus === 'error'
            ? p.error || 'Error'
            : '';
    this.status =
      effectiveStatus === 'error'
        ? 'error'
        : effectiveStatus === 'loading'
          ? 'starting'
          : 'downloading';
    this.statusDetail = detail;
    this.telemetry = {
      ...this.telemetry,
      step:
        effectiveStatus === 'error'
          ? 'error'
          : effectiveStatus === 'loading'
            ? 'loading-cache'
            : 'downloading',
      modelsMemoryState:
        effectiveStatus === 'loading'
          ? 'loading-cache'
          : effectiveStatus === 'downloading'
            ? 'downloading'
            : this.telemetry.modelsMemoryState,
    };
    const progKey = `${p.stage}|${p.modelId}|${effectiveStatus}|${p.progress}`;
    const now = performance.now();
    const isTerminal = p.progress >= 100 || effectiveStatus === 'error';
    if (
      !isTerminal &&
      progKey === this.lastProgressEmitKey &&
      now - this.lastProgressEmitAt < 180
    ) {
      return;
    }
    this.lastProgressEmitKey = progKey;
    this.lastProgressEmitAt = now;

    this.emitState({
      models: { ...this.models },
      status: this.status,
      statusDetail: this.statusDetail,
      telemetry: { ...this.telemetry },
    });
  }

  emitAudioLevel(rms: number): void {
    const now = Date.now();
    if (now - this.lastLevelEmit > 150) {
      this.lastLevelEmit = now;
      const nextLevel = Math.min(1, Math.round(rms * 800) / 100);
      // Skip redundant silence / micro-jitter IPC emits so MV3 Service Worker stays quiet
      if (
        Math.abs(nextLevel - this.lastEmittedAudioLevel) < 0.025 &&
        !(nextLevel === 0 && this.lastEmittedAudioLevel > 0)
      ) {
        return;
      }
      this.audioLevel = nextLevel;
      this.lastEmittedAudioLevel = nextLevel;
      this.emitState({ audioLevel: this.audioLevel });
    }
  }
}
