import { describe, expect, it } from 'vitest';

import { PaperStack, PaperStackConnectionError, PaperStackError } from './index.js';

const url = 'https://dms.example.com';

/** A client whose every call is answered by `answer()`. */
function clientAnswering(answer: () => Response) {
  return new PaperStack({ url, fetch: () => Promise.resolve(answer()) });
}

/** The error a call to `GET /api/v1/tags` throws, failing the test when it resolves. */
async function failureOf(ps: PaperStack, signal?: AbortSignal): Promise<unknown> {
  try {
    await ps.request('GET /api/v1/tags', {}, signal ? { signal } : {});
  } catch (error) {
    return error;
  }
  throw new Error('the call resolved');
}

function problem(status: number, code: string, detail: string, extra: object = {}) {
  return Response.json(
    { type: 'about:blank', title: 'Refused', status, detail, code, ...extra },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
}

describe('a refused call', () => {
  it('throws PaperStackError with the problem’s status, code, detail, whole body and headers', async () => {
    const ps = clientAnswering(() => {
      const answer = problem(429, 'rate_limited', 'Too many calls, try again in 30 seconds');
      answer.headers.set('retry-after', '30');
      return answer;
    });

    const error = await failureOf(ps);

    expect(error).toBeInstanceOf(PaperStackError);
    expect(error).toMatchObject({
      name: 'PaperStackError',
      message: 'rate_limited: Too many calls, try again in 30 seconds',
      status: 429,
      code: 'rate_limited',
      detail: 'Too many calls, try again in 30 seconds',
      problem: {
        type: 'about:blank',
        title: 'Refused',
        status: 429,
        code: 'rate_limited',
        detail: 'Too many calls, try again in 30 seconds',
      },
    });
    expect((error as PaperStackError).headers.get('retry-after')).toBe('30');
  });

  it('keeps extra problem members readable, such as the clashing tag', async () => {
    const tag = { id: 't1', name: 'Paid', color: 'green' };
    const ps = clientAnswering(() =>
      problem(409, 'tag_name_taken', 'A tag with this name already exists', { tag }),
    );

    const error = (await failureOf(ps)) as PaperStackError;

    expect(error.message).toBe('tag_name_taken: A tag with this name already exists');
    expect(error.problem.tag).toEqual(tag);
  });

  it('treats a refused access token as an ordinary PaperStackError and calls only once', async () => {
    let calls = 0;
    const ps = clientAnswering(() => {
      calls += 1;
      return problem(401, 'invalid_token', 'The access token is not valid');
    });

    const error = await failureOf(ps);

    expect(error).toBeInstanceOf(PaperStackError);
    expect(error).toMatchObject({ status: 401, code: 'invalid_token' });
    expect(calls).toBe(1);
  });
});

describe('a call that gets no answer', () => {
  it('throws PaperStackConnectionError with the fetch error as its cause and no status or code', async () => {
    const refused = new TypeError('fetch failed');
    const ps = new PaperStack({ url, fetch: () => Promise.reject(refused) });

    const error = await failureOf(ps);

    expect(error).toBeInstanceOf(PaperStackConnectionError);
    expect(error).not.toBeInstanceOf(PaperStackError);
    expect(error).toMatchObject({
      name: 'PaperStackConnectionError',
      message: 'Could not reach https://dms.example.com: fetch failed',
      cause: refused,
    });
    expect(error).not.toHaveProperty('status');
    expect(error).not.toHaveProperty('code');
  });

  it('throws PaperStackConnectionError when the connection drops while the answer is read', async () => {
    const dropped = new TypeError('terminated');
    const body = new ReadableStream({
      start: (controller) => {
        controller.error(dropped);
      },
    });
    const ps = clientAnswering(() => new Response(body, { status: 200 }));

    const error = await failureOf(ps);

    expect(error).toBeInstanceOf(PaperStackConnectionError);
    expect(error).toMatchObject({ cause: dropped });
  });

  it('passes the caller’s own abort through unchanged', async () => {
    const controller = new AbortController();
    const ps = new PaperStack({
      url,
      fetch: (request) =>
        new Promise((_, reject) => {
          request.signal.addEventListener('abort', () => {
            reject(request.signal.reason as Error);
          });
        }),
    });

    const failing = failureOf(ps, controller.signal);
    controller.abort();
    const error = await failing;

    expect(error).toBe(controller.signal.reason);
    expect(error).toMatchObject({ name: 'AbortError' });
  });
});

describe('an answer that is not a PaperStack answer', () => {
  it('throws unexpected_response with the real status and the start of a proxy’s HTML page', async () => {
    const page = `<html><head><title>502 Bad Gateway</title></head><body>${'x'.repeat(1000)}</body></html>`;
    const ps = clientAnswering(
      () => new Response(page, { status: 502, headers: { 'content-type': 'text/html' } }),
    );

    const error = (await failureOf(ps)) as PaperStackError;

    expect(error).toBeInstanceOf(PaperStackError);
    expect(error).toMatchObject({
      status: 502,
      code: 'unexpected_response',
      detail: 'The answer was a 502 text/html, not a PaperStack answer',
      message: 'unexpected_response: The answer was a 502 text/html, not a PaperStack answer',
    });
    expect(error.rawText?.startsWith('<html><head><title>502 Bad Gateway</title>')).toBe(true);
    expect(error.rawText?.length).toBeLessThan(page.length);
  });

  it('throws unexpected_response for a bare-text 500', async () => {
    const ps = clientAnswering(() => new Response('Internal Server Error', { status: 500 }));

    const error = (await failureOf(ps)) as PaperStackError;

    expect(error).toMatchObject({
      status: 500,
      code: 'unexpected_response',
      detail: 'The answer was a 500 text/plain;charset=UTF-8, not a PaperStack answer',
      rawText: 'Internal Server Error',
    });
  });

  it('throws unexpected_response for a success whose body is not JSON', async () => {
    const ps = clientAnswering(
      () => new Response('{"items": [', { headers: { 'content-type': 'application/json' } }),
    );

    const error = (await failureOf(ps)) as PaperStackError;

    expect(error).toMatchObject({
      status: 200,
      code: 'unexpected_response',
      detail: 'The answer was a 200 application/json whose body is not valid JSON',
      rawText: '{"items": [',
    });
  });

  it('treats a JSON error body that is not a problem as unexpected', async () => {
    const ps = clientAnswering(() => Response.json({ error: 'gateway timeout' }, { status: 504 }));

    const error = (await failureOf(ps)) as PaperStackError;

    expect(error).toMatchObject({
      status: 504,
      code: 'unexpected_response',
      problem: { status: 504, code: 'unexpected_response' },
      rawText: '{"error":"gateway timeout"}',
    });
  });

  it('carries no raw text on a real problem', async () => {
    const ps = clientAnswering(() => problem(404, 'tag_not_found', 'No such tag'));
    const error = (await failureOf(ps)) as PaperStackError;
    expect(error.message).toBe('tag_not_found: No such tag');
    expect(error.rawText).toBeUndefined();
  });
});
