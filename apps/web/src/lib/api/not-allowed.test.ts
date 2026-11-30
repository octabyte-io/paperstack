import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import { isLevelTooLow, isNotAllowed, refreshPageWhenNotAllowed } from './not-allowed';
import type { paths } from './schema.gen';

const refused = (code: string) => () =>
  new Response(JSON.stringify({ code, title: 'Not allowed', status: 403 }), {
    status: 403,
    headers: { 'content-type': 'application/problem+json' },
  });

/** A browser-side client whose api always answers `answer`; counts the page's soft refreshes. */
function clientAnswering(answer: () => Response) {
  const refreshed = { times: 0 };
  const client = createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: () => Promise.resolve(answer()),
  });
  client.use(
    refreshPageWhenNotAllowed({
      refresh: () => {
        refreshed.times += 1;
      },
    }),
  );
  return { client, refreshed };
}

describe('the shared browser-side api client when the role no longer allows a call', () => {
  it('soft-refreshes the page on 403 not_allowed, and still hands the answer to the caller', async () => {
    const { client, refreshed } = clientAnswering(refused('not_allowed'));

    const { response, error } = await client.POST('/api/v1/invites', {
      body: { email: 'kim@acme.com' },
    });

    expect(response.status).toBe(403);
    expect(error).toMatchObject({ code: 'not_allowed' });
    expect(refreshed.times).toBe(1);
  });

  it('stays put for the owner, oneself (own role or own membership), and other answers', async () => {
    const answers = [
      refused('owner_protected'),
      refused('own_role'),
      refused('own_membership'),
      refused('csrf_rejected'),
      () => new Response('not json', { status: 403 }),
      () => new Response(JSON.stringify({ code: 'not_allowed' }), { status: 400 }),
      () => new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 }),
    ];

    const counts = await Promise.all(
      answers.map(async (answer) => {
        const { client, refreshed } = clientAnswering(answer);
        await client.GET('/api/v1/documents');
        return refreshed.times;
      }),
    );

    expect(counts).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});

describe('the shared browser-side api client when the level in a folder no longer allows a call', () => {
  it('soft-refreshes the page on 403 level_too_low, as on not_allowed, and still hands the answer over', async () => {
    const { client, refreshed } = clientAnswering(refused('level_too_low'));

    const { response, error } = await client.PATCH('/api/v1/documents/{id}', {
      params: { path: { id: 'd1' } },
      body: { title: 'Invoice' },
    });

    expect(response.status).toBe(403);
    expect(error).toMatchObject({ code: 'level_too_low' });
    expect(refreshed.times).toBe(1);
  });

  it('tells a level refusal apart from a role refusal', () => {
    expect(isLevelTooLow(403, { code: 'level_too_low' })).toBe(true);
    expect(isLevelTooLow(403, { code: 'not_allowed' })).toBe(false);
    expect(isNotAllowed(403, { code: 'level_too_low' })).toBe(false);
    expect(isLevelTooLow(400, { code: 'level_too_low' })).toBe(false);
  });
});
