import type { Middleware } from 'openapi-fetch';
import { cache } from 'react';
import { tooManyRequestsText } from '../../form-problem';
import { isProblem } from './problem-answer';

/** Whether an api answer (`status` and its parsed `body`) is the flood limit's `429 rate_limited`. */
export function isRateLimited(status: number | undefined, body: unknown): boolean {
  return isProblem(status, body, 429, 'rate_limited');
}

/** The parsed body of `response` when it is the flood limit's refusal, else `undefined`. */
async function floodLimitRefusal(response: Response): Promise<object | undefined> {
  if (response.status !== 429) return undefined;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  return isRateLimited(response.status, body) ? (body as object) : undefined;
}

/**
 * Part of the shared browser-side api client: when the flood limit refuses a call
 * (`429 rate_limited`), the answer's `detail` becomes the shared "Too many requests. Try again in
 * N seconds." with the wait from its `Retry-After` header, so every place that shows a failed
 * call's message (see `troubleText`) says how long to wait. Everything else in the answer stays
 * as the api gave it; the brake's `too_many_attempts` is left alone.
 */
export function wordRateLimits(): Middleware {
  return {
    async onResponse({ response }) {
      const body = await floodLimitRefusal(response);
      if (body === undefined) return;
      const detail = tooManyRequestsText(response.headers.get('retry-after'));
      return new Response(JSON.stringify({ ...body, detail }), {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    },
  };
}

/**
 * The flood-limit refusal met while rendering this page on the server, if any: its `Retry-After`
 * header (`null` when it had none). One per request (React's `cache`), so each visitor's page sees
 * only its own.
 */
const metThisRequest = cache((): { retryAfter?: string | null } => ({}));

/**
 * Part of the server-side api client: notes a flood-limit refusal (`429 rate_limited`) met while
 * this request renders, for {@link rateLimitMet}.
 */
export function noteRateLimits(): Middleware {
  return {
    async onResponse({ response }) {
      if ((await floodLimitRefusal(response)) !== undefined)
        metThisRequest().retryAfter = response.headers.get('retry-after');
    },
  };
}

/**
 * The shared "Too many requests" message when one of the api calls made while rendering this page
 * on the server was refused by the flood limit; `undefined` when none was.
 */
export function rateLimitMet(): string | undefined {
  const { retryAfter } = metThisRequest();
  return retryAfter === undefined ? undefined : tooManyRequestsText(retryAfter);
}
