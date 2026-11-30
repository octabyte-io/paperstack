// A fake OpenAI-compatible AI server for AI's tests, so `pnpm check` and CI never call a paid AI
// service: a real HTTP server on this computer that AI reaches through its "Other
// OpenAI-compatible server" option, so AI's real `fetch` code runs. Each test scripts its answer;
// the answers' shapes are copied from real OpenAI answers saved by hand, the key removed
// (`openai-answers.json`, beside this file). It keeps every request it gets, so a test can check
// what AI sent, and where a key went.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import saved from './openai-answers.json' with { type: 'json' };

/** One answer the fake gives, by what a real server would say. */
export type FakeAnswer =
  /** A Chat Completions answer whose message is `answer` as JSON. */
  | { readonly answer: unknown }
  /** A Chat Completions answer whose message is the text `content`, as it is. */
  | { readonly content: string }
  /** OpenAI's rate limit (429), with a Retry-After header when `retryAfterSeconds` is given. */
  | { readonly busy: true; readonly retryAfterSeconds?: number }
  /** A plain error status with OpenAI's server error body, such as 500, 503 or 529. */
  | { readonly serverError: number }
  /** A status of its own with an OpenAI error body, as a server other than OpenAI may send. */
  | { readonly status: number; readonly error: unknown }
  /** No answer at all until the fake closes, as a server still loading its model. */
  | { readonly slow: true }
  /** A Chat Completions answer whose message is `answer` as JSON, given once `heldUntil` settles. */
  | { readonly answer: unknown; readonly heldUntil: Promise<unknown> }
  /**
   * A Chat Completions answer whose message is `answer` as JSON, given `afterMs` milliseconds
   * later: set through the control address, where a promise can't go.
   */
  | { readonly answer: unknown; readonly afterMs: number }
  | FakeAnswerName;

/** The answers named by what they are, each one OpenAI gives. */
type FakeAnswerName =
  | 'keyRefused'
  | 'outOfCredit'
  | 'unknownModel'
  | 'schemaRejected'
  | 'tooLong'
  | 'refusal'
  | 'cutOff';

/** One request the fake got, as it arrived. */
interface ReceivedRequest {
  readonly method: string;
  /** The path, such as `/v1/chat/completions`, with any query. */
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** The fake server, running until disposed. */
export interface FakeAiServer extends AsyncDisposable {
  /** Its address up to `/v1`, as the Server address setting takes it. */
  readonly address: string;
  /** Answers every request from now on with `answer` (`{ ok: true }` at first). */
  answerWith(answer: FakeAnswer): void;
  /** Answers the next requests with `answers` in turn, then with the last one. */
  answerInTurn(...answers: readonly FakeAnswer[]): void;
  /** Every request it got, oldest first. */
  readonly received: readonly ReceivedRequest[];
  /** Waits until it has got `count` requests in all, failing after 20 seconds. */
  untilReceived(count: number): Promise<void>;
  /**
   * Where `text` (a key, say) showed up in the requests it got: `authorization header`, `header
   * <name>`, `path` or `body`, once per place and request.
   */
  placesOf(text: string): string[];
}

/** The path a Chat Completions request goes to: the only one the fake answers. */
const completionsPath = '/v1/chat/completions';

/** OpenAI's 401 message shows the key's first 8 characters and last 4, the rest as stars. */
const shownKey = (authorization: string | undefined) => {
  const key = authorization?.replace(/^Bearer /u, '') ?? '';
  return `${key.slice(0, 8)}****${key.slice(-4)}`;
};

const withContent = (content: string) => {
  const [choice] = saved.chatCompletion.choices;
  return {
    ...saved.chatCompletion,
    choices: [{ ...choice, message: { ...choice?.message, content } }],
  };
};

const jsonOut = (
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
};

/** Gives `answer` to a request of `request`. */
function answer(request: IncomingMessage, response: ServerResponse, given: FakeAnswer): void {
  if (typeof given === 'string') {
    const named = {
      keyRefused: () => {
        const message = saved.invalidApiKey.error.message.replace(
          'sk-test-****9e2b',
          shownKey(request.headers.authorization),
        );
        jsonOut(response, 401, { error: { ...saved.invalidApiKey.error, message } });
      },
      outOfCredit: () => {
        jsonOut(response, 429, saved.insufficientQuota);
      },
      unknownModel: () => {
        jsonOut(response, 404, saved.modelNotFound);
      },
      schemaRejected: () => {
        jsonOut(response, 400, saved.responseFormatUnsupported);
      },
      tooLong: () => {
        jsonOut(response, 400, saved.contextLengthExceeded);
      },
      refusal: () => {
        jsonOut(response, 200, saved.refusal);
      },
      cutOff: () => {
        jsonOut(response, 200, saved.cutOff);
      },
    };
    named[given]();
  } else if ('heldUntil' in given) {
    const content = withContent(JSON.stringify(given.answer));
    void given.heldUntil.finally(() => {
      jsonOut(response, 200, content);
    });
  } else if ('afterMs' in given) {
    const content = withContent(JSON.stringify(given.answer));
    setTimeout(() => {
      if (!response.destroyed) jsonOut(response, 200, content);
    }, given.afterMs);
  } else if ('answer' in given) {
    jsonOut(response, 200, withContent(JSON.stringify(given.answer)));
  } else if ('content' in given) {
    jsonOut(response, 200, withContent(given.content));
  } else if ('busy' in given) {
    const { retryAfterSeconds } = given;
    const headers: Record<string, string> =
      retryAfterSeconds === undefined ? {} : { 'retry-after': String(retryAfterSeconds) };
    jsonOut(response, 429, saved.rateLimit, headers);
  } else if ('serverError' in given) {
    jsonOut(response, given.serverError, saved.serverError);
  } else if ('status' in given) {
    jsonOut(response, given.status, given.error);
  }
  // A slow answer is never given: the fake closes the request when it closes.
}

const headersOf = (request: IncomingMessage): Record<string, string> =>
  Object.fromEntries(
    Object.entries(request.headers).map(([name, value]) => [
      name,
      Array.isArray(value) ? value.join(', ') : (value ?? ''),
    ]),
  );

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** Where the control address starts: requests there set the answer or list what came. */
const controlPath = '/fake/';

/**
 * Answers a request to the control address: `PUT /fake/answer` with a `FakeAnswer` as JSON
 * answers every request from then on with it, and `GET /fake/received` lists every request it
 * got. For a fake running as a service of its own, which a test can't reach in memory.
 */
function control(
  got: ReceivedRequest,
  response: ServerResponse,
  fake: Pick<FakeAiServer, 'answerWith' | 'received'>,
): void {
  if (got.method === 'PUT' && got.path === `${controlPath}answer`) {
    fake.answerWith(JSON.parse(got.body) as FakeAnswer);
    response.writeHead(204).end();
  } else if (got.method === 'GET' && got.path === `${controlPath}received`) {
    jsonOut(response, 200, fake.received);
  } else {
    jsonOut(response, 404, { error: { message: 'Not found', type: 'invalid_request_error' } });
  }
}

/**
 * Starts a fake AI server on `port` (a free one when left out) of `host` (this computer only when
 * left out).
 */
export async function startFakeAiServer({
  host = '127.0.0.1',
  port = 0,
}: { host?: string; port?: number } = {}): Promise<FakeAiServer> {
  const received: ReceivedRequest[] = [];
  let answers: readonly FakeAnswer[] = [{ answer: { ok: true } }];
  const answerWith = (given: FakeAnswer) => {
    answers = [given];
  };
  const server = createServer((request, response) => {
    void (async () => {
      const got = {
        method: request.method ?? '',
        path: request.url ?? '',
        headers: headersOf(request),
        body: await bodyOf(request),
      };
      if (got.path.startsWith(controlPath)) {
        control(got, response, { answerWith, received });
        return;
      }
      received.push(got);
      if (got.method !== 'POST' || got.path !== completionsPath) {
        jsonOut(response, 404, { error: { message: 'Not found', type: 'invalid_request_error' } });
        return;
      }
      const [next, ...rest] = answers;
      if (rest.length > 0) answers = rest;
      if (next !== undefined) answer(request, response, next);
    })();
  });
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  const listening = (server.address() as AddressInfo).port;
  return {
    address: `http://${host}:${String(listening)}/v1`,
    answerWith,
    answerInTurn(...given) {
      answers = given;
    },
    received,
    async untilReceived(count) {
      const deadline = Date.now() + 20_000;
      while (received.length < count) {
        if (Date.now() > deadline) throw new Error(`The fake got no request ${String(count)}.`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    placesOf(text) {
      return received.flatMap((request) => [
        ...Object.entries(request.headers)
          .filter(([, value]) => value.includes(text))
          .map(([name]) => (name === 'authorization' ? 'authorization header' : `header ${name}`)),
        ...(request.path.includes(text) ? ['path'] : []),
        ...(request.body.includes(text) ? ['body'] : []),
      ]);
    },
    async [Symbol.asyncDispose]() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
