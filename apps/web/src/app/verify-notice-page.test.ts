import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: false },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: ['documents.view', 'documents.download', 'documents.upload', 'organization.editSettings'],
};

const verifiedJane = { ...jane, user: { ...jane.user, emailVerified: true } };

/** The text between the top bar and the sidebar, where the frame strip goes (tags stripped). */
function underTopBar(html: string): string {
  return (/<\/header>(.*?)<aside/s.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

describe('the verify notice in the app frame', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person and returns the page's HTML. */
  async function open(path: string): Promise<string> {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    expect(response.status).toBe(200);
    return response.text();
  }

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/documents', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
    api.answer('/api/v1/uploads/limits', {
      status: 200,
      body: JSON.stringify({ maxSizeBytes: 100 * 1024 * 1024, allowedTypes: null }),
    });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null, topDocumentCount: 0 }),
    });
    api.answer('/api/v1/sessions', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('shows an unverified person the strip under the top bar on every signed-in page', async () => {
    api.answerMe(jane);

    for (const path of ['/', '/profile']) {
      const strip = underTopBar(await open(path));

      expect(strip).toContain(
        "Verify your email address. We'll send a link to jane@acme.com, so password reset emails can reach you.",
      );
      expect(strip).toContain('Send verify email');
      expect(strip).toContain('Remind me later');
    }
  });

  it('marks the avatar of an unverified person', async () => {
    api.answerMe(jane);
    const html = await open('/');

    expect(html).toMatch(
      /<button[^>]*aria-label="User menu for Jane Müller: Verify your email address"[^>]*>.*?data-attention-dot/s,
    );
  });

  it('shows a verified person no strip and no dot', async () => {
    api.answerMe(verifiedJane);
    const html = await open('/');

    expect(underTopBar(html)).toBe('');
    expect(html).toContain('aria-label="User menu for Jane Müller"');
    expect(html).not.toContain('data-attention-dot');
  });
});
