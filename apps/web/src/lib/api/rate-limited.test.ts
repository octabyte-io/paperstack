import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import { troubleText } from '../../form-problem';
import { wordRateLimits } from './rate-limited';
import type { paths } from './schema.gen';

const problem =
  (status: number, code: string, headers: Record<string, string> = {}) =>
  () =>
    new Response(
      JSON.stringify({
        code,
        title: 'Refused',
        status,
        detail: 'The api says so.',
        instance: '/x',
      }),
      { status, headers: { 'content-type': 'application/problem+json', ...headers } },
    );

/** A browser-side client whose api always answers `answer`. */
function clientAnswering(answer: () => Response) {
  const client = createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: () => Promise.resolve(answer()),
  });
  client.use(wordRateLimits());
  return client;
}

describe('the shared browser-side api client when the flood limit refuses a call', () => {
  it('words the refusal with the wait from Retry-After, keeping the rest of the answer', async () => {
    const client = clientAnswering(problem(429, 'rate_limited', { 'retry-after': '42' }));

    const { response, error } = await client.PATCH('/api/v1/tags/{id}', {
      params: { path: { id: 't1' } },
      body: { name: 'Taxes' },
    });

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('42');
    expect(error).toMatchObject({
      code: 'rate_limited',
      status: 429,
      detail: 'Too many requests. Try again in 42 seconds.',
    });
    expect(troubleText(error)).toBe('Too many requests. Try again in 42 seconds.');
  });

  it('says "in a moment" when the answer has no usable wait', async () => {
    const { error } = await clientAnswering(problem(429, 'rate_limited')).GET('/api/v1/me');

    expect(troubleText(error)).toBe('Too many requests. Try again in a moment.');
  });

  it("leaves the brake's refusal and every other answer as the api gave it", async () => {
    const answers = [
      problem(429, 'too_many_attempts', { 'retry-after': '900' }),
      problem(500, 'internal_error'),
      problem(403, 'not_allowed'),
      () => new Response('not json', { status: 429 }),
    ];
    for (const answer of answers) {
      const { error } = await clientAnswering(answer).GET('/api/v1/me');
      const plain = await createClient<paths>({
        baseUrl: 'http://paperstack.test',
        fetch: () => Promise.resolve(answer()),
      }).GET('/api/v1/me');
      expect(error).toEqual(plain.error);
      expect(troubleText(error)).toBe(
        "PaperStack's server had a problem or didn't answer. Try again in a moment.",
      );
    }
  });
});
