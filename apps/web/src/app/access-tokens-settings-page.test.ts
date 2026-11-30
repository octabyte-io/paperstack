import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const owner = {
  user: { id: 'u1', name: 'Sara Khan', email: 'sara@acme.com' },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: [
    'documents.view',
    'documents.download',
    'team.view',
    'organization.editSettings',
    'audit.view',
    'accessTokens.manageAll',
  ],
};

const member = {
  ...owner,
  user: { id: 'u2', name: 'Ali Hassan', email: 'ali@acme.com' },
  membership: { id: 'm2', organizationId: 'o1', role: 'member' },
  can: ['documents.view', 'documents.download', 'documents.upload'],
};

const aliId = '5b0c1f4e-0000-4000-8000-000000000002';

const people = [
  {
    id: '5b0c1f4e-0000-4000-8000-000000000001',
    userId: 'u1',
    name: 'Sara Khan',
    email: 'sara@acme.com',
    role: 'owner',
    joinedAt: '2026-09-01T08:00:00.000Z',
    lastSignedInAt: null,
    deactivatedAt: null,
  },
  {
    id: aliId,
    userId: 'u2',
    name: 'Ali Hassan',
    email: 'ali@acme.com',
    role: 'member',
    joinedAt: '2026-09-15T08:00:00.000Z',
    lastSignedInAt: null,
    deactivatedAt: null,
  },
];

const backup = {
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000t1',
  name: 'Backup script',
  hint: 'x9Yz',
  scopes: ['documents:read'],
  createdAt: '2026-10-10T08:00:00.000Z',
  expiresAt: '2027-10-10T08:00:00.000Z',
  lastUsedAt: null,
  lastUsedIp: null,
  lastUsedProgram: null,
  status: 'working',
  revokedAt: null,
  revokedBy: null,
  person: { membershipId: aliId, name: 'Ali Hassan', email: 'ali@acme.com' },
};

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

describe('Settings → Access tokens at /settings/access-tokens', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person. */
  async function open(path = '/settings/access-tokens') {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return {
      response,
      html,
      main: textOf(html, /<main[^>]*>(.*?)<\/main>/s),
      sections: textOf(html, /<ul[^>]*aria-label="Settings sections"[^>]*>(.*?)<\/ul>/s),
    };
  }

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/memberships', {
      status: 200,
      body: JSON.stringify({ items: people, nextCursor: null }),
    });
    api.answer('/api/v1/organization/access-tokens', {
      status: 200,
      body: JSON.stringify({ items: [backup], nextCursor: null }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('lists everyone’s tokens grouped by person for a role holding accessTokens.manageAll', async () => {
    api.answerMe(owner);

    const { response, html, main, sections } = await open();

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Access tokens · PaperStack</title>');
    expect(sections).toContain('Access tokens');
    expect(html).toMatch(/<a(?=[^>]*href="\/settings\/access-tokens")(?=[^>]*aria-current="page")/);
    expect(html).toMatch(/role="rowgroup"[^>]*aria-label="Ali Hassan’s tokens"/);
    expect(main).toContain('Backup script');
    expect(main).toContain('pst_…x9Yz');
    expect(main).not.toContain('Revoke all');
    const asked = api.received
      .filter(({ url }) => url.startsWith('/api/v1/organization/access-tokens'))
      .at(-1);
    expect(asked?.url).toBe('/api/v1/organization/access-tokens');
    expect(asked?.headers.cookie).toBe(api.cookie);
  });

  it('filters to one person from the address, with "Revoke all"', async () => {
    api.answerMe(owner);

    const { main } = await open(`/settings/access-tokens?person=${aliId}`);

    const asked = api.received
      .filter(({ url }) => url.startsWith('/api/v1/organization/access-tokens'))
      .at(-1);
    expect(asked?.url).toBe(`/api/v1/organization/access-tokens?person=${aliId}`);
    expect(main).toContain('Person: Ali Hassan');
    expect(main).toContain('Revoke all…');
  });

  it('shows the "no access" screen, and no section, to a role without accessTokens.manageAll', async () => {
    api.answerMe(member);
    const before = api.received.length;

    const { response, main, sections } = await open();

    expect(response.status).toBe(200);
    expect(main).toContain("You don't have access to this page");
    expect(sections).not.toContain('Access tokens');
    expect(
      api.received
        .slice(before)
        .some(({ url }) => url.startsWith('/api/v1/organization/access-tokens')),
    ).toBe(false);
  });
});
