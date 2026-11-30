import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sharedMeFor } from './shared-me';
import { FakeApi } from './testing/fake-api';
import { type RunningWeb, startWeb } from './testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: false },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'team.view',
    'team.invite',
    'organization.editSettings',
  ],
};

const forged = encodeURIComponent(
  JSON.stringify({ ...jane, user: { ...jane.user, name: 'Mallory Fake' } }),
);

describe('the sign-in check in the proxy', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  beforeEach(() => {
    api.received.length = 0;
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  const meCalls = () => api.received.filter(({ url }) => url === '/api/v1/me');

  it('sends a signed-out visitor to sign-in with a 307 nobody caches', async () => {
    api.answerMe(undefined);

    const response = await fetch(`${web.url}/documents?page=2`, { redirect: 'manual' });

    expect(response.status).toBe(307);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const location = new URL(response.headers.get('location') ?? '', web.url);
    expect(location.pathname + location.search).toBe('/sign-in?next=%2Fdocuments%3Fpage%3D2');
  });

  it('asks the api as the visitor: their cookie and one clean address, scheme and host', async () => {
    api.answerMe(jane);

    // The test's own address is localhost, which web trusts by default.
    await fetch(`${web.url}/`, {
      headers: { cookie: 'paperstack_session=abc', 'x-forwarded-for': '6.6.6.6, 203.0.113.7' },
    });

    const [call] = meCalls();
    expect(call?.headers).toMatchObject({
      cookie: 'paperstack_session=abc',
      'x-forwarded-for': '203.0.113.7',
      'x-forwarded-proto': 'http',
      'x-forwarded-host': new URL(web.url).host,
    });
  });

  it('asks the api once for a page and the prefetches of its links, not once each', async () => {
    api.answerMe(jane);
    const session = { cookie: 'paperstack_session=busy' };

    expect((await fetch(`${web.url}/`, { headers: session })).status).toBe(200);
    const prefetches = await Promise.all(
      ['/', '/documents', '/tags', '/trash', '/search?q=tax'].flatMap((path) =>
        Array.from({ length: 6 }, () =>
          fetch(`${web.url}${path}`, { headers: { ...session, rsc: '1' }, redirect: 'manual' }),
        ),
      ),
    );

    // Every one went through as Jane: none was sent to sign-in or failed to reach the api.
    for (const response of prefetches) {
      expect(response.headers.get('location') ?? '').not.toContain('/sign-in');
      expect(response.status).toBeLessThan(500);
    }
    expect(meCalls()).toHaveLength(1);
    // Another person never takes Jane's answer, and Jane asks again once it is a moment old.
    await fetch(`${web.url}/`, { headers: { cookie: 'paperstack_session=other' } });
    await delay(sharedMeFor);
    await fetch(`${web.url}/`, { headers: session });
    expect(meCalls()).toHaveLength(3);
  });

  it('asks again once a change went to the api, and always for the sign-in page', async () => {
    api.answerMe(jane);
    const session = { cookie: 'paperstack_session=changing' };
    await fetch(`${web.url}/`, { headers: session });
    await fetch(`${web.url}/`, { headers: session });
    expect(meCalls()).toHaveLength(1);

    // Reading through /api changes nothing; a change (here a sign-out) may end the session.
    await fetch(`${web.url}/api/v1/documents`, { headers: session });
    await fetch(`${web.url}/`, { headers: session });
    expect(meCalls()).toHaveLength(1);
    await fetch(`${web.url}/api/v1/sessions/current`, { method: 'DELETE', headers: session });
    await fetch(`${web.url}/`, { headers: session });
    expect(meCalls()).toHaveLength(2);

    await fetch(`${web.url}/sign-in`, { headers: session, redirect: 'manual' });
    expect(meCalls()).toHaveLength(3);
  });

  it('passes a refreshed session cookie from the api on to the browser', async () => {
    const refreshed = 'paperstack_session=abc; Max-Age=1209600; Path=/; HttpOnly; SameSite=Lax';
    api.answerMe(jane, { 'set-cookie': refreshed });

    const response = await fetch(`${web.url}/`, {
      headers: { cookie: 'paperstack_session=refreshing' },
    });

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toContain(refreshed);
  });

  it('passes the cleared cookie on with the session-ended redirect', async () => {
    const cleared = 'paperstack_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax';
    api.answerMe(undefined, { 'set-cookie': cleared });

    const response = await fetch(`${web.url}/documents`, {
      headers: { cookie: 'paperstack_session=old' },
      redirect: 'manual',
    });

    expect(response.headers.get('location')).toMatch(/\/sign-in\?next=%2Fdocuments&expired=1$/);
    expect(response.headers.getSetCookie()).toContain(cleared);
  });

  it('shows pages the signed-in person, never a copy of the internal header a visitor sent', async () => {
    api.answerMe(jane);

    const html = await (
      await fetch(`${web.url}/`, {
        headers: { cookie: 'paperstack_session=abc', 'x-paperstack-signed-in': forged },
      })
    ).text();

    expect(html).toContain('User menu for Jane Müller');
    expect(html).not.toContain('Mallory');
  });

  it('shows the sign-in page to a signed-out visitor, with the email from setup filled in', async () => {
    api.answerMe(undefined);

    const response = await fetch(`${web.url}/sign-in?email=jane%40acme.com`);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toMatch(/<input[^>]*name="email"[^>]*value="jane@acme.com"/);
    expect(html).toMatch(/<input[^>]*autocomplete="current-password"/i);
    expect(html).toContain('Setup is done');
    expect(html).toMatch(/<a[^>]*href="\/forgot-password"[^>]*>Forgot password\?<\/a>/);
  });

  it('answers 503 in place when the api can’t say who is signed in', async () => {
    api.answer('/api/v1/me', { status: 500, body: '{}' });

    const response = await fetch(`${web.url}/documents`, { redirect: 'manual' });

    expect(response.status).toBe(503);
    expect(await response.text()).toMatch(/can(’|&#x27;|')t reach its server/);
  });
});
