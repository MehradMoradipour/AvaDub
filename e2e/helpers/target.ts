/**
 * A page that Playwright does not list by itself, such as the engine (offscreen document) or the
 * real toolbar popup. It is driven over the debugging port of the browser.
 */
interface Answer {
  id?: number;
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

export class Target {
  private constructor(
    private readonly socket: WebSocket,
    private readonly call: Call
  ) {}

  static async attach(browserUrl: string, path: string): Promise<Target> {
    const socket = new WebSocket(browserUrl);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    const waiting = new Map<number, (answer: Answer) => void>();
    let lastId = 0;
    let sessionId: string | undefined;
    socket.onmessage = ({ data }) => {
      const answer = JSON.parse(String(data)) as Answer;
      if (answer.id === undefined) return;
      waiting.get(answer.id)?.(answer);
      waiting.delete(answer.id);
    };
    const call: Call = async (method, params = {}) => {
      const answer = await new Promise<Answer>((resolve) => {
        waiting.set(++lastId, resolve);
        socket.send(JSON.stringify({ id: lastId, method, params, sessionId }));
      });
      if (answer.error) throw new Error(`${method}: ${answer.error.message}`);
      return answer.result ?? {};
    };

    for (let attempt = 0; attempt < 50; attempt++) {
      const { targetInfos = [] } = await call('Target.getTargets', { filter: [{}] });
      const target = targetInfos.find(({ url }) => new URL(url || 'about:blank').pathname === path);
      if (target) {
        const { targetId } = target;
        ({ sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }));
        return new Target(socket, call);
      }
      await sleep(100);
    }
    socket.close();
    throw new Error(`The browser has no page ${path}`);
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
