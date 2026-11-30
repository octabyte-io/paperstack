import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** What the fake api received for one request. */
export interface ReceivedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
  /** The body exactly as received, for binary uploads. */
  rawBody: Buffer;
}

/** A canned answer the fake api gives for one path. */
export interface CannedResponse {
  status: number;
  headers?: Record<string, string>;
  body: string | Buffer;
  /** Waits this long before answering, to stand in for a stuck api. */
  delayMs?: number;
  /** Sends only this many bytes of the body, then cuts the connection, like an api failing mid-file. */
  cutAfter?: number;
  /** Sends the body but never finishes the response, like a large file still on its way. */
  neverEnd?: boolean;
}

/**
 * A small HTTP server standing in for the api. Tests choose what each path answers
 * and read back the requests it received.
 */
export class FakeApi {
  readonly received: ReceivedRequest[] = [];
  /** Paths whose response the client closed before the fake api finished it. */
  readonly closedEarly: string[] = [];
  private readonly responses = new Map<string, CannedResponse>();
  private readonly server: Server;
  /** How many times the test changed what `GET /api/v1/me` answers. */
  private meAnswers = 0;

  private constructor() {
    this.server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const url = request.url ?? '/';
        const rawBody = Buffer.concat(chunks);
        this.received.push({
          method: request.method ?? '',
          url,
          headers: request.headers,
          body: rawBody.toString(),
          rawBody,
        });
        const path = new URL(url, 'http://fake').pathname;
        const canned = this.responses.get(url) ??
          this.responses.get(path) ?? {
            status: 404,
            body: '{"message":"not found"}',
          };
        response.on('close', () => {
          if (!response.writableFinished && canned.cutAfter === undefined)
            this.closedEarly.push(path);
        });
        setTimeout(() => {
          response.writeHead(canned.status, {
            'content-type': 'application/json',
            ...canned.headers,
          });
          if (canned.cutAfter !== undefined) {
            const part = Buffer.from(canned.body).subarray(0, canned.cutAfter);
            response.write(part, () => response.destroy());
          } else if (canned.neverEnd) response.write(canned.body);
          else response.end(canned.body);
        }, canned.delayMs ?? 0);
      });
    });
  }

  /** Starts a fake api on a free local port. */
  static async start(): Promise<FakeApi> {
    const fake = new FakeApi();
    await new Promise<void>((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
    return fake;
  }

  get url(): string {
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${String(port)}`;
  }

  /**
   * Makes `path` answer with `response` from now on. A path with a query answers only that exact
   * request, before any answer for its path alone.
   */
  answer(path: string, response: CannedResponse): void {
    if (path === '/api/v1/me') this.meAnswers++;
    this.responses.set(path, response);
  }

  /**
   * The session cookie to visit web with as whoever `GET /api/v1/me` answers now: a new one each
   * time the test changes that answer, as a different person signing in gets. Web shares one
   * session's answer between its page requests for a moment (`sharedMeFor`), so the same cookie
   * could still show the person before.
   */
  get cookie(): string {
    return `paperstack_session=abc-${String(this.meAnswers)}`;
  }

  /** Answers /api/health and /api/ready like a healthy api of the given version. */
  beHealthy(version: string): void {
    this.answer('/api/health', { status: 200, body: JSON.stringify({ status: 'ok', version }) });
    this.answer('/api/ready', {
      status: 200,
      body: JSON.stringify({
        status: 'ok',
        checks: { database: 'ok', storage: 'ok', queue: 'ok' },
      }),
    });
  }

  /** Answers `GET /api/v1/setup` with whether setup is done. */
  setupDone(done: boolean, delayMs?: number): void {
    this.answer('/api/v1/setup', { status: 200, body: JSON.stringify({ done }), delayMs });
  }

  /**
   * Answers `GET /api/v1/me` with who is signed in, or `401 not_signed_in` for `undefined`;
   * `headers` are added to the answer (such as a `Set-Cookie`).
   */
  answerMe(signedIn: object | undefined, headers?: Record<string, string>): void {
    this.answer(
      '/api/v1/me',
      signedIn === undefined
        ? { status: 401, headers, body: JSON.stringify({ code: 'not_signed_in' }) }
        : { status: 200, headers, body: JSON.stringify(signedIn) },
    );
  }

  /** Answers like a running api whose database cannot be reached. */
  loseDatabase(): void {
    this.answer('/api/ready', {
      status: 503,
      body: JSON.stringify({
        status: 'down',
        checks: { database: 'down', storage: 'ok', queue: 'ok' },
      }),
    });
  }

  /** Answers like a running api whose file storage cannot be reached. */
  loseStorage(): void {
    this.answer('/api/ready', {
      status: 503,
      body: JSON.stringify({
        status: 'down',
        checks: { database: 'ok', storage: 'down', queue: 'ok' },
      }),
    });
  }

  /** Answers like a running api whose queue server cannot be reached: still ready. */
  loseQueue(): void {
    this.answer('/api/ready', {
      status: 200,
      body: JSON.stringify({
        status: 'ok',
        checks: { database: 'ok', storage: 'ok', queue: 'down' },
      }),
    });
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      this.server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
}
