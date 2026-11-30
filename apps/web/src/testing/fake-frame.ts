import { act } from '@testing-library/react';
import { vi } from 'vitest';

// A fake frame page for our page's half of the message bridge (ADR 0106): the test plays the
// frame, sending "ready" as its window and talking over the port our page hands it. It answers our
// page's pings, as a live frame's starter code does, until the test makes it stop.

/** What the frame's address carries after `#`. */
export const hashOf = (frame: HTMLIFrameElement) =>
  new URLSearchParams(new URL(frame.src, 'http://web.test').hash.slice(1));

/** An answer our page sends the frame to its request `id`. */
interface Answer {
  readonly type: 'answer';
  readonly id: number;
  readonly outcome: unknown;
}

const isAnswerTo = (id: number) => (data: unknown) =>
  typeof data === 'object' &&
  data !== null &&
  (data as Record<string, unknown>).type === 'answer' &&
  (data as Record<string, unknown>).id === id;

/** The fake frame page in `frame`: what our page hands it, and how it talks back. */
export function fakeFrame(frame: HTMLIFrameElement) {
  const frameWindow = frame.contentWindow;
  if (!frameWindow) throw new Error('The frame has no window.');
  const handed: MessagePort[] = [];
  vi.spyOn(frameWindow, 'postMessage').mockImplementation(
    (_message: unknown, _origin: unknown, transfer?: unknown) => {
      if (Array.isArray(transfer)) handed.push(...(transfer as MessagePort[]));
    },
  );
  const received: unknown[] = [];
  const health = { answering: true, pings: 0 };
  let arrived = (): void => undefined;
  const listen = (port: MessagePort) => {
    port.onmessage = (event: MessageEvent) => {
      if ((event.data as { type?: unknown }).type === 'ping') {
        health.pings += 1;
        if (health.answering) port.postMessage({ type: 'pong' });
        return;
      }
      received.push(event.data);
      arrived();
    };
  };
  /** Waits until a message `found` picks has come over the port. */
  const until = async (found: (data: unknown) => boolean) => {
    for (;;) {
      const message = received.find(found);
      if (message !== undefined) return message;
      await new Promise<void>((resolve) => {
        arrived = resolve;
      });
    }
  };
  const port = () => {
    const handedPort = handed[0];
    if (!handedPort) throw new Error('No port was handed over.');
    return handedPort;
  };
  return {
    handed,
    received,
    /** Whether it answers our page's pings, and how many came; set `answering` to stop or go on. */
    health,
    /** Sends `data` to our page as a message from `source` (the frame's own window by default). */
    post: (data: unknown, source: Window = frameWindow) => {
      act(() => {
        window.dispatchEvent(new MessageEvent('message', { data, source }));
      });
    },
    /** Says "ready" with `code` (the address's one by default) and bridge `version`. */
    ready(code = hashOf(frame).get('code') ?? '', version = 1) {
      this.post({ type: 'ready', code, bridgeVersion: version });
      const handedPort = handed[0];
      if (handedPort) listen(handedPort);
      return handedPort;
    },
    /** Waits until our page has sent `count` messages over the port in all. */
    async messages(count: number) {
      await until(() => received.length >= count);
      return received;
    },
    /** Sends `data` to our page over the port. */
    async send(data: unknown) {
      await act(async () => {
        port().postMessage(data);
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    },
    /** Sends `data`, a request with id `data.id`, and gives back the outcome our page answers. */
    async ask(data: { id: number } & Record<string, unknown>) {
      port().postMessage(data);
      let outcome: unknown;
      await act(async () => {
        outcome = ((await until(isAnswerTo(data.id))) as Answer).outcome;
      });
      return outcome;
    },
  };
}
