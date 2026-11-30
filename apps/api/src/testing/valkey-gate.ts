import { connect, createServer, type Socket } from 'node:net';
import { testRedisUrl } from './valkey.js';

/** A stand-in address for the run's test Valkey that refuses every connection until opened. */
export interface ValkeyGate {
  /** The gate's own `redis://` address. */
  url: string;
  /** From now on, passes every connection through to the test Valkey. */
  open(): void;
  /** Drops every connection through the gate and refuses new ones again, as an outage would. */
  shut(): void;
  /** Closes the gate and every connection through it. */
  stop(): Promise<void>;
}

/**
 * Starts a gate in front of the run's test Valkey, shut: as if the queue server were still
 * starting, every connection is dropped until `open` is called.
 */
export async function startValkeyGate(): Promise<ValkeyGate> {
  const valkey = new URL(testRedisUrl());
  const sockets = new Set<Socket>();
  let opened = false;
  const server = createServer((socket) => {
    socket.on('error', () => undefined);
    if (!opened) {
      socket.destroy();
      return;
    }
    const upstream = connect(Number(valkey.port), valkey.hostname);
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    for (const end of [socket, upstream]) {
      sockets.add(end);
      end.on('close', () => sockets.delete(end));
    }
    socket.pipe(upstream).pipe(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No port');
  return {
    url: `redis://127.0.0.1:${String(address.port)}`,
    open() {
      opened = true;
    },
    shut() {
      opened = false;
      for (const socket of sockets) socket.destroy();
    },
    stop: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/**
 * How much longer than with Valkey up `requests` requests may take while it is down: half the
 * counts' 1 s command timeout each. A client that waited for Valkey (queued its commands or
 * retried) would lose at least that whole second on every request, while a busy machine slows
 * both runs alike.
 */
export const noWaitingSlack = (requests: number): number => requests * 500;

/** Runs `run` and answers what it answered and how many milliseconds it took. */
export async function timed<T>(run: () => Promise<T>): Promise<{ answer: T; took: number }> {
  const started = performance.now();
  const answer = await run();
  return { answer, took: performance.now() - started };
}
