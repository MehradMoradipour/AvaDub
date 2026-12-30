import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildGitHubIssueUrl,
  RingLogger,
  sanitizeLogText,
} from '../src/shared/logs/logger';
import { formatLogsAsReport } from '../src/shared/logs/support-report';
import { stripRepetitionLoops } from '../src/shared/persian/persian';

describe('Diagnostic ring logger, redaction, and anti-loop filter', () => {
  it('redacts accidental API keys and Bearer tokens from logs', () => {
    const raw = 'Error calling key AIzaSyB1234567890abcdefghijk and Bearer secret.token.123';
    const clean = sanitizeLogText(raw);
    expect(clean).not.toContain('AIzaSyB');
    expect(clean).not.toContain('secret.token.123');
    expect(clean).toContain('[REDACTED]');
  });

  it('redacts metadata before it enters the ring buffer', () => {
    const entry = new RingLogger().push('error', 'api', 'Failed x-goog-api-key: fake-value', {
      azureSpeechKey: 'fake-value', details: 'Bearer fake-value', status: 401,
    });
    expect(JSON.stringify(entry)).not.toContain('fake-value');
    expect(entry.data?.status).toBe(401);
  });

  it('keeps diagnostic metadata in the local report and out of the GitHub URL', () => {
    const logger = new RingLogger();
    logger.push('info', 'pipeline', 'Utterance completed', { asrMs: 420, mtMs: 910, ttsMs: 210 });
    const report = formatLogsAsReport({
      version: '0.1.0',
      browserUA: 'Brave/132',
      webgpu: true,
      autoMode: true,
      asrModel: 'onnx-community/whisper-base',
      mtModel: 'Xenova/nllb-200-distilled-600M',
      ttsModel: 'fa_IR-amir-medium',
      logs: logger.getAll(),
    });
    expect(report).toContain('asrMs=420');
    const url = buildGitHubIssueUrl();
    expect(url).toContain('https://github.com/MehradMoradipour/AvaDub/issues/new');
    expect(url).toContain('template=bug_report.yml');
    // The person can paste a reviewed excerpt into the optional logs field.
    const form = readFileSync('.github/ISSUE_TEMPLATE/bug_report.yml', 'utf8');
    expect(form).toContain('id: logs');
    expect([...new URL(url).searchParams.keys()]).toEqual(['template']);
  });

  it('copies only public model names, fixed event categories and safe measurements', () => {
    const logger = new RingLogger();
    logger.push('error', 'pipeline', 'Provider rejected private-phrase at https://private-link', {
      title: 'private-title', videoId: 'private-video', tabId: 81732, sourceText: 'private-speech',
      'private-label': 42, asrMs: 'private-field', ttsMs: 370, rate: 1.2,
    });
    logger.push('warn', 'private-scope', 'private-message');
    const report = formatLogsAsReport({
      version: '0.3.0', browserUA: 'Chrome/159.0.0.0 private-device', webgpu: true, autoMode: false,
      asrModel: 'onnx-community/whisper-base', mtModel: 'private-org/private-model',
      ttsModel: 'ava-parisa', logs: logger.getAll(),
    });
    expect(report).not.toMatch(/private-|81732|https:|tabId/);
    expect(report).toContain('Chrome 159');
    expect(report).toContain('onnx-community/whisper-base');
    expect(report).toContain('[ERROR] [pipeline]');
    expect(report).toContain('ttsMs=370');
    expect(report).toContain('rate=1.2');
    expect(logger.getAll()[0].message).toContain('private-phrase');
  });

  it('strips NLLB/Whisper multi-word repetition loops cleanly', () => {
    expect(stripRepetitionLoops('سلام و این و این و این و این')).toBe('سلام و این');
    expect(stripRepetitionLoops('این یک جمله عادی و سالم است')).toBe(
      'این یک جمله عادی و سالم است'
    );
  });
});
