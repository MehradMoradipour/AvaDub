import type { CustomModel } from '../../shared/models/model-option';
import type { ModelProgress } from '../../shared/types';
import type { WorkerRequest, WorkerResponse } from '../../workers/ai-worker';
import type { SpeakerWorkerRequest } from '../../workers/speaker-worker';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type WorkerPayload = DistributiveOmit<WorkerRequest | SpeakerWorkerRequest, 'id'>;

/** The app ended the work itself, so this is no fault to show. */
export class WorkerResetError extends Error {}

/** Requests that keep a model busy with a line. Loading a model is not one of them. */
const LINE_WORK = new Set<WorkerPayload['type']>([
  'TRANSCRIBE',
  'TRANSLATE',
  'ADD_NEURAL_EZAFE',
  'READ_TEXT',
  'SYNTHESIZE_PHONEMES',
]);

/** The connection to one worker: starts it, sends requests and waits for the answers. */
export class WorkerChannel {
  private worker: Worker | null = null;
  private ready = false;
  private initializing: Promise<void> | null = null;
  private nextReqId = 1;
  private customModels: CustomModel[] = [];
  private pending = new Map<
    number,
    { resolve: (data: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private lineWork = new Set<Promise<unknown>>();
  /** Ends when the lines that nobody needs any more are out of the model. */
  private leftover: Promise<void> | null = null;

  constructor(
    private name: string,
    private onProgress: (p: ModelProgress) => void,
    private onLog: (level: 'info' | 'warn' | 'error', scope: string, msg: string) => void,
    private script = 'ai-worker.js',
    private onFailure?: (reason: string) => void
  ) {}

  async ensure(): Promise<void> {
    if (this.worker && this.ready) return;
    if (this.initializing) return this.initializing;
    const startup = this.initialize();
    this.initializing = startup;
    try {
      await startup;
    } finally {
      if (this.initializing === startup) this.initializing = null;
    }
  }

  private async initialize(): Promise<void> {
    if (!this.worker) {
      const worker = new Worker(chrome.runtime.getURL(this.script), {
        type: 'module',
      });
      this.worker = worker;
      worker.onmessage = (evt: MessageEvent<WorkerResponse>) => {
        if (worker !== this.worker) return;
        const msg = evt.data;
        if (msg.type === 'PROGRESS') {
          this.onProgress(msg.progress);
          return;
        }
        const p = this.pending.get(msg.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error));
      };
      worker.onerror = (err) => this.fail(worker, err.message || `${this.name} crashed`);
      worker.onmessageerror = () => this.fail(worker, `${this.name} returned an unreadable message`);
    }

    if (!this.ready) {
      const worker = this.worker;
      await this.call({
        type: 'INIT_ENV',
        wasmBaseUrl: chrome.runtime.getURL('wasm/'),
      });
      if (worker !== this.worker) throw new WorkerResetError(`${this.name} reset`);
      this.ready = true;
      if (this.customModels.length > 0) this.setCustomModels(this.customModels);
      this.onLog('info', this.name, `${this.name} initialized (isolated heap)`);
    }
  }

  setCustomModels(models: CustomModel[]): void {
    this.customModels = models;
    if (this.isReady) {
      void this.call({ type: 'SET_CUSTOM_MODELS', models }).catch((err) => {
        if (!(err instanceof WorkerResetError)) this.onLog('error', this.name, String(err));
      });
    }
  }

  get isReady(): boolean {
    return Boolean(this.worker && this.ready);
  }

  /**
   * Called when a dub ends or gets other captions. The model stays loaded, so it may still work on
   * a line that nobody needs any more. New lines wait for that one instead of running beside it.
   */
  finishLineFirst(): void {
    if (this.lineWork.size === 0) return;
    const leftover = Promise.allSettled([...this.lineWork]).then(() => {
      if (this.leftover === leftover) this.leftover = null;
    });
    this.leftover = leftover;
  }

  /**
   * Terminates the worker completely so the browser OS immediately frees all
   * fragmented WASM/WebGPU buffers (critical when switching 2B-4B LLMs or recovering from Aborted()).
   */
  reset(reason: Error = new WorkerResetError(`${this.name} reset`)): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore terminate errors
      }
      this.worker = null;
    }
    this.ready = false;
    this.initializing = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(reason);
    }
    this.pending.clear();
  }

  private fail(worker: Worker, reason: string): void {
    if (worker !== this.worker) return;
    this.reset(new Error(reason));
    this.onLog('error', this.name, reason);
    this.onFailure?.(reason);
  }

  call<T>(payload: WorkerPayload, transfer?: Transferable[]): Promise<T> {
    if (!LINE_WORK.has(payload.type)) return this.post<T>(payload, transfer);
    const work = this.leftover
      ? this.postAfter<T>(this.leftover, payload, transfer)
      : this.post<T>(payload, transfer);
    this.lineWork.add(work);
    const forget = () => this.lineWork.delete(work);
    work.then(forget, forget);
    return work;
  }

  private async postAfter<T>(
    leftover: Promise<void>,
    payload: WorkerPayload,
    transfer?: Transferable[]
  ): Promise<T> {
    const { worker } = this;
    await leftover;
    if (worker !== this.worker) throw new WorkerResetError(`${this.name} reset`);
    return this.post<T>(payload, transfer);
  }

  private post<T>(payload: WorkerPayload, transfer?: Transferable[]): Promise<T> {
    const worker = this.worker;
    if (!worker) return Promise.reject(new WorkerResetError(`${this.name} is not running`));
    const id = this.nextReqId++;
    return new Promise<T>((resolve, reject) => {
      // Initializing a speaker or downloading a large model can take much longer than a line.
      const deadline = LINE_WORK.has(payload.type) || payload.type === 'MAKE_VOICE_PRINT'
        ? 120_000 : 15 * 60_000;
      const timer = setTimeout(() => {
        this.fail(worker, `${this.name} timed out on ${payload.type}`);
      }, deadline);
      this.pending.set(id, {
        resolve: resolve as (data: unknown) => void,
        reject,
        timer,
      });
      const req = { ...payload, id };
      try {
        worker.postMessage(req, transfer ?? []);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }
}
