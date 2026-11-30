import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const member = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com' },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.delete',
    'team.view',
    'organization.editSettings',
    'email.sendTest',
  ],
};

// Uploads keep going across the signed-in pages, but they start only on Documents: the other
// pages open with no picker, and no page opens with the upload panel.
describe('the signed-in pages other than Documents, for someone who may upload', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answerMe(member);
    api.answer('/api/v1/tags', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it.each([
    '/tags',
    '/team',
    '/trash',
    '/profile',
    '/exports',
    '/settings/organization',
    '/settings/email',
    '/status',
  ])('%s opens with no file picker and no upload panel', async (path) => {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).not.toMatch(/<input[^>]*type="file"/);
    expect(html).not.toContain('aria-label="Uploads"');
  });

  // Uploads are on by role alone, so no page outside Documents needs the upload limits: a failing
  // limits answer can't take the upload controls away from someone who may upload.
  it('never asks the api for the upload limits', () => {
    expect(api.received.filter(({ url }) => url === '/api/v1/uploads/limits')).toEqual([]);
  });
});
