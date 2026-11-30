import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import type { paths } from './schema.gen';
import { sendToSignInWhenSessionEnds } from './session-ended';

const notSignedIn = () =>
  new Response(JSON.stringify({ code: 'not_signed_in', title: 'Not signed in', status: 401 }), {
    status: 401,
    headers: { 'content-type': 'application/problem+json' },
  });

/** A browser-side client on page `here`, whose api always answers `answer`; returns where it went. */
function clientOn(here: string, answer: () => Response) {
  const went: string[] = [];
  const client = createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: () => Promise.resolve(answer()),
  });
  const page = new URL(here, 'http://paperstack.test');
  client.use(
    sendToSignInWhenSessionEnds({
      here: () => ({ pathname: page.pathname, search: page.search }),
      go: (address) => went.push(address),
    }),
  );
  return { client, went };
}

describe('the shared browser-side api client when the session has ended', () => {
  it('goes to sign-in with the current page as next and the session-ended note', async () => {
    const { client, went } = clientOn('/documents?page=2', notSignedIn);

    const { response } = await client.GET('/api/v1/me');

    expect(response.status).toBe(401);
    expect(went).toEqual(['/sign-in?next=%2Fdocuments%3Fpage%3D2&expired=1']);
  });

  it('leaves next off on the home page', async () => {
    const { client, went } = clientOn('/', notSignedIn);

    await client.GET('/api/v1/me');

    expect(went).toEqual(['/sign-in?expired=1']);
  });

  it('stays put for other answers', async () => {
    const invalid = () =>
      new Response(JSON.stringify({ code: 'invalid_credentials' }), { status: 401 });
    const fine = () => new Response(JSON.stringify({ done: true }), { status: 200 });

    const first = clientOn('/documents', invalid);
    await first.client.GET('/api/v1/me');
    const second = clientOn('/documents', fine);
    await second.client.GET('/api/v1/setup');

    expect([...first.went, ...second.went]).toEqual([]);
  });

  it('leaves signing in and out to their own pages', async () => {
    const { client, went } = clientOn('/', notSignedIn);

    await client.DELETE('/api/v1/session');

    expect(went).toEqual([]);
  });
});
