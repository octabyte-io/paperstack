import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../../testing/fake-api';
import { type RunningWeb, startWeb } from '../../testing/start-web';

const ann = {
  user: { id: 'u1', name: 'Ann Lee', email: 'ann@example.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Docs', logoUrl: null },
  can: ['team.view', 'team.invite'],
};

// The token sits after `#`, which browsers never send: the page renders the same for every link,
// and its client piece reads the token and looks it up.
describe('the invite page at /invite', () => {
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

  it('opens signed out, checking the link, without asking the api about any invite', async () => {
    api.answerMe(undefined);
    const response = await fetch(`${web.url}/invite`, { redirect: 'manual' });
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Join your team · PaperStack</title>');
    expect(html).toContain('Checking link…');
    expect(api.received.some(({ url }) => url.startsWith('/api/v1/invites'))).toBe(false);
  });

  it('opens signed in too, instead of sending the person to Documents', async () => {
    api.answerMe(ann);
    const response = await fetch(`${web.url}/invite`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Checking link…');
  });
});
