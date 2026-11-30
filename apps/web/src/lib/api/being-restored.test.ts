import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import { isBeingRestored, reloadWhenBeingRestored } from './being-restored';
import type { paths } from './schema.gen';

const beingRestored = () =>
  new Response(
    JSON.stringify({
      code: 'being_restored',
      status: 503,
      detail: 'PaperStack is being restored. Try again in a few minutes.',
    }),
    { status: 503, headers: { 'content-type': 'application/problem+json' } },
  );

/** A browser-side client whose api always answers `answer`; counts the page's reloads. */
function clientAnswering(answer: () => Response) {
  const page = {
    reloads: 0,
    reload: () => {
      page.reloads++;
    },
  };
  const client = createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: () => Promise.resolve(answer()),
  });
  client.use(reloadWhenBeingRestored(page));
  return { client, page };
}

describe('the shared browser-side api client while PaperStack is being restored', () => {
  it('reloads the page, so it shows the being-restored page in its place', async () => {
    const { client, page } = clientAnswering(beingRestored);

    const { response } = await client.GET('/api/v1/me');

    expect(response.status).toBe(503);
    expect(page.reloads).toBe(1);
  });

  it('stays put for other answers', async () => {
    const workerDown = () =>
      new Response(JSON.stringify({ code: 'plugin_worker_down' }), { status: 503 });
    const fine = () => new Response(JSON.stringify({ done: true }), { status: 200 });

    const first = clientAnswering(workerDown);
    await first.client.GET('/api/v1/me');
    const second = clientAnswering(fine);
    await second.client.GET('/api/v1/setup');

    expect(first.page.reloads + second.page.reloads).toBe(0);
  });
});

describe('isBeingRestored', () => {
  it('knows the answer only by its status and code', () => {
    expect(isBeingRestored(503, { code: 'being_restored' })).toBe(true);
    expect(isBeingRestored(503, { code: 'plugin_worker_down' })).toBe(false);
    expect(isBeingRestored(500, { code: 'being_restored' })).toBe(false);
    expect(isBeingRestored(503, undefined)).toBe(false);
  });
});
