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
  /((?:xi-api-key|ocp-apim-subscription-key)\s*[:=]\s*)[0-9A-Za-z\-_]{12,}/gi,
];

export function sanitizeLogText(input: string): string {
  let out = input;
  for (const pat of SECRET_PATTERNS) {
    out = out.replace(pat, (_m, prefix?: string) => (prefix ? `${prefix}[REDACTED]` : '[REDACTED]'));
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
      data,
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

export function formatLogsAsReport(params: {
  version: string;
  browserUA: string;
  webgpu: boolean;
  autoMode: boolean;
  asrModel: string;
  mtModel: string;
  ttsModel: string;
  logs: LogEntry[];
}): string {
  const header = [
    `AvaDub Version: ${params.version}`,
    `Browser: ${params.browserUA}`,
    `WebGPU: ${params.webgpu ? 'Yes' : 'No'}`,
    `Auto: ${params.autoMode ? 'on' : 'off'}`,
    `Models: ASR=${params.asrModel} | MT=${params.mtModel} | TTS=${params.ttsModel}`,
    '--- Recent Logs ---',
  ];

  const lines = params.logs.slice(-40).map((e) => {
    const time = new Date(e.ts).toISOString().slice(11, 23);
    const meta = e.data
      ? ' ' +
        Object.entries(e.data)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${k}=${v}`)
          .join(' ')
      : '';
    return `[${time}] [${e.level.toUpperCase()}] [${e.scope}] ${e.message}${meta}`;
  });

  return sanitizeLogText([...header, ...lines].join('\n'));
}

export function buildGitHubIssueUrl(title: string, reportBody: string): string {
  const trimmedBody =
    reportBody.length > 3200
      ? reportBody.slice(0, 3200) + '\n...(truncated — full log copied to clipboard)'
      : reportBody;

  const url = new URL(REPO_ISSUES_URL);
  url.searchParams.set('template', 'bug_report.yml');
  url.searchParams.set('title', title);
  url.searchParams.set(
    'body',
    `### What happened?\n(Describe briefly what happened)\n\n### Diagnostic Logs\n\`\`\`\n${trimmedBody}\n\`\`\``
  );
  return url.toString();
}
