import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const signedInWith = (can: string[]) => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com' },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can,
});

const documents = ['documents.view', 'documents.download', 'documents.upload'];

describe('the Settings hub at /settings', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `/settings` as the signed-in user. */
  async function openSettings() {
    const response = await fetch(`${web.url}/settings`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    return { response, html: await response.text() };
  }

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('leads to its first section, Organization, when the role may edit organization settings', async () => {
    api.answerMe(signedInWith([...documents, 'organization.editSettings', 'email.sendTest']));

    const { response } = await openSettings();

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/settings/organization');
  });

  it('shows the shared "no access" screen at /settings itself when the role may not', async () => {
    api.answerMe(signedInWith(documents));

    const { response, html } = await openSettings();
    const main = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Settings · PaperStack</title>');
    expect(main).toContain('You don&#x27;t have access to this page');
    expect(main).toMatch(/<a[^>]*href="\/"[^>]*>Go to documents<\/a>/);
  });
});
