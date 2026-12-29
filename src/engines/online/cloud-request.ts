// Bound both the initial connection and the time it takes to read the response.
const REQUEST_TIMEOUT_MS = 30_000;

interface CloudRequest {
  headers: Record<string, string>;
  body: BodyInit;
}

export class CloudRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterSec?: number
  ) {
    super(message);
  }
}

function retryDelay(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : undefined;
}

async function serviceError(
  service: string,
  response: Response,
  headers: CloudRequest['headers']
): Promise<CloudRequestError> {
  const delay = retryDelay(response.headers.get('retry-after'));
  const text = await response.text().catch(() => '');
  let detail = '';
  try {
    const body = JSON.parse(text);
    // OpenAI/Gemini and ElevenLabs use different error envelopes.
    const reason = body?.error?.message ?? body?.detail?.message ?? body?.detail;
    if (typeof reason === 'string') detail = reason;
  } catch {
    // Don't forward an HTML error page to the extension log.
    if (service === 'Azure Speech' && !text.includes('<')) detail = text;
  }
  for (const [name, value] of Object.entries(headers)) {
    if (/key$|^authorization$/i.test(name)) {
      detail = detail.replaceAll(value.replace(/^Bearer /, ''), '[REDACTED]');
    }
  }
  let message = `${service} error (${response.status})`;
  if (delay !== undefined && response.status === 429) message += ` Please retry in ${delay}s.`;
  if (detail) message += `: ${detail.slice(0, 1024)}`;
  return new CloudRequestError(message, response.status, delay);
}

/** Leave retries to the scheduler. Repeating a paid request here can double its cost. */
async function post<T>(
  service: string,
  url: string,
  request: CloudRequest,
  read: (response: Response) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...request,
      method: 'POST',
      signal: controller.signal,
      redirect: 'error',
      credentials: 'omit',
    });
    if (!response.ok) throw await serviceError(service, response, request.headers);
    return await read(response);
  } catch (error) {
    if (controller.signal.aborted && !(error instanceof CloudRequestError)) {
      throw new Error(`${service} request timed out`);
    }
    if (error instanceof SyntaxError) throw new Error(`${service} returned invalid JSON`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function postCloudJson<T>(service: string, url: string, request: CloudRequest): Promise<T> {
  return post(service, url, request, response => response.json());
}

export function postCloudAudio(service: string, url: string, request: CloudRequest): Promise<ArrayBuffer> {
  return post(service, url, request, response => response.arrayBuffer());
}
