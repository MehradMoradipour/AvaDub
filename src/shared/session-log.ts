import { sanitizeLogText } from './logger';
import type { HardwareTierId } from './types';

export const SESSION_LOG_STORAGE_KEY = 'avadub_session_log_v1';
export const MAX_STORED_SESSIONS = 50;
const MAX_ERRORS_PER_SESSION = 10;

/** Middle value and slowest 5 % of a list of timings. */
export interface TimingSummary {
  count: number;
  p50: number;
  p95: number;
}

export interface SessionDevice {
  browser: string;
  cores: number;
  memoryGB: number;
  webgpu: boolean;
  shaderF16: boolean;
}

export interface SessionInfo {
  appVersion: string;
  preset: HardwareTierId;
  sourceLang: string;
  targetLang: string;
  models: { hearing: string; translation: string; voice: string };
  device: SessionDevice;
}

/**
 * One dubbing session, stored only on the user's computer.
 * It holds no text, no video title, no address and no key.
 */
export interface SessionRecord extends SessionInfo {
  id: string;
  startedAt: string;
  durationSec: number;
  finished: boolean;
  source: 'none' | 'captions' | 'live-audio';
  modelLoadMs: number;
  firstLineMs: number | null;
  hearingMs: TimingSummary;
  translationMs: TimingSummary;
  voiceMs: TimingSummary;
  /** Seconds of work per second of speech. Below 1 keeps up with the video. */
  workPerSpeechSecond: number | null;
  bufferAheadSec: TimingSummary;
  lines: { spoken: number; skipped: number; late: number };
  speedUp: TimingSummary;
  errors: string[];
}

export function summarize(values: number[], digits = 0): TimingSummary {
  if (values.length === 0) return { count: 0, p50: 0, p95: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => {
    const value = sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  };
  return { count: sorted.length, p50: at(0.5), p95: at(0.95) };
}

/** "Chrome 147" is enough to compare sessions; the full user agent is not stored. */
export function describeBrowser(userAgent: string, isBrave = false): string {
  const match = userAgent.match(/(Edg|OPR|Chrome)\/(\d+)/);
  if (!match) return 'unknown';
  const name = isBrave ? 'Brave' : userAgent.includes('Edg/') ? 'Edge' : 'Chrome';
  return `${name} ${match[2]}`;
}

export class SessionRecorder {
  private readonly startedAtMs: number;
  private readonly id: string;
  private source: SessionRecord['source'] = 'none';
  private modelLoadMs = 0;
  private firstLineMs: number | null = null;
  private hearing: number[] = [];
  private translation: number[] = [];
  private voice: number[] = [];
  private buffer: number[] = [];
  private speedUps: number[] = [];
  private workMs = 0;
  private speechMs = 0;
  private spoken = 0;
  private skipped = 0;
  private late = 0;
  private errors: string[] = [];

  constructor(
    private readonly info: SessionInfo,
    now = Date.now()
  ) {
    this.startedAtMs = now;
    this.id = `s-${now.toString(36)}`;
  }

  setSource(source: SessionRecord['source']): void {
    this.source = source;
  }

  addModelLoad(ms: number): void {
    this.modelLoadMs += ms;
  }

  /** One prepared line: time per step, length of the original speech, and voice speed used. */
  addLine(line: {
    hearingMs?: number;
    translationMs: number;
    voiceMs: number;
    speechMs: number;
    speedUp: number;
  }): void {
    if (line.hearingMs) this.hearing.push(line.hearingMs);
    this.translation.push(line.translationMs);
    if (line.voiceMs > 0) {
      this.voice.push(line.voiceMs);
      this.speedUps.push(line.speedUp);
    }
    if (line.speechMs > 0) {
      this.workMs += (line.hearingMs ?? 0) + line.translationMs + line.voiceMs;
      this.speechMs += line.speechMs;
    }
  }

  addSpoken(now = Date.now()): void {
    this.spoken += 1;
    this.firstLineMs ??= now - this.startedAtMs;
  }

  addSkipped(): void {
    this.skipped += 1;
  }

  addLate(count: number): void {
    this.late += count;
  }

  addBufferSample(seconds: number): void {
    this.buffer.push(seconds);
  }

  addError(message: string): void {
    const text = sanitizeLogText(message).slice(0, 200);
    if (this.errors.length < MAX_ERRORS_PER_SESSION && !this.errors.includes(text)) {
      this.errors.push(text);
    }
  }

  toRecord(finished: boolean, now = Date.now()): SessionRecord {
    return {
      ...this.info,
      id: this.id,
      startedAt: new Date(this.startedAtMs).toISOString(),
      durationSec: Math.round((now - this.startedAtMs) / 1000),
      finished,
      source: this.source,
      modelLoadMs: Math.round(this.modelLoadMs),
      firstLineMs: this.firstLineMs,
      hearingMs: summarize(this.hearing),
      translationMs: summarize(this.translation),
      voiceMs: summarize(this.voice),
      workPerSpeechSecond:
        this.speechMs > 0 ? Math.round((this.workMs / this.speechMs) * 100) / 100 : null,
      bufferAheadSec: summarize(this.buffer),
      lines: { spoken: this.spoken, skipped: this.skipped, late: this.late },
      speedUp: summarize(this.speedUps, 2),
      errors: [...this.errors],
    };
  }
}

/** Adds the record, or replaces an earlier state of the same session. Newest first. */
export function upsertSession(
  list: SessionRecord[],
  record: SessionRecord,
  max = MAX_STORED_SESSIONS
): SessionRecord[] {
  return [record, ...list.filter((item) => item.id !== record.id)].slice(0, max);
}
