import { afterEach, describe, expect, it, vi } from 'vitest';
import { Target } from '../e2e/helpers/target';

const page = 'chrome-extension://test-id/offscreen.html';
const sessionId = 'test-session';
const sent: Array<{ id: number; method: string; params: object }> = [];
let socket: TestSocket;

class TestSocket extends EventTarget {
  static readonly OPEN = 1;
  readyState = TestSocket.OPEN;
  onopen?: (event: Event) => void;

  constructor() {
    super();
    socket = this;
    queueMicrotask(() => this.onopen?.(new Event('open')));
  }

  send(message: string) {
    sent.push(JSON.parse(message));
  }

  receive(data: string) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

async function open() {
  vi.stubGlobal('WebSocket', TestSocket);
  const pending = Target.attach('ws://localhost', page);
  await vi.waitFor(() => expect(sent[0]?.method).toBe('Target.getTargets'));
  const targetInfos = [
    { targetId: 'other', url: 'https://example.test/offscreen.html' },
    { targetId: 'engine', url: page },
  ];
  socket.receive(JSON.stringify({ id: 1, result: { targetInfos } }));
  await vi.waitFor(() => expect(sent[1]?.params).toEqual({ targetId: 'engine', flatten: true }));
  socket.receive(JSON.stringify({ id: 2, result: { sessionId } }));
  return pending;
}

afterEach(() => {
  vi.unstubAllGlobals();
  sent.length = 0;
});

describe('E2E browser replies', () => {
  it('only accepts matching replies and keeps concurrent results separate', async () => {
    const target = await open();
    const first = target.evaluate(() => 1);
    const second = target.evaluate(() => 2);
    const reply = (id: number | string, value: number, session = sessionId) =>
      socket.receive(JSON.stringify({ id, sessionId: session, result: { result: { value } } }));
    socket.receive('invalid JSON');
    socket.receive('null');
    socket.receive(JSON.stringify({ method: 'Target.targetCreated' }));
    reply('3', 10);
    reply(3, 11, 'other-session');
    reply(4, 2);
    reply(4, 12);
    reply(3, 1);
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    target.close();
  });

  it('rejects a pending request and any later request when the connection closes', async () => {
    const target = await open();
    const pending = target.evaluate(() => true);
    socket.close();
    await expect(pending).rejects.toThrow(/closed/);
    await expect(target.evaluate(() => true)).rejects.toThrow(/closed/);
  });

  it('reports protocol errors and invalid replies for the matching call', async () => {
    const target = await open();
    const first = target.evaluate(() => true);
    socket.receive(JSON.stringify({ id: 3, sessionId, error: { message: 'Page closed' } }));
    await expect(first).rejects.toThrow('Runtime.evaluate: Page closed');
    const second = target.evaluate(() => true);
    socket.receive(JSON.stringify({ id: 4, sessionId, result: [] }));
    await expect(second).rejects.toThrow('invalid browser response');
    target.close();
  });
});
