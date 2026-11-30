// Sends one request and reads its answer, turning every way it can fail into a typed error.
import { PaperStackConnectionError, PaperStackError, type Problem } from './errors.js';
import { fileAnswerOf, type FileAnswer } from './file-answer.js';

/** How much of an unexpected answer's text the error keeps. */
const rawTextKept = 500;

/** The JSON in `text`, or `failed` when it is not JSON. */
function parsed(text: string): { value: unknown } | 'failed' {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return 'failed';
  }
}

function isProblem(body: unknown): body is Problem {
  if (typeof body !== 'object' || body === null) return false;
  const { code, detail } = body as Record<string, unknown>;
  return typeof code === 'string' && typeof detail === 'string';
}

function unexpected(response: Response, text: string, what: string): PaperStackError {
  const status = response.status;
  const kind = response.headers.get('content-type') ?? 'answer with no content type';
  const detail = `The answer was a ${String(status)} ${kind}${what}`;
  return new PaperStackError(
    {
      type: 'about:blank',
      title: 'Unexpected response',
      status,
      code: 'unexpected_response',
      detail,
    },
    response.headers,
    text.slice(0, rawTextKept),
  );
}

/** How the client sends a request: the global `fetch`, or a stand-in such as a test's. */
export type Fetch = (request: Request) => Promise<Response>;

/**
 * Sends `request` and reads its answer with `read`. When no answer came (or reading it failed),
 * throws `PaperStackConnectionError`; the caller's own abort passes through unchanged.
 */
async function reached<T>(
  request: Request,
  fetch: Fetch,
  read: (response: Response) => T | Promise<T>,
): Promise<T> {
  try {
    return await read(await fetch(request));
  } catch (error) {
    if (request.signal.aborted) throw error;
    throw new PaperStackConnectionError(new URL(request.url).origin, error);
  }
}

/** A response with its whole body read as text. */
const withText = async (response: Response) => ({ response, text: await response.text() });

/**
 * The error for a refusal: `PaperStackError` with the problem's fields, or with
 * `unexpected_response` when the answer is not a PaperStack problem.
 */
function refusalOf(response: Response, text: string): PaperStackError {
  const body = parsed(text);
  if (body !== 'failed' && isProblem(body.value)) {
    return new PaperStackError({ ...body.value, status: response.status }, response.headers);
  }
  return unexpected(response, text, ', not a PaperStack answer');
}

/**
 * Sends `request` and resolves to the JSON body of its success (`undefined` when it has none).
 * Otherwise it throws `PaperStackError` with the problem's fields for a refusal, `PaperStackError`
 * with `unexpected_response` for anything that is not a PaperStack answer, or
 * `PaperStackConnectionError` when no answer came. The caller's own abort passes through unchanged.
 */
export async function jsonAnswerTo(request: Request, fetch: Fetch): Promise<unknown> {
  const { response, text } = await reached(request, fetch, withText);
  if (!response.ok) throw refusalOf(response, text);
  if (text === '') return undefined;
  const body = parsed(text);
  if (body === 'failed') throw unexpected(response, text, ' whose body is not valid JSON');
  return body.value;
}

/**
 * Sends `request` to a route that answers a file and resolves to that file's stream and headers,
 * its body unread. A refusal (still JSON) or no answer throws as with `jsonAnswerTo`.
 */
export async function fileAnswerTo(request: Request, fetch: Fetch): Promise<FileAnswer> {
  const answer = await reached(request, fetch, async (response) =>
    response.ok ? { file: fileAnswerOf(response) } : await withText(response),
  );
  if ('file' in answer) return answer.file;
  throw refusalOf(answer.response, answer.text);
}
