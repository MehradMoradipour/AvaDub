export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  ts: number;
  level: LogLevel;
  scope: string;
  message: string;
  data?: Record<string, string | number | boolean | null | undefined>;
}

const MAX_LOGS = 180;
const REPO_ISSUES_URL = 'https://github.com/MehradMoradipour/AvaDub/issues/new';

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[0-9A-Za-z\-_]{16,}/g,
  /sk_[0-9a-fA-F]{20,}/g,
  /Bearer\s+[0-9A-Za-z\-_.]+/gi,
  /([?&]key=)[^&\s"']+/gi,
  /((?:xi-api-key|x-goog-api-key|ocp-apim-subscription-key)\s*[:=]\s*)[^\s,"']+/gi,
];

export function sanitizeLogText(input: string): string {
  let out = input;
  for (const pat of SECRET_PATTERNS) {
    out = out.replace(pat, (_match, prefix) =>
      typeof prefix === 'string' ? `${prefix}[REDACTED]` : '[REDACTED]'
    );
  }
  return out;
}

export class RingLogger {
  private entries: LogEntry[] = [];

  push(
    level: LogLevel,
    scope: string,
    message: string,
    data?: Record<string, string | number | boolean | null | undefined>
  ): LogEntry {
    const entry: LogEntry = {
      ts: Date.now(),
      level,
      scope,
      message: sanitizeLogText(message),
      data: data && Object.fromEntries(Object.entries(data).map(([key, value]) => {
        if (/key$|token$|authorization|password|secret/i.test(key)) return [key, '[REDACTED]'];
        return [key, typeof value === 'string' ? sanitizeLogText(value) : value];
      })),
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_LOGS) {
      this.entries.shift();
    }
    return entry;
  }

  getAll(): LogEntry[] {
    return [...this.entries];
  }

  clear(): void {
    this.entries = [];
  }
}

const REPORT_SCOPES = new Set([
  'api', 'asr', 'auto', 'capture', 'comparison', 'demo', 'lookahead', 'models', 'mt',
  'pipeline', 'session', 'storage', 'system', 'tts', 'video', 'voice',
]);

export function reportScope(scope: string): string {
  return REPORT_SCOPES.has(scope) ? scope : 'other';
}

/** Only the template travels to GitHub. Logs and error details can contain private text. */
export function buildGitHubIssueUrl(): string {
  const url = new URL(REPO_ISSUES_URL);
  url.searchParams.set('template', 'bug_report.yml');
  return url.toString();
}
