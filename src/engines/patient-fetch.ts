const WAITS_MS = [1000, 3000, 8000];

/**
 * Model hosts refuse a request now and then, above all when many people share one address, for
 * example through a VPN. Without another try, a single refusal ends the whole download.
 */
export function makePatient(
  ask: typeof fetch,
  wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
): typeof fetch {
  const askAgain = async (
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    [ms, ...waits]: number[]
  ): Promise<Response> => {
    const response = await ask(input, init).catch((error: unknown) => {
      if (ms === undefined || !navigator.onLine || init?.signal?.aborted) throw error;
      return null;
    });
    if (response && response.status !== 429 && response.status < 500) return response;
    if (ms === undefined) {
      throw new Error(`The model host is busy (${response?.status}). Try again in a few minutes.`);
    }
    await wait(ms);
    return askAgain(input, init, waits);
  };
  return (input, init) => askAgain(input, init, WAITS_MS);
}
