import { type ClientRequest, type IncomingMessage, request } from 'node:http';
import { connect } from 'node:net';
import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { actingHeader } from '../local-door/local-door.js';
import { holdOffPath, restartPath } from '../restoring/restore-door.js';
import { localDoorSocketOf } from '../settings/local-door-socket.js';
import { ErrorLineFailure } from './command.js';

// The command's side of the local-only door (ADR 0087): a small client sending requests to the
// running api through its socket file: those Settings → Plugins and setup send, and the
// restore's own hold-off and restart (ADR 0151). Without an api listening there (the api stopped,
// `docker compose run --rm`, or the worker's container) nothing is sent.

/** The api's answer to one request through the door: its status and its body read as JSON. */
export interface DoorAnswer {
  status: number;
  body: unknown;
}

/**
 * A request the api refused through the door, or one the door couldn't carry: printed as its
 * `printed` lines (by default one `error:` line), and under `--json` as the api's own error body
 * (`{ code, detail }` when the api never answered).
 */
export class DoorFailure extends ErrorLineFailure {
  constructor(
    code: string,
    detail: string,
    private readonly body?: unknown,
    private readonly printed: readonly string[] = [`error: ${detail}`],
  ) {
    super(code, detail);
  }

  override get lines(): string[] {
    return [...this.printed];
  }

  override get json(): unknown {
    return this.body ?? super.json;
  }
}

/** How one request through the door is sent: who is acting, its JSON body, and when to stop waiting. */
export interface DoorRequest {
  /** The email given with `--as`. */
  as?: string;
  body?: unknown;
  /** Fires on Ctrl+C: the command stops waiting, the api carries on. */
  stop?: AbortSignal;
}

const stoppedWaiting = () =>
  new DoorFailure(
    'interrupted',
    'stopped waiting. The change still finishes or fails on the server: check with paperstack plugin list.',
  );

const apiNotRunning = () =>
  new DoorFailure(
    'api_not_running',
    'the api isn’t running. Start it (docker compose up -d api) and run this with docker compose exec api paperstack …',
  );

/** Whether `error` says nothing listens on the socket file, or there is none. */
const nobodyListens = (error: unknown) =>
  error instanceof Error &&
  'code' in error &&
  (error.code === 'ENOENT' || error.code === 'ECONNREFUSED');

/**
 * Sends `method path` (under `/api/v1`) through the door of the api the settings in `env` name,
 * and answers the api's answer; throws `api_not_running` when no api listens there.
 */
export function askDoor(
  env: NodeJS.ProcessEnv,
  method: string,
  path: string,
  { as, body, stop }: DoorRequest = {},
): Promise<DoorAnswer> {
  const headers = {
    ...(as !== undefined && { [actingHeader]: as }),
    ...(body !== undefined && { 'content-type': 'application/json' }),
  };
  return new Promise((resolve, reject) => {
    if (stop?.aborted) {
      reject(stoppedWaiting());
      return;
    }
    const onStop = () => {
      sent.destroy();
      reject(stoppedWaiting());
    };
    const sent = request(
      { socketPath: localDoorSocketOf(env), method, path: `/api/v1${path}`, headers },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          stop?.removeEventListener('abort', onStop);
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: response.statusCode ?? 0,
            body: text === '' ? null : (JSON.parse(text) as unknown),
          });
        });
      },
    );
    sent.on('error', (error) => {
      stop?.removeEventListener('abort', onStop);
      reject(nobodyListens(error) ? apiNotRunning() : error);
    });
    stop?.addEventListener('abort', onStop, { once: true });
    sent.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

/** The `code` and `detail` of an api error body, as far as it has them. */
export function problemOf(body: unknown): { code: string; detail: string } {
  const { code, detail } = (body ?? {}) as { code?: unknown; detail?: unknown };
  return {
    code: typeof code === 'string' ? code : 'internal_error',
    detail: typeof detail === 'string' ? detail : 'The api gave an answer that can’t be read.',
  };
}

/**
 * Reads `path` through the door and answers the api's body when it worked; a refusal is thrown as
 * the api's own error, except `not_signed_in`, which through the door means setup isn't done yet.
 */
export async function readThroughDoor(
  env: NodeJS.ProcessEnv,
  path: string,
  sent: DoorRequest = {},
): Promise<unknown> {
  const { status, body } = await askDoor(env, 'GET', path, sent);
  if (status >= 200 && status < 300) return body;
  const { code, detail } = problemOf(body);
  if (code === 'not_signed_in') {
    throw new DoorFailure('setup_not_done', 'Setup isn’t done yet. Run paperstack setup first.');
  }
  throw new DoorFailure(code, detail, body);
}

/** What a change through the door came to: done, or already so (with the api's sentence). */
export type DoorChange = { changed: true; body: unknown } | { changed: false; detail: string };

/**
 * Sends the change `method path` through the door and answers its body when it worked, or the
 * api's sentence when its refusal's code is one of `alreadySo` (already done counts as success).
 * Any other refusal is thrown as the api's own error, followed by its hint from `hints`, if any.
 */
export async function changeThroughDoor(
  env: NodeJS.ProcessEnv,
  method: string,
  path: string,
  sent: DoorRequest,
  { alreadySo, hints }: { alreadySo: ReadonlySet<string>; hints: Partial<Record<string, string>> },
): Promise<DoorChange> {
  const { status, body } = await askDoor(env, method, path, sent);
  if (status >= 200 && status < 300) return { changed: true, body };
  const { code, detail } = problemOf(body);
  if (alreadySo.has(code)) return { changed: false, detail };
  throw refusalOf(body, hints);
}

/**
 * The api's refusal `body` as a failure to throw: one `error:` line per bad field it lists (or its
 * one sentence when it lists none), followed by its hint from `hints`, if any.
 */
export function refusalOf(body: unknown, hints: Partial<Record<string, string>>): DoorFailure {
  const { code, detail } = problemOf(body);
  const { errors } = (body ?? {}) as { errors?: { message?: unknown }[] };
  const messages = (errors ?? []).flatMap(({ message }) =>
    typeof message === 'string' ? [message] : [],
  );
  const hint = hints[code];
  const printed = [
    ...(messages.length > 0 ? messages : [detail]).map((message) => `error: ${message}`),
    ...(hint === undefined ? [] : [`hint: ${hint}`]),
  ];
  return new DoorFailure(code, detail, body, printed);
}

/**
 * Downloads `path` (under `/api/v1`) through the door, for the person `as` names, into `into`,
 * telling `onBytes` how many bytes have come so far; a refusal is thrown as the api's own error
 * (see `refusalOf`), and `api_not_running` when no api listens there. When `stop` fires, the
 * download is dropped at once and fails (the caller says what that means).
 */
export async function downloadThroughDoor(
  env: NodeJS.ProcessEnv,
  path: string,
  { as, into, onBytes, stop }: DoorDownload,
): Promise<void> {
  const stopped = () => new Error('The download was stopped.');
  if (stop?.aborted) throw stopped();
  let sent: ClientRequest | undefined;
  const onStop = () => {
    sent?.destroy(stopped());
  };
  stop?.addEventListener('abort', onStop, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      sent = request(
        {
          socketPath: localDoorSocketOf(env),
          method: 'GET',
          path: `/api/v1${path}`,
          headers: { [actingHeader]: as },
        },
        (response) => {
          const status = response.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('error', reject);
            response.on('end', () => {
              reject(refusalOf(readBody(Buffer.concat(chunks).toString('utf8')), {}));
            });
            return;
          }
          let bytes = 0;
          const counted = new Transform({
            transform: (chunk: Buffer, _encoding, done) => {
              bytes += chunk.length;
              onBytes(bytes);
              done(null, chunk);
            },
          });
          pipeline(response, counted, into).then(resolve, reject);
        },
      );
      sent.on('error', (error) => {
        reject(nobodyListens(error) ? apiNotRunning() : error);
      });
      sent.end();
    });
  } finally {
    stop?.removeEventListener('abort', onStop);
  }
}

/** One download through the door: who downloads, where its bytes go, and when to stop. */
export interface DoorDownload {
  /** The email given with `--as`. */
  as: string;
  into: Writable;
  onBytes: (bytes: number) => void;
  /** Fires on Ctrl+C: the download is dropped. */
  stop?: AbortSignal;
}

/** An error answer's `text` read as JSON, or `null` when it isn't (`problemOf` then says so). */
function readBody(text: string): unknown {
  try {
    return text === '' ? null : (JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

/** A hold-off of the api for a restore, kept for as long as its connection stays open. */
export interface HeldOff {
  /** Lets go of the api, which goes back to normal at once. */
  lift: () => void;
}

/**
 * Sends one of the restore's own door operations (`path`, see `RestoreDoor`) and answers once the
 * api has answered its head, with the request (to close it) and the api's answer; throws
 * `api_not_running` when no api listens there.
 */
function sendDoorOperation(
  env: NodeJS.ProcessEnv,
  path: string,
): Promise<{ sent: ClientRequest; response: IncomingMessage }> {
  return new Promise((resolve, reject) => {
    const sent = request(
      { socketPath: localDoorSocketOf(env), method: 'POST', path },
      (response) => {
        resolve({ sent, response });
      },
    );
    sent.on('error', (error) => {
      reject(nobodyListens(error) ? apiNotRunning() : error);
    });
    sent.end();
  });
}

/** A door operation the api answered with a status it never gives. */
const unexpected = (status: number | undefined) =>
  new DoorFailure('internal_error', `The api answered ${String(status)} through the door.`);

/**
 * Holds the api off for a restore through the door (ADR 0151): people get "PaperStack is being
 * restored" until `lift` is called or this process ends, whichever comes first, since the hold
 * lasts only while its connection stays open.
 */
export async function holdOffThroughDoor(env: NodeJS.ProcessEnv): Promise<HeldOff> {
  return { lift: await keptOpen(env, holdOffPath, 200) };
}

/**
 * Sends the door operation at `path`, whose answer (`status`) never ends: what it asked for
 * lasts while its connection stays open. Answers what closes it, which this process ending does too.
 */
async function keptOpen(env: NodeJS.ProcessEnv, path: string, status: number): Promise<() => void> {
  const { sent, response } = await sendDoorOperation(env, path);
  if (response.statusCode !== status) {
    sent.destroy();
    throw unexpected(response.statusCode);
  }
  // A connection the api's side ends (the api stopped) leaves nothing to close.
  sent.on('error', () => undefined);
  response.on('error', () => undefined);
  response.resume();
  return () => {
    sent.destroy();
  };
}

/**
 * Makes sure an api listens on the door, sending nothing through it; throws `api_not_running`
 * when none does.
 */
export function expectApiRunning(env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect(localDoorSocketOf(env));
    socket.once('connect', () => {
      socket.end();
      resolve();
    });
    socket.once('error', (error) => {
      reject(nobodyListens(error) ? apiNotRunning() : error);
    });
  });
}

/** A restart of the api asked for, which happens once the command lets go of it. */
export interface Restarting {
  /** Lets the api restart now. */
  go: () => void;
}

/**
 * Asks the api through the door to restart on purpose, answering once it has said it will. It
 * restarts when `go` is called or this process ends, whichever comes first, so the command can
 * print its result before the api's container stops.
 */
export async function restartThroughDoor(env: NodeJS.ProcessEnv): Promise<Restarting> {
  return { go: await keptOpen(env, restartPath, 202) };
}
