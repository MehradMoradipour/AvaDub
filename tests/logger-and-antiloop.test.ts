import { describe, expect, it } from 'vitest';
import {
  buildGitHubIssueUrl,
  formatLogsAsReport,
  RingLogger,
  sanitizeLogText,
} from '../src/shared/logger';
import { stripRepetitionLoops } from '../src/shared/persian';

describe('Diagnostic ring logger, redaction, and anti-loop filter', () => {
  it('redacts accidental API keys and Bearer tokens from logs', () => {
    const raw = 'Error calling key AIzaSyB1234567890abcdefghijk and Bearer secret.token.123';
    const clean = sanitizeLogText(raw);
    expect(clean).not.toContain('AIzaSyB');
    expect(clean).not.toContain('secret.token.123');
    expect(clean).toContain('[REDACTED]');
  });

  it('builds a valid pre-filled GitHub bug report URL with diagnostic metadata', () => {
    const logger = new RingLogger();
    logger.push('info', 'pipeline', 'Utterance completed', { asrMs: 420, mtMs: 910, ttsMs: 210 });
    const report = formatLogsAsReport({
      version: '0.1.0',
      browserUA: 'Brave/132',
      webgpu: true,
      tier: 'balanced',
      asrModel: 'onnx-community/whisper-base',
      mtModel: 'Xenova/nllb-200-distilled-600M',
      ttsModel: 'fa_IR-amir-medium',
      logs: logger.getAll(),
    });
    expect(report).toContain('asrMs=420');
    const url = buildGitHubIssueUrl('[Bug]: Test', report);
    expect(url).toContain('https://github.com/MehradMoradipour/AvaDub/issues/new');
    expect(url).toContain('template=bug_report.yml');
  });

  it('strips NLLB/Whisper multi-word repetition loops cleanly', () => {
    expect(stripRepetitionLoops('سلام و این و این و این و این')).toBe('سلام و این');
    expect(stripRepetitionLoops('این یک جمله عادی و سالم است')).toBe(
      'این یک جمله عادی و سالم است'
    );
  });
});
