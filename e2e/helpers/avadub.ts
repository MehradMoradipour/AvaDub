import { expect, type Page } from '@playwright/test';
import type { RuntimeMessage } from '../../src/shared/messages';
import type { AvaDubSettings } from '../../src/shared/settings';
import type { ExtensionStateSnapshot } from '../../src/shared/types';
import { EXTENSION_ID, openBrowser, type Browser } from './browser';
import { Target } from './target';
import { YOUTUBE } from './video-page';

const extensionUrl = `chrome-extension://${EXTENSION_ID}`;

interface Clip {
  /** Length in seconds as the person hears it. */
  seconds: number;
  /** Changes of sign per second. Differs from voice to voice. */
  crossings: number;
}

interface WorkerCall {
  type: string;
  [key: string]: unknown;
}

/** What the engine really did. The recorder in the engine page fills it. */
interface Recording {
  clips: Clip[];
  volumes: number[];
  calls: WorkerCall[];
}

type Recorder = { clips: Clip[]; calls: WorkerCall[]; gains: GainNode[] };

/** Notes every sound that is played, every volume and every task for the models. */
function installRecorder(): void {
  const scope = globalThis as unknown as { recorder?: Recorder };
  if (scope.recorder) return;
  const recorder: Recorder = { clips: [], calls: [], gains: [] };
  scope.recorder = recorder;

  const { createGain } = BaseAudioContext.prototype;
  BaseAudioContext.prototype.createGain = function (this: BaseAudioContext) {
    const gain = createGain.call(this);
    recorder.gains.push(gain);
    return gain;
  };
  const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...times) {
    const { duration } = this.buffer!;
    const samples = this.buffer!.getChannelData(0);
    let changes = 0;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i] > 0 !== samples[i - 1] > 0) changes++;
    }
    recorder.clips.push({
      seconds: duration / this.playbackRate.value,
      crossings: Math.round(changes / duration),
    });
    start.apply(this, times);
  };
  const { postMessage } = Worker.prototype;
  Worker.prototype.postMessage = function (this: Worker, message: WorkerCall, ...rest: unknown[]) {
    const isShort = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value);
    recorder.calls.push(
      Object.fromEntries(Object.entries(message).filter(([, value]) => isShort(value))) as WorkerCall
    );
    (postMessage as (...args: unknown[]) => void).call(this, message, ...rest);
  } as typeof postMessage;
}

/** The extension in a real browser, with its settings page and a video next to it. */
export class AvaDub {
  readonly errors: string[] = [];
  video!: Page;
  settings!: Page;
  engine!: Target;

  private constructor(readonly browser: Browser) {
    browser.context.on('weberror', (error) => {
      // The test video page is not ours
      if (!error.page()?.url().startsWith(YOUTUBE)) this.errors.push(error.error().message);
    });
  }

  static async open(
    changes: Partial<AvaDubSettings>,
    withModels: boolean,
    profile?: string
  ): Promise<AvaDub> {
    const app = new AvaDub(await openBrowser(profile, withModels));
    app.settings = await app.browser.context.newPage();
    await app.openSettings();
    await app.change({ uiLanguage: 'en', ...changes });
    // Starts the engine page, which the recorder needs
    await app.send({ type: 'AVADUB_DETECT_HARDWARE' });
    await app.attachRecorder();
    return app;
  }

  /** Attach to the current engine. An existing recorder keeps its entire history. */
  async attachRecorder(): Promise<void> {
    this.engine?.close();
    this.engine = await Target.attach(this.browser.debugUrl, `${extensionUrl}/offscreen.html`);
    await this.engine.evaluate(installRecorder);
  }

  async openSettings(pane = 'general'): Promise<void> {
    await this.settings.goto('about:blank');
    await this.settings.goto(
      `${extensionUrl}/popup.html?page=settings#${pane}`
    );
    await expect(this.settings.locator('#pane-title')).not.toBeEmpty();
  }

  async openVideo(id = 'with-captions'): Promise<void> {
    this.video = await this.browser.context.newPage();
    await this.video.goto(`${YOUTUBE}/watch?v=${id}`);
  }

  /** Opens the real popup, as a click on the toolbar button does, over the page in front. */
  async openPopup(): Promise<Target> {
    // On Windows a popup that just closed can still occupy the toolbar for a moment.
    await expect.poll(() => this.browser.background.evaluate(async () =>
      (await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.POPUP] })).length
    )).toBe(0);
    await this.browser.background.evaluate(() => chrome.action.openPopup());
    const popup = await Target.attach(this.browser.debugUrl, `${extensionUrl}/quick.html`);
    await expect
      .poll(() => popup.evaluate(() => {
        const toggle = document.querySelector<HTMLButtonElement>('#toggle');
        return toggle && !toggle.disabled && toggle.textContent;
      }))
      .toBeTruthy();
    return popup;
  }

  send<T = unknown>(message: RuntimeMessage): Promise<T> {
    return this.settings.evaluate(
      (sent) => chrome.runtime.sendMessage(sent) as Promise<never>,
      message
    );
  }

  /** Changes settings without a control. Tests of a control click the control instead. */
  async change(settings: Partial<AvaDubSettings>): Promise<void> {
    await this.send({ type: 'AVADUB_UPDATE_SETTINGS', settings });
  }

  getState(): Promise<{ state: ExtensionStateSnapshot; settings: AvaDubSettings }> {
    return this.send({ type: 'AVADUB_GET_STATE' });
  }

  getRecording(): Promise<Recording> {
    return this.engine.evaluate(() => {
      const { recorder } = globalThis as unknown as { recorder: Recorder };
      return {
        clips: recorder.clips,
        calls: recorder.calls,
        volumes: recorder.gains.map(({ gain }) => Math.round(gain.value * 100) / 100),
      };
    });
  }

  async getCalls(type: string): Promise<WorkerCall[]> {
    return (await this.getRecording()).calls.filter((call) => call.type === type);
  }

  /** Starts the dub of the open video and waits until the given number of lines was shown. */
  async startDub(lines = 1, timeout?: number): Promise<void> {
    await this.video.bringToFront();
    const tabId = await this.browser.background.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      return tab.id!;
    }, this.video.url());
    const { settings } = await this.getState();
    const answer = await this.send<{ ok: boolean }>({ type: 'AVADUB_START_TAB', tabId, settings });
    expect(answer).toMatchObject({ ok: true });
    await this.waitForLines(lines, timeout);
  }

  async waitForLines(count: number, timeout = 60_000): Promise<void> {
    await expect
      .poll(async () => (await this.getState()).state.recentSubtitles.length, { timeout })
      .toBeGreaterThanOrEqual(count);
  }

  /** Waits until this many more sounds were played. */
  async waitForClips(more = 1, timeout = 40_000): Promise<void> {
    const before = (await this.getRecording()).clips.length;
    await expect
      .poll(async () => (await this.getRecording()).clips.length, { timeout })
      .toBeGreaterThanOrEqual(before + more);
  }

  /** The subtitle box and the buttons on the video. */
  getOverlay(): Promise<{
    isBoxVisible: boolean;
    isBarVisible: boolean;
    translated: string;
    source: string;
    isSourceVisible: boolean;
    fontSize: string;
    fontFamily: string;
  }> {
    return this.video.evaluate(() => {
      const root = document.getElementById('avadub-subtitle-overlay-host')!.shadowRoot!;
      const get = (name: string) => root.querySelector<HTMLElement>(`.avadub-${name}`)!;
      const isVisible = (name: string) => getComputedStyle(get(name)).display !== 'none';
      return {
        isBoxVisible: isVisible('box'),
        isBarVisible: isVisible('pill'),
        translated: get('translated').textContent ?? '',
        source: get('source').textContent ?? '',
        isSourceVisible: isVisible('source'),
        fontSize: getComputedStyle(get('translated')).fontSize,
        fontFamily: getComputedStyle(get('box')).fontFamily,
      };
    });
  }

  /** Clicks a button on the video, found by its text. */
  async clickOverlay(name: string): Promise<void> {
    await this.video
      .locator('#avadub-subtitle-overlay-host button', { hasText: name })
      .click();
  }

  isVideoPaused(): Promise<boolean> {
    return this.video.evaluate(() => document.querySelector('video')!.paused);
  }

  async close(): Promise<void> {
    this.engine?.close();
    await this.browser.close();
  }
}
