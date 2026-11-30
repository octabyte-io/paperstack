// A fake Sentry-format receiver for the error report tests, so they never call a real tracker:
// a real HTTP server on this computer that a `SENTRY_DSN` can point at
// (`http://<key>@127.0.0.1:<port>/<project>`), so the real reporter's `fetch` runs. It answers
// every envelope with 200, as Sentry, GlitchTip and Bugsink do, and keeps each request it got.
// It runs with plain Node too (serve-fake-sentry.ts, beside it, in the smoke stack), so it
// imports only Node's own modules.
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** One report the fake got, as it arrived. */
export interface ReceivedReport {
  readonly method: string;
  /** The path, such as `/api/1/envelope/`, with any query. */
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The envelope as sent: its header, the event item's header and the event, one JSON per line. */
  readonly body: string;
  /** The event the envelope carried (its last line), or undefined when it held none. */
  readonly event: Record<string, unknown> | undefined;
}

/** The fake receiver, running until disposed. */
export interface FakeSentry extends AsyncDisposable {
  /** A DSN pointing at it, for project 1 under the key `fake-public-key`. */
  readonly dsn: string;
  /** Its host and port, as the start-up line names it. */
  readonly host: string;
  /** Every request it got, oldest first. */
  readonly received: readonly ReceivedReport[];
}

/** The fake's own address listing what it got, for the smoke stack. */
const receivedPath = '/fake/received';

/** The event in an envelope: its last JSON line, after the envelope's and the item's headers. */
function eventIn(body: string): Record<string, unknown> | undefined {
  const lines = body.split('\n').filter((line) => line.trim() !== '');
  if (lines.length < 3) return undefined;
  try {
    return JSON.parse(lines.at(-1) ?? '') as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** Starts the fake on `host` (this computer only by default) and `port` (any free one by default). */
export async function startFakeSentry({ host = '127.0.0.1', port = 0 } = {}): Promise<FakeSentry> {
  const received: ReceivedReport[] = [];
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? '';
    if (request.method === 'GET' && path === receivedPath) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(received));
      return;
    }
    const body = await bodyOf(request);
    const headers = Object.fromEntries(
      Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
    );
    const event = eventIn(body);
    received.push({ method: request.method ?? '', path, headers, body, event });
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ id: event?.['event_id'] ?? null }));
  };
  const server = createServer((request, response) => void answer(request, response));
  server.listen(port, host);
  await once(server, 'listening');
  const address = `${host}:${String((server.address() as AddressInfo).port)}`;
  return {
    dsn: `http://fake-public-key@${address}/1`,
    host: address,
    received,
    async [Symbol.asyncDispose]() {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}
