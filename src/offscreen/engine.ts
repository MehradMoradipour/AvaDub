import { setCustomModels } from '../shared/models/tiers';
import type { AvaDubSettings } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';
import { TabSound } from './capture/tab-sound';
import { LiveDub } from './dub/live-dub';
import { LinePlayer } from './dub/play-lines';
import { LinePreparer } from './dub/prepare-lines';
import { Speech } from './dub/speak';
import { Translator } from './dub/translate';
import { WatchedVideo } from './dub/watched-video';
import { DubLogs } from './logs';
import { ModelLoader } from './models/load-models';
import { ModelMemory } from './models/model-memory';
import { OnlineLimits } from './models/online-limits';
import { Report } from './report';
import { DubSession } from './session';
import { AutoTest } from './tools/auto-test';
import { ModelComparison } from './tools/compare-models';
import { Samples } from './tools/samples';
import { VoiceChoice } from './voices/voice-choice';

/**
 * The dub engine. It runs in a hidden page, next to the workers with the AI models. Every part has
 * one job and keeps its own values. The parts reach each other through the engine, which holds only
 * what all of them need.
 */
export class Engine {
  readonly session = new DubSession(this);
  readonly tabSound = new TabSound(this);
  readonly video = new WatchedVideo(this);
  readonly preparer = new LinePreparer(this);
  readonly player = new LinePlayer(this);
  readonly liveDub = new LiveDub(this);
  readonly voices = new VoiceChoice(this);
  readonly translator = new Translator(this);
  readonly speech = new Speech(this);
  readonly loader = new ModelLoader(this);
  readonly modelMemory = new ModelMemory(this);
  readonly autoTest = new AutoTest(this);
  readonly modelComparison = new ModelComparison(this);
  readonly samples = new Samples(this);
  readonly limits = new OnlineLimits(this);
  readonly logs = new DubLogs(this);
  readonly report = new Report(this);

  private currentSettings: AvaDubSettings = { ...DEFAULT_SETTINGS };
  isRunning = false;
  activeTabId: number | null = null;
  activeSessionToken = 0;

  get settings(): AvaDubSettings {
    return this.currentSettings;
  }

  set settings(settings: AvaDubSettings) {
    const { customModels } = settings;
    const changed = JSON.stringify(customModels) !== JSON.stringify(this.settings.customModels);
    this.currentSettings = settings;
    if (!changed) return;
    setCustomModels(customModels);
    this.loader.asrWorker.setCustomModels(customModels);
    this.loader.mtWorker.setCustomModels(customModels);
  }

  shouldDub(): boolean {
    return this.settings.outputMode !== 'subtitles' && this.settings.enableDubbing;
  }

  /** The check it returns is true as soon as the dub that runs now has ended. */
  watchSession(): () => boolean {
    const { activeSessionToken, isRunning } = this;
    // Work outside a dub, such as the comparison of models, does not end with one
    return () => isRunning && activeSessionToken !== this.activeSessionToken;
  }
}
