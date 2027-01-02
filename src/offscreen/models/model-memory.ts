import {
  clearAllCachedModels,
  deleteSingleCachedModel,
  inspectModelCache,
} from '../../engines/files/model-cache';
import { getFilesId } from '../../shared/models/find-model';
import { FIREFOX_MODEL_ID } from '../../shared/models/model-ids';
import type { AvaDubSettings } from '../../shared/settings';
import type { DeviceMemory, HardwareCapabilities, StorageInventory } from '../../shared/types';
import type { Engine } from '../engine';
import { hasRoomForModel } from '../tools/auto-setup';

/** Unused models leave the memory after this time. */
const RELEASE_AFTER_MS = 5 * 60000;

export function isWasmCrash(message: string): boolean {
  return ['Aborted', 'failed to allocate', 'out of memory', 'memory access out of bounds'].some(
    (part) => message.includes(part)
  );
}

/** Knows the hardware and the stored models, and gives the memory of unused models back. */
export class ModelMemory {
  hardware: HardwareCapabilities | null = null;
  storage: StorageInventory | null = null;
  memory: DeviceMemory | null = null;
  isMemoryLow = false;
  private releaseTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly engine: Engine) {}

  async detectHardware(
    downloadToken = this.engine.loader.downloadToken
  ): Promise<HardwareCapabilities> {
    let adapter: GPUAdapter | null = null;
    try {
      adapter = (await navigator.gpu?.requestAdapter()) ?? null;
    } catch {
      // No usable graphics card
    }
    // Some browsers imitate a graphics card on the processor, which is far too slow for models
    const hasWebGPU = adapter !== null && !adapter.info.isFallbackAdapter;
    const hardware = {
      hasWebGPU,
      hasShaderF16: hasWebGPU && Boolean(adapter?.features.has('shader-f16')),
      deviceMemoryGB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8,
      hardwareConcurrency: navigator.hardwareConcurrency || 4,
    };

    const storage = await inspectModelCache();
    if (downloadToken !== this.engine.loader.downloadToken) return hardware;
    this.hardware = hardware;
    this.storage = storage;
    this.engine.report.log('info', 'system', 'Hardware & cache scanned', {
      webgpu: hasWebGPU,
      shaderF16: this.hardware.hasShaderF16,
      cores: this.hardware.hardwareConcurrency,
      cachedMB: Math.round(this.storage.totalCachedBytes / (1024 * 1024)),
    });
    this.engine.report.emitState({ hardware: this.hardware, storage: this.storage });
    return this.hardware;
  }

  async inspectStorage(): Promise<StorageInventory> {
    this.storage = await inspectModelCache();
    this.engine.report.emitState({ storage: this.storage });
    return this.storage;
  }

  async deleteModel(modelId: string): Promise<StorageInventory> {
    if (this.engine.loader.asrWorker.isReady && this.engine.report.models.asr.modelId === modelId) {
      await this.engine.loader.asrWorker.call({ type: 'DISPOSE_STAGE', stage: 'asr' });
      this.engine.report.models.asr = { stage: 'asr', modelId: '', status: 'idle', progress: 0 };
      this.engine.loader.modelsReadyForRun = false;
      this.engine.loader.loadedSignature = null;
    }
    if (this.engine.loader.mtWorker.isReady && this.engine.report.models.mt.modelId === modelId) {
      await this.engine.loader.mtWorker.call({ type: 'DISPOSE_STAGE', stage: 'mt' });
      this.engine.report.models.mt = { stage: 'mt', modelId: '', status: 'idle', progress: 0 };
      this.engine.loader.modelsReadyForRun = false;
      this.engine.loader.loadedSignature = null;
    }
    if (
      this.engine.loader.mtWorker.isReady &&
      getFilesId(this.engine.report.models.tts.modelId) === modelId
    ) {
      await this.engine.loader.mtWorker.call({ type: 'DISPOSE_STAGE', stage: 'tts' });
      this.engine.voices.forgetLoadedVoices();
      this.engine.report.models.tts = { stage: 'tts', modelId: '', status: 'idle', progress: 0 };
      this.engine.loader.modelsReadyForRun = false;
      this.engine.loader.loadedSignature = null;
    }

    this.storage = await deleteSingleCachedModel(modelId);
    this.engine.report.log('info', 'storage', `Deleted cached model: ${modelId}`);
    this.engine.report.emitState({
      storage: this.storage,
      models: { ...this.engine.report.models },
    });
    return this.storage;
  }

  async clearModelCache(): Promise<StorageInventory> {
    if (this.engine.loader.asrWorker.isReady) {
      await this.engine.loader.asrWorker.call({ type: 'DISPOSE_STAGE', stage: 'all' });
    }
    if (this.engine.loader.mtWorker.isReady) {
      await this.engine.loader.mtWorker.call({ type: 'DISPOSE_STAGE', stage: 'all' });
      this.engine.voices.forgetLoadedVoices();
    }
    this.engine.loader.modelsReadyForRun = false;
    this.engine.loader.loadedSignature = null;
    this.engine.report.updateTelemetry({ modelsMemoryState: 'unloaded', step: 'idle' });
    this.storage = await clearAllCachedModels();

    this.engine.report.models = {
      asr: { stage: 'asr', modelId: '', status: 'idle', progress: 0 },
      mt: { stage: 'mt', modelId: '', status: 'idle', progress: 0 },
      tts: { stage: 'tts', modelId: '', status: 'idle', progress: 0 },
    };
    this.engine.report.log('info', 'storage', 'Cleared all cached local models');
    this.engine.report.emitState({
      models: { ...this.engine.report.models },
      storage: this.storage,
    });
    return this.storage;
  }

  /** Auto takes the small translator for this video when a large model has no room. */
  limitToMemory(settings: AvaDubSettings): AvaDubSettings {
    const isLoaded = this.engine.loader.lastLoadedMtId === settings.mtModelId;
    const isMemoryLow =
      settings.autoMode &&
      settings.mtProvider === 'local' &&
      !hasRoomForModel(settings.mtModelId, this.memory, isLoaded);
    if (isMemoryLow !== this.isMemoryLow) {
      this.isMemoryLow = isMemoryLow;
      this.engine.report.emitState({ isMemoryLow });
    }
    if (!isMemoryLow) return settings;
    this.engine.report.log('info', 'models', 'Little free memory, using the small translator', {
      freeMB: this.memory?.freeMB,
    });
    return { ...settings, mtModelId: FIREFOX_MODEL_ID };
  }

  /** True while a dub, a download, the Auto test or a comparison needs the models. */
  get isBusy(): boolean {
    return (
      this.engine.isRunning ||
      this.engine.loader.isDownloading ||
      this.engine.modelComparison.comparison.phase === 'running' ||
      ['checking', 'downloading', 'testing'].includes(this.engine.autoTest.auto?.phase ?? 'idle')
    );
  }

  cancelRelease(): void {
    if (this.releaseTimer !== null) clearTimeout(this.releaseTimer);
    this.releaseTimer = null;
  }

  /** Gives the memory back some minutes after the last use. The downloads stay. */
  scheduleRelease(): void {
    this.cancelRelease();
    this.releaseTimer = setTimeout(() => {
      if (this.isBusy) return;
      this.unloadModels();
      this.engine.report.log('info', 'models', 'Freed the memory of unused models');
    }, RELEASE_AFTER_MS);
  }

  unloadModels(): void {
    this.engine.loader.asrWorker.reset();
    this.engine.loader.mtWorker.reset();
    this.engine.loader.modelsReadyForRun = false;
    this.engine.loader.loadedSignature = null;
    this.engine.loader.lastLoadedAsrId = '';
    this.engine.loader.lastLoadedMtId = '';
    this.engine.voices.forgetLoadedVoices();
    for (const stage of ['asr', 'mt', 'tts'] as const) {
      this.engine.report.models[stage] = { stage, modelId: '', status: 'idle', progress: 0 };
    }
    this.engine.report.updateTelemetry({ modelsMemoryState: 'unloaded', step: 'idle' });
    this.engine.report.emitState({ models: { ...this.engine.report.models } });
  }

  handleWasmCrash(reason: string): void {
    this.engine.loader.mtWorker.reset();
    this.engine.loader.loadedSignature = null;
    this.engine.loader.lastLoadedMtId = '';
    this.engine.voices.forgetLoadedVoices();
    this.engine.loader.modelsReadyForRun = false;
    const friendly = `Memory limit hit while running ${this.engine.settings.mtModelId} — worker reset. Choose the Light setup or reload.`;
    this.engine.report.lastError = friendly;
    this.engine.report.log('error', 'lookahead', `${friendly} (${reason})`);
    this.engine.report.emitState({ lastError: friendly });
  }
}
