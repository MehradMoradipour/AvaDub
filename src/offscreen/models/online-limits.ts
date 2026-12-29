import { parseGeminiRateLimit } from '../../engines/online/gemini-engine';
import type { ApiUsageStats } from '../../shared/types';
import type { Engine } from '../engine';

/** Counts the requests to online services, and pauses Gemini when it reaches a limit. */
export class OnlineLimits {
  private apiCallTimestamps: number[] = [];
  apiUsage: ApiUsageStats = {
    provider: 'local',
    model: '',
    requestsSession: 0,
    requestsLastMin: 0,
    dailyLimitHit: false,
    cooldownUntilMs: 0,
    rateLimitMessage: '',
    autoFallbackActive: false,
  };
  geminiTextCooldownUntil = 0;
  geminiTtsDailyBlocked = false;

  constructor(private readonly engine: Engine) {}

  /** A new key or another model starts without the limits of the old one. */
  reset(): void {
    this.geminiTextCooldownUntil = 0;
    this.geminiTtsDailyBlocked = false;
    this.apiUsage = {
      ...this.apiUsage,
      dailyLimitHit: false,
      cooldownUntilMs: 0,
      rateLimitMessage: '',
      autoFallbackActive: false,
    };
    this.engine.report.emitState({ apiUsage: { ...this.apiUsage } });
  }

  recordApiCall(provider: string, model: string): void {
    const now = Date.now();
    this.apiCallTimestamps.push(now);
    const cutoff = now - 60_000;
    while (this.apiCallTimestamps.length > 0 && this.apiCallTimestamps[0] < cutoff) {
      this.apiCallTimestamps.shift();
    }
    this.apiUsage = {
      ...this.apiUsage,
      provider,
      model,
      requestsSession: this.apiUsage.requestsSession + 1,
      requestsLastMin: this.apiCallTimestamps.length,
    };
    this.engine.report.emitState({ apiUsage: { ...this.apiUsage } });
  }

  handleGeminiFailure(stage: 'asr' | 'mt' | 'tts', rawMessage: string): boolean {
    const parsed = parseGeminiRateLimit(rawMessage);
    if (!parsed.isRateLimit) return false;

    if (stage === 'tts' && parsed.isDailyLimit) {
      this.geminiTtsDailyBlocked = true;
      const available = this.engine.voices.hasOfflineVoice();
      this.apiUsage = {
        ...this.apiUsage,
        dailyLimitHit: true,
        autoFallbackActive: available,
        rateLimitMessage: available
          ? `${parsed.shortReason} — switched to the installed voice`
          : `${parsed.shortReason} — choose a local voice in Models to continue dubbing`,
      };
      this.engine.report.log('warn', 'api', this.apiUsage.rateLimitMessage);
      this.engine.report.emitState({ apiUsage: { ...this.apiUsage } });
      return true;
    }

    const waitSec = Math.max(5, parsed.retryAfterSec);
    this.geminiTextCooldownUntil = Date.now() + waitSec * 1000;
    this.apiUsage = {
      ...this.apiUsage,
      dailyLimitHit: parsed.isDailyLimit,
      cooldownUntilMs: this.geminiTextCooldownUntil,
      rateLimitMessage: parsed.shortReason,
    };
    this.engine.report.log(
      'warn',
      'api',
      `Circuit breaker paused Gemini for ${waitSec}s: ${parsed.shortReason}`
    );
    this.engine.report.emitState({ apiUsage: { ...this.apiUsage } });
    return true;
  }
}
