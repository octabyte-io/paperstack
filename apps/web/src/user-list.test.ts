import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import type { paths } from './lib/api/schema.gen';
import { findUsers, usersUnlistedText } from './user-list';

/** A client whose api answers every call with `status` and `body`, recording what was sent. */
function clientAnswering(status: number, body: unknown, sent: string[] = []) {
  return createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: (request) => {
      sent.push(`${request.method} ${request.url}`);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    },
  });
}

const sara = { id: 'u1', name: 'Sara Hill', deactivated: false };
const hassan = { id: 'u2', name: 'Hassan Ali', deactivated: false };

describe('finding users on the user list', () => {
  it('asks for the users whose name contains what was typed, tidied, and hands back the page', async () => {
    const sent: string[] = [];
    const page = { items: [hassan, sara], nextCursor: 'next' };

    expect(await findUsers('  sa ', {}, clientAnswering(200, page, sent))).toEqual({
      kind: 'found',
      page,
    });
    expect(sent).toEqual(['GET http://paperstack.test/api/v1/users?q=sa']);
  });

  it('asks for every user from A to Z for an empty box, going on after a cursor', async () => {
    const sent: string[] = [];
    const page = { items: [sara], nextCursor: null };

    expect(await findUsers('', { cursor: 'next' }, clientAnswering(200, page, sent))).toEqual({
      kind: 'found',
      page,
    });
    expect(sent).toEqual(['GET http://paperstack.test/api/v1/users?cursor=next']);
  });

  it('asks for deactivated users too when they are wanted, to filter by them', async () => {
    const sent: string[] = [];
    const page = { items: [sara], nextCursor: null };

    await findUsers('sa', { withDeactivated: true }, clientAnswering(200, page, sent));

    expect(sent).toEqual(['GET http://paperstack.test/api/v1/users?q=sa&deactivated=include']);
  });

  it('says the users could not be listed when the api refuses or never answers', async () => {
    const unreachable = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    const failed = { kind: 'failed', message: usersUnlistedText() };

    expect(await findUsers('sa', {}, clientAnswering(500, {}))).toEqual(failed);
    expect(await findUsers('sa', {}, unreachable)).toEqual(failed);
  });

  it('says how long to wait when the flood limit refused the list', async () => {
    const refused = {
      status: 429,
      code: 'rate_limited',
      detail: 'Too many requests. Try again in 7 seconds.',
    };

    expect(await findUsers('sa', {}, clientAnswering(429, refused))).toEqual({
      kind: 'failed',
      message: "Users couldn't be listed. Too many requests. Try again in 7 seconds.",
    });
  });
});
