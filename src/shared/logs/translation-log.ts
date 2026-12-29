import type { PipelineStage } from '../types';

export const TRANSLATION_LOG_STORAGE_KEY = 'avadub_translation_log_v1';
const MAX_LINES = 2000;
const MAX_COMPARED_LINES = 40;

export interface LoggedTranslation {
  text: string;
  ms: number;
}

export interface TranslationLogLine {
  /** Position in the video. */
  atSec: number;
  source: string;
  /** What each model made of the line, by model id. */
  translations: Record<string, LoggedTranslation>;
}

/**
 * The lines of one video with their translations, for judging the models. It exists only in
 * developer mode and stays on the user's computer.
 */
export interface TranslationLog {
  kind: 'avadub-translation-log';
  appVersion: string;
  createdAt: string;
  video: { id: string; title: string; glossary: string[] };
  sourceLang: string;
  targetLang: string;
  models: Record<PipelineStage, string>;
  device: { cores: number; memoryGB: number; webgpu: boolean };
  lines: TranslationLogLine[];
}

export interface ComparisonState {
  phase: 'idle' | 'running' | 'done' | 'error';
  modelId: string;
  done: number;
  total: number;
}

export const NO_COMPARISON: ComparisonState = { phase: 'idle', modelId: '', done: 0, total: 0 };

export function addTranslation(
  log: TranslationLog,
  line: { atMs: number; source: string },
  modelId: string,
  translation: LoggedTranslation
): void {
  const atSec = Math.round(line.atMs / 100) / 10;
  // A line is translated again after the viewer jumps back
  const known = log.lines.find((entry) => entry.atSec === atSec && entry.source === line.source);
  if (known) known.translations[modelId] = translation;
  else if (log.lines.length < MAX_LINES) {
    log.lines.push({ atSec, source: line.source, translations: { [modelId]: translation } });
  }
}

/** Lines from the middle of the video, in order, so that they still tell a story. */
export function pickLinesToCompare(log: TranslationLog): TranslationLogLine[] {
  const start = Math.max(0, Math.floor((log.lines.length - MAX_COMPARED_LINES) / 2));
  return log.lines.slice(start, start + MAX_COMPARED_LINES);
}

/** For example "AvaDub/translation-2026-12-28-1412-dQw4w9WgXcQ.json" in the download folder. */
export function getLogFileName(log: TranslationLog): string {
  const time = log.createdAt.slice(0, 16).replace('T', '-').replace(':', '');
  return `AvaDub/translation-${time}-${log.video.id.replace(/[^\w-]/g, '') || 'video'}.json`;
}
