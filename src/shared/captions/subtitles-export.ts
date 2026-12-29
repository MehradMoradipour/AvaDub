import type { SubtitlePayload } from '../types';

function pad(n: number, len = 2): string {
  return String(Math.max(0, Math.floor(n))).padStart(len, '0');
}

export function formatSubtitleTime(ms: number, decimalSep: ',' | '.' = ','): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3600000);
  const minutes = Math.floor((clamped % 3600000) / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${decimalSep}${pad(millis, 3)}`;
}

/**
 * Exports chronological session subtitles into standard SubRip (.srt) format.
 */
export function exportSubtitlesToSrt(
  items: SubtitlePayload[],
  includeSource = false
): string {
  if (!items.length) return '';
  const ordered = [...items].sort((a, b) => a.timestamp - b.timestamp);
  const origin = ordered[0].timestamp;

  return ordered
    .map((item, idx) => {
      const startMs = Math.max(0, item.timestamp - origin);
      const nextStartMs =
        idx + 1 < ordered.length ? ordered[idx + 1].timestamp - origin : startMs + 4000;
      const durationMs = Math.max(1500, Math.min(6000, nextStartMs - startMs - 100));
      const endMs = startMs + durationMs;
      const lines = [item.translatedText.trim()];
      if (includeSource && item.sourceText.trim()) {
        lines.push(item.sourceText.trim());
      }
      return `${idx + 1}\n${formatSubtitleTime(startMs, ',')} --> ${formatSubtitleTime(endMs, ',')}\n${lines.join('\n')}`;
    })
    .join('\n\n')
    .concat('\n');
}

/**
 * Exports chronological session subtitles into WebVTT (.vtt) format.
 */
export function exportSubtitlesToVtt(
  items: SubtitlePayload[],
  includeSource = false
): string {
  if (!items.length) return 'WEBVTT\n';
  const ordered = [...items].sort((a, b) => a.timestamp - b.timestamp);
  const origin = ordered[0].timestamp;

  const cues = ordered.map((item, idx) => {
    const startMs = Math.max(0, item.timestamp - origin);
    const nextStartMs =
      idx + 1 < ordered.length ? ordered[idx + 1].timestamp - origin : startMs + 4000;
    const durationMs = Math.max(1500, Math.min(6000, nextStartMs - startMs - 100));
    const endMs = startMs + durationMs;
    const lines = [item.translatedText.trim()];
    if (includeSource && item.sourceText.trim()) {
      lines.push(item.sourceText.trim());
    }
    return `${formatSubtitleTime(startMs, '.')} --> ${formatSubtitleTime(endMs, '.')}\n${lines.join('\n')}`;
  });

  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}
