import { describe, expect, it } from 'vitest';
import {
  addTranslation,
  getLogFileName,
  pickLinesToCompare,
  type TranslationLog,
} from '../src/shared/logs/translation-log';

function createLog(): TranslationLog {
  return {
    kind: 'avadub-translation-log',
    appVersion: '0.3.0',
    createdAt: '2026-12-28T14:12:05.000Z',
    video: { id: 'dQw4w9WgXcQ', title: 'A video', glossary: [] },
    sourceLang: 'en',
    targetLang: 'fa',
    models: { asr: 'captions', mt: 'small', tts: 'mana' },
    device: { cores: 4, memoryGB: 8, webgpu: false },
    lines: [],
  };
}

describe('Translation log', () => {
  it('puts the translations of several models next to each other', () => {
    const log = createLog();
    const line = { atMs: 12340, source: 'Hello' };
    addTranslation(log, line, 'small', { text: 'سلام', ms: 20 });
    addTranslation(log, line, 'large', { text: 'سلام!', ms: 900 });
    addTranslation(log, { atMs: 15000, source: 'Hello' }, 'small', { text: 'سلام', ms: 21 });
    expect(log.lines).toHaveLength(2);
    expect(log.lines[0]).toMatchObject({
      atSec: 12.3,
      translations: { small: { ms: 20 }, large: { ms: 900 } },
    });
  });

  it('compares a run of lines from the middle of the video', () => {
    const log = createLog();
    for (let i = 0; i < 100; i++) {
      addTranslation(log, { atMs: i * 1000, source: `Line ${i}` }, 'small', { text: '', ms: 1 });
    }
    const lines = pickLinesToCompare(log);
    expect(lines).toHaveLength(40);
    expect(lines[0].source).toBe('Line 30');
  });

  it('names the file after the time and the video', () => {
    expect(getLogFileName(createLog())).toBe(
      'AvaDub/translation-2026-12-28-1412-dQw4w9WgXcQ.json'
    );
  });
});
