import { publicModelId } from '../models/find-model';
import { type LogEntry, reportScope } from './logger';
import { describeBrowser, type SessionRecord, type TimingSummary } from './session-log';

const MEASUREMENTS = new Set([
  'asrMs', 'mtMs', 'ttsMs', 'totalMs', 'rate', 'audioBytes', 'cues', 'glossaryTerms',
  'webgpu', 'shaderF16', 'cores', 'cachedMB', 'autoPause', 'smartSync',
]);

const publicVersion = (value: string) => /^\d+(?:\.\d+){1,3}$/.test(value) ? value : 'unknown';

/** Free-form messages can include provider responses and dialogue, even after key redaction. */
export function formatLogsAsReport(params: {
  version: string;
  browserUA: string;
  isBrave?: boolean;
  webgpu: boolean;
  autoMode: boolean;
  asrModel: string;
  mtModel: string;
  ttsModel: string;
  logs: LogEntry[];
}): string {
  const header = [
    `AvaDub Version: ${publicVersion(params.version)}`,
    `Browser: ${describeBrowser(params.browserUA, params.isBrave)}`,
    `Hardware: WebGPU=${params.webgpu ? 'Yes' : 'No'}`,
    `Auto: ${params.autoMode ? 'on' : 'off'}`,
    `Models: ASR=${publicModelId(params.asrModel)} | MT=${publicModelId(params.mtModel)} | TTS=${publicModelId(params.ttsModel)}`,
    '--- Recent Events ---',
  ];
  const lines = params.logs.slice(-40).map(({ ts, level, scope, data }) => {
    const time = new Date(ts).toISOString().slice(11, 23);
    const severity = level === 'error' ? 'ERROR' : level === 'warn' ? 'WARN' : 'INFO';
    const values = Object.entries(data ?? {})
      .filter(([key, value]) => MEASUREMENTS.has(key) &&
        (typeof value === 'boolean' || Number.isFinite(value)))
      .map(([key, value]) => `${key}=${value}`);
    return [`[${time}] [${severity}] [${reportScope(scope)}]`, ...values].join(' ');
  });
  return [...header, ...lines].join('\n');
}

const finiteOrZero = (value: number) => Number.isFinite(value) ? value : 0;
const timing = ({ count, p50, p95 }: TimingSummary): TimingSummary =>
  ({ count: finiteOrZero(count), p50: finiteOrZero(p50), p95: finiteOrZero(p95) });
const language = (value: string) => /^(auto|[a-z]{2,3})$/.test(value) ? value : 'unknown';

/** Project only known fields. Old sessions can contain provider messages and private model IDs. */
export function sessionForExport(s: SessionRecord): SessionRecord {
  const { hearing, translation, voice } = s.models;
  const { browser, cores, memoryGB, webgpu, shaderF16 } = s.device;
  const started = Date.parse(s.startedAt);
  return {
    id: Number.isFinite(started) ? `s-${started.toString(36)}` : 'unknown',
    startedAt: Number.isFinite(started) ? new Date(started).toISOString() : 'unknown',
    appVersion: publicVersion(s.appVersion),
    preset: s.preset === 'auto' ? 'auto' : 'manual',
    sourceLang: language(s.sourceLang),
    targetLang: language(s.targetLang),
    models: {
      hearing: publicModelId(hearing),
      translation: publicModelId(translation),
      voice: publicModelId(voice),
    },
    device: {
      browser: /^(Chrome|Brave|Edge) \d+$/.test(browser) ? browser : 'unknown',
      cores: finiteOrZero(cores),
      memoryGB: finiteOrZero(memoryGB),
      webgpu: Boolean(webgpu),
      shaderF16: Boolean(shaderF16),
    },
    durationSec: finiteOrZero(s.durationSec),
    finished: Boolean(s.finished),
    source: s.source === 'captions' || s.source === 'live-audio' ? s.source : 'none',
    modelLoadMs: finiteOrZero(s.modelLoadMs),
    firstLineMs: s.firstLineMs === null ? null : finiteOrZero(s.firstLineMs),
    hearingMs: timing(s.hearingMs),
    translationMs: timing(s.translationMs),
    voiceMs: timing(s.voiceMs),
    workPerSpeechSecond: s.workPerSpeechSecond === null ? null : finiteOrZero(s.workPerSpeechSecond),
    bufferAheadSec: timing(s.bufferAheadSec),
    lines: {
      spoken: finiteOrZero(s.lines.spoken),
      skipped: finiteOrZero(s.lines.skipped),
      late: finiteOrZero(s.lines.late),
    },
    speedUp: timing(s.speedUp),
    errors: s.errors.map(error => reportScope(error.split(':', 1)[0])),
  };
}
