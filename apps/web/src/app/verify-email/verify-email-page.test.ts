import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../../testing/fake-api';
import { type RunningWeb, startWeb } from '../../testing/start-web';

const ann = {
  user: { id: 'u1', name: 'Ann Lee', email: 'ann@example.com', emailVerified: false },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Docs', logoUrl: null },
  can: ['team.view', 'team.invite'],
};

// The token sits after `#`, which browsers never send: the page renders the same for every link,
// and only its button sends the token to the api.
describe('the verify page at /verify-email', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('opens signed out with no referrer sent on, without asking the api to verify', async () => {
    api.answerMe(undefined);
    const response = await fetch(`${web.url}/verify-email`, { redirect: 'manual' });
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(html).toContain('<title>Verify your email · PaperStack</title>');
    expect(html).toContain('Verify email address');
    expect(api.received.some(({ url }) => url.startsWith('/api/v1/email-verification'))).toBe(
      false,
    );
  });

  it('opens signed in too, instead of sending the person to Documents', async () => {
    api.answerMe(ann);
    const response = await fetch(`${web.url}/verify-email`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await response.text()).toContain('Verify email address');
  });
});
