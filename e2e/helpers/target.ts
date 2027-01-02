/**
 * A page that Playwright does not list by itself, such as the engine (offscreen document) or the
 * real toolbar popup. It is driven over the debugging port of the browser.
 */
interface Answer {
  id?: number;
  sessionId?: string;
  result?: {
    sessionId?: string;
    targetInfos?: Array<{ targetId: string; url: string }>;
    result?: { value?: unknown };
    exceptionDetails?: { exception?: { description?: string }; text: string };
    data?: string;
  };
  error?: { message: string };
}

type Call = (method: string, params?: object) => Promise<NonNullable<Answer['result']>>;

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Each call owns its listeners. Incoming IDs are compared only, never used to look up code. */
async function request(
  socket: WebSocket,
  command: { id: number; method: string; params: object; sessionId?: string }
): Promise<NonNullable<Answer['result']>> {
  if (socket.readyState !== WebSocket.OPEN) throw new Error('Browser connection closed');
  const listeners = new AbortController();
  const { signal } = listeners;
  try {
    return await new Promise((resolve, reject) => {
      const onClose = () => reject(new Error('Browser connection closed'));
      const onMessage = ({ data }: MessageEvent) => {
        if (typeof data !== 'string') return;
        let reply: Answer | null;
        try {
          reply = JSON.parse(data);
        } catch {
          return;
        }
        if (reply?.id !== command.id || reply.sessionId !== command.sessionId) return;
        if (typeof reply.error?.message === 'string') {
          reject(new Error(`${command.method}: ${reply.error.message}`));
        } else if (reply.result && typeof reply.result === 'object' && !Array.isArray(reply.result)) {
          resolve(reply.result);
        } else {
          reject(new Error(`${command.method}: invalid browser response`));
        }
      };
      socket.addEventListener('close', onClose, { signal });
      socket.addEventListener('message', onMessage, { signal });
      socket.send(JSON.stringify(command));
    });
  } finally {
    listeners.abort();
  }
}

export class Target {
  private constructor(
    private readonly socket: WebSocket,
    private readonly call: Call
  ) {}

  static async attach(browserUrl: string, pageUrl: string): Promise<Target> {
    const socket = new WebSocket(browserUrl);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    let lastId = 0;
    let sessionId: string | undefined;
    const call: Call = (method, params = {}) =>
      request(socket, { id: ++lastId, method, params, sessionId });

    try {
      for (let attempt = 0; attempt < 50; attempt++) {
        const { targetInfos = [] } = await call('Target.getTargets', { filter: [{}] });
        const target = targetInfos.find(({ url }) => url === pageUrl);
        if (target) {
          const { targetId } = target;
          ({ sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }));
          if (!sessionId) throw new Error('Missing browser session ID');
          return new Target(socket, call);
        }
        await sleep(100);
      }
      throw new Error(`The browser has no page ${pageUrl}`);
    } catch (error) {
      socket.close();
      throw error;
    }
  }

  /** Runs a function in the page. It can only use its argument, not variables of the test. */
  async evaluate<R, A = undefined>(fn: (arg: A) => R | Promise<R>, arg?: A): Promise<R> {
    const { result, exceptionDetails } = await this.call('Runtime.evaluate', {
      expression: `(${fn.toString()})(${JSON.stringify(arg)})`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result?.value as R;
  }

  /** A real mouse click in the middle of the element, so a covered or hidden button fails. */
  async click(selector: string): Promise<void> {
    const point = await this.evaluate(async (query) => {
      const el = document.querySelector<HTMLElement>(query);
      if (!el) throw new Error(`Nothing matches ${query}`);
      await document.fonts.ready;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { x, y, width, height } = el.getBoundingClientRect();
      const [left, top] = [x + width / 2, y + height / 2];
      const hit = document.elementFromPoint(left, top);
      if (!hit || !(el.contains(hit) || hit.closest('label')?.contains(el))) {
        throw new Error(`${query} cannot be clicked`);
      }
      return { x: left, y: top };
    }, selector);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.call('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }

  close(): void {
    this.socket.close();
  }
}
