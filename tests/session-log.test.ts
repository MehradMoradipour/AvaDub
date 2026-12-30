import { describe, expect, it } from 'vitest';
import { sessionForExport } from '../src/shared/logs/support-report';
import {
  describeBrowser,
  type SessionInfo,
  SessionRecorder,
  summarize,
  upsertSession,
} from '../src/shared/logs/session-log';

const INFO: SessionInfo = {
  appVersion: '0.3.0',
  preset: 'auto',
  sourceLang: 'en',
  targetLang: 'fa',
  models: { hearing: 'whisper', translation: 'nllb', voice: 'mana' },
  device: { browser: 'Chrome 147', cores: 4, memoryGB: 8, webgpu: false, shaderF16: false },
};

describe('Session log', () => {
  it('exports measurements without private fields from earlier sessions', () => {
    const old = {
      ...new SessionRecorder(INFO, 1000).toRecord(true, 4000),
      id: 'private-video', title: 'private-title',
      device: { ...INFO.device, userAgent: 'private-agent' },
      models: { hearing: 'private-org/private-model', translation: 'firefox-en-fa', voice: 'off' },
      errors: ['api: provider echoed private-speech', 'private-key'],
      translationMs: { count: 2, p50: 300, p95: 800, extra: 'private-text' },
    };
    const exported = sessionForExport(old);
    expect(JSON.stringify(exported)).not.toContain('private-');
    expect(exported.errors).toEqual(['api', 'other']);
    expect(exported.models).toEqual({ hearing: 'custom', translation: 'firefox-en-fa', voice: 'off' });
    expect(exported.translationMs).toEqual({ count: 2, p50: 300, p95: 800 });
    expect(exported.durationSec).toBe(3);
    expect(old.errors[0]).toContain('private-speech');
  });

  it('summarizes timings with the middle value and the slowest 5 percent', () => {
    expect(summarize([])).toEqual({ count: 0, p50: 0, p95: 0 });
    expect(summarize([30, 10, 20])).toEqual({ count: 3, p50: 20, p95: 30 });
    expect(summarize([1.236], 2)).toEqual({ count: 1, p50: 1.24, p95: 1.24 });
  });

  it('records whether the computer keeps up with the video', () => {
    const recorder = new SessionRecorder(INFO, 1000);
    recorder.setSource('captions');
    recorder.addModelLoad(2500);
    recorder.addLine({ translationMs: 400, voiceMs: 200, speechMs: 3000, speedUp: 1.1 });
    recorder.addLine({ translationMs: 600, voiceMs: 300, speechMs: 2000, speedUp: 1.3 });
    recorder.addSpoken(9000);
    recorder.addSpoken(12000);
    recorder.addSkipped();
    recorder.addLate(2);

    const record = recorder.toRecord(true, 61000);
    expect(record.workPerSpeechSecond).toBe(0.3);
    expect(record.firstLineMs).toBe(8000);
    expect(record.durationSec).toBe(60);
    expect(record.lines).toEqual({ spoken: 2, skipped: 1, late: 2 });
    expect(record.translationMs).toEqual({ count: 2, p50: 400, p95: 600 });
    expect(record.finished).toBe(true);
  });

  it('keeps few different errors and hides keys in them', () => {
    const recorder = new SessionRecorder(INFO, 0);
    const key = `AIza${'x'.repeat(35)}`;
    recorder.addError(`request failed for ${key}`);
    for (let i = 0; i < 30; i++) recorder.addError(`error ${i % 15}`);
    const { errors } = recorder.toRecord(false, 1);
    expect(errors).toHaveLength(10);
    expect(errors.join()).not.toContain(key);
  });

  it('replaces the earlier state of a session and keeps the newest', () => {
    const at = (time: number) => new SessionRecorder(INFO, time).toRecord(false, time);
    let list = upsertSession([], at(1), 2);
    list = upsertSession(list, at(2), 2);
    list = upsertSession(list, { ...at(2), finished: true }, 2);
    expect(list).toHaveLength(2);
    expect(list[0].finished).toBe(true);
    expect(upsertSession(list, at(3), 2).map((item) => item.id)).toEqual([at(3).id, at(2).id]);
  });

  it('stores only the browser name and main version', () => {
    const ua = 'Mozilla/5.0 (X11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
    expect(describeBrowser(ua)).toBe('Chrome 147');
    expect(describeBrowser(ua, true)).toBe('Brave 147');
    expect(describeBrowser(`${ua} Edg/147.0.1.2`)).toMatch(/^Edge 147$/);
    expect(describeBrowser('something else')).toBe('unknown');
  });
});
