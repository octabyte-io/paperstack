import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const signedInAs = (role: 'owner' | 'member') => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com' },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can:
    role === 'owner'
      ? [
          'documents.view',
          'documents.download',
          'documents.upload',
          'team.view',
          'team.invite',
          'accessTokens.manageAll',
        ]
      : ['documents.view', 'documents.download', 'documents.upload'],
});

const people = [
  {
    id: 'm1',
    userId: 'u1',
    name: 'Jane Müller',
    email: 'jane@acme.com',
    role: 'owner',
    joinedAt: '2026-09-01T08:00:00.000Z',
    lastSignedInAt: '2026-10-09T16:21:00.000Z',
    deactivatedAt: null,
  },
  {
    id: 'm2',
    userId: 'u2',
    name: 'Lina Park',
    email: 'lina@acme.com',
    role: 'member',
    joinedAt: '2026-09-15T08:00:00.000Z',
    lastSignedInAt: null,
    deactivatedAt: null,
  },
];

const invites = [
  {
    id: 'i2',
    email: 'cy@acme.com',
    role: 'viewer',
    status: 'pending',
    invitedBy: { id: 'u1', name: 'Jane Müller' },
    sentAt: '2026-10-05T08:00:00.000Z',
    expiresAt: '2026-10-12T08:00:00.000Z',
  },
  {
    id: 'i1',
    email: 'bo@acme.com',
    role: 'member',
    status: 'expired',
    invitedBy: { id: 'u1', name: 'Jane Müller' },
    sentAt: '2026-09-20T08:00:00.000Z',
    expiresAt: '2026-09-27T08:00:00.000Z',
  },
];

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

describe('the Team page at /team', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person. */
  async function open(path: string) {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return {
      response,
      html,
      main: textOf(html, /<main[^>]*>(.*?)<\/main>/s),
      sidebar: textOf(html, /<aside[^>]*>(.*?)<\/aside>/s),
    };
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
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  describe('for the owner', () => {
    beforeAll(() => {
      api.answerMe(signedInAs('owner'));
      api.answer('/api/v1/memberships', {
        status: 200,
        body: JSON.stringify({ items: people, nextCursor: null }),
      });
      api.answer('/api/v1/invites', {
        status: 200,
        body: JSON.stringify({ items: invites, nextCursor: null }),
      });
    });

    it('shows the Team item in the sidebar, current on the Team page', async () => {
      const documents = await open('/');
      const team = await open('/team');

      expect(documents.sidebar).toContain('Team');
      expect(team.response.status).toBe(200);
      expect(team.html).toContain('<title>Team · PaperStack</title>');
      expect(textOf(team.html, /<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/s)).toBe('Team');
    });

    it('lists the people in the order they joined, each row with no buttons, only a link to their access tokens', async () => {
      const { html, main } = await open('/team');
      const rows = [...html.matchAll(/<div[^>]*role="row"[^>]*data-membership="(\w+)"/g)];
      const firstRow = /<div[^>]*data-membership="m1".*?(?=<div[^>]*data-membership="m2")/s.exec(
        html,
      );

      expect(main).toContain('2 people');
      expect(rows.map((row) => row[1])).toEqual(['m1', 'm2']);
      expect(main).toContain('Jane Müller');
      expect(main).toContain('jane@acme.com');
      expect(main).toContain('Owner');
      expect(main).toContain('Lina Park');
      expect(main).toContain('Member');
      expect(main).toContain('Never signed in');
      expect(html).toContain('dateTime="2026-09-01T08:00:00.000Z"');
      expect(html).toContain('dateTime="2026-10-09T16:21:00.000Z"');
      expect(firstRow?.[0]).not.toContain('<button');
      expect(firstRow?.[0]).toContain('href="/settings/access-tokens?person=m1"');
      expect(firstRow?.[0]).toContain('See their access tokens');
    });

    it('lists the invites after the people, newest first, then the invite row last', async () => {
      const { html, main } = await open('/team');
      const rows = [
        ...html.matchAll(/<div[^>]*role="row"[^>]*data-(membership|invite|add)="(\w*)"/g),
      ];
      const expiredRow = /<div[^>]*data-invite="i1".*?(?=<div[^>]*data-add)/s.exec(html);

      expect(rows.map((row) => `${String(row[1])}:${String(row[2])}`)).toEqual([
        'membership:m1',
        'membership:m2',
        'invite:i2',
        'invite:i1',
        'add:',
      ]);
      expect(main).toContain('cy@acme.com');
      expect(main).toContain('Pending');
      expect(textOf(expiredRow?.[0] ?? '', /(.*)/s)).toContain('Expired');
      expect(main).toContain('+ Invite someone by email');
    });

    it('labels each invite with the role it joins as, with no role picker', async () => {
      const { html } = await open('/team');
      const invitesHtml =
        /<div[^>]*data-invite="i2".*?(?=<div[^>]*data-add)/s.exec(html)?.[0] ?? '';
      const viewerRow = /<div[^>]*data-invite="i2".*?(?=<div[^>]*data-invite="i1")/s.exec(html);
      const memberRow = /<div[^>]*data-invite="i1".*?(?=<div[^>]*data-add)/s.exec(html);

      expect(textOf(viewerRow?.[0] ?? '', /(.*)/s)).toContain('Joins as Viewer');
      expect(textOf(memberRow?.[0] ?? '', /(.*)/s)).toContain('Joins as Member');
      expect(invitesHtml).not.toContain('<button');
      expect(invitesHtml).not.toContain('aria-haspopup');
    });

    it('asks the api for the invites as the visitor', async () => {
      await open('/team');
      const asked = api.received.filter(({ url }) => url.startsWith('/api/v1/invites')).at(-1);

      expect(asked?.method).toBe('GET');
      expect(asked?.headers.cookie).toBe(api.cookie);
    });

    it('offers the All, People, Invites and Deactivated filters', async () => {
      const { html } = await open('/team');
      const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>(.*?)<\/button>/gs)].map((tab) =>
        textOf(tab[0], /(.*)/s),
      );

      expect(tabs).toEqual(['All', 'People', 'Invites', 'Deactivated']);
    });

    it('asks the api for the people as the visitor', async () => {
      await open('/team');
      const asked = api.received.filter(({ url }) => url.startsWith('/api/v1/memberships')).at(-1);

      expect(asked?.method).toBe('GET');
      expect(asked?.headers.cookie).toBe(api.cookie);
    });
  });

  describe.each([
    ['the Owner', 'm1', 'owner'],
    ['an Admin', 'm3', 'admin'],
  ] as const)('role controls for %s', (_, yourMembershipId, yourRole) => {
    const team = [
      people[0],
      { ...people[1], id: 'm3', userId: 'u3', name: 'Priya Nair', role: 'admin' },
      { ...people[1], id: 'm4', userId: 'u4', name: 'Tom Becker', role: 'admin' },
      people[1],
      { ...people[1], id: 'm5', userId: 'u5', name: 'Aisha Khan', role: 'viewer' },
    ];

    /** The HTML of membership `id`'s row, up to the next row. */
    const rowOf = (html: string, id: string) =>
      new RegExp(`<div[^>]*data-membership="${id}".*?(?=<div[^>]*role="row")`, 's').exec(
        html,
      )?.[0] ?? '';

    beforeAll(() => {
      api.answerMe({
        ...signedInAs('owner'),
        membership: { id: yourMembershipId, organizationId: 'o1', role: yourRole },
        can: [...signedInAs('owner').can, 'team.changeRole'],
      });
      api.answer('/api/v1/memberships', {
        status: 200,
        body: JSON.stringify({ items: team, nextCursor: null }),
      });
      api.answer('/api/v1/invites', {
        status: 200,
        body: JSON.stringify({ items: invites, nextCursor: null }),
      });
    });

    it("locks the Owner's row: a lock and the role, no picker", async () => {
      const { html } = await open('/team');
      const ownerRow = rowOf(html, 'm1');

      expect(ownerRow).toContain('aria-label="Locked"');
      expect(textOf(ownerRow, /(.*)/s)).toContain('Owner');
      expect(ownerRow).not.toContain('aria-haspopup');
    });

    it('shows your own role as a plain label, with no picker', async () => {
      const { html } = await open('/team');
      const yourRow = rowOf(html, yourMembershipId);

      expect(yourRow).not.toContain('aria-haspopup');
      expect(textOf(yourRow, /(.*)/s)).toContain(yourRole === 'owner' ? 'Owner' : 'Admin');
    });

    it("offers a role picker on everyone else's row, other Admins' included", async () => {
      const { html } = await open('/team');
      const pickers = [...html.matchAll(/<button[^>]*aria-label="Role of ([^"]*)"/g)].map(
        (match) => match[1],
      );

      expect(pickers).toEqual(
        [
          'Priya Nair: Admin',
          'Tom Becker: Admin',
          'Lina Park: Member',
          'Aisha Khan: Viewer',
        ].filter((picker) => yourRole === 'owner' || !picker.startsWith('Priya')),
      );
    });
  });

  it('offers no role picker to someone who may see the team but not change roles', async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/memberships', {
      status: 200,
      body: JSON.stringify({ items: people, nextCursor: null }),
    });
    api.answer('/api/v1/invites', {
      status: 200,
      body: JSON.stringify({ items: invites, nextCursor: null }),
    });

    const { html, main } = await open('/team');

    expect(html).not.toContain('aria-label="Role of');
    expect(main).toContain('Member');
  });

  it('keeps a deactivated person in place, greyed, with a Deactivated pill and date instead of the role picker', async () => {
    api.answerMe({
      ...signedInAs('owner'),
      can: [...signedInAs('owner').can, 'team.changeRole', 'team.deactivate'],
    });
    const deactivated = {
      ...people[1],
      id: 'm6',
      userId: 'u6',
      name: 'Omar Haddad',
      deactivatedAt: '2026-10-03T10:00:00.000Z',
    };
    api.answer('/api/v1/memberships', {
      status: 200,
      body: JSON.stringify({ items: [people[0], deactivated, people[1]], nextCursor: null }),
    });
    api.answer('/api/v1/invites', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });

    const { html } = await open('/team');
    const rows = [...html.matchAll(/<div[^>]*role="row"[^>]*data-membership="(\w+)"/g)];
    const row = /<div[^>]*data-membership="m6".*?(?=<div[^>]*data-membership="m2")/s.exec(html);

    expect(rows.map((match) => match[1])).toEqual(['m1', 'm6', 'm2']);
    expect(row?.[0]).toContain('data-deactivated');
    expect(textOf(row?.[0] ?? '', /(.*)/s)).toContain('Deactivated');
    expect(row?.[0]).toContain('dateTime="2026-10-03T10:00:00.000Z"');
    expect(row?.[0]).not.toContain('aria-label="Role of');
    expect(html).toContain('aria-label="Role of Lina Park: Member"');
  });

  describe('for a Member', () => {
    beforeAll(() => {
      api.answerMe(signedInAs('member'));
      api.answer('/api/v1/memberships', {
        status: 403,
        body: JSON.stringify({ code: 'not_allowed', detail: "Your role doesn't allow this." }),
      });
      api.answer('/api/v1/invites', {
        status: 403,
        body: JSON.stringify({ code: 'not_allowed', detail: "Your role doesn't allow this." }),
      });
    });

    it('never shows the Team item', async () => {
      const { sidebar } = await open('/');

      expect(sidebar).not.toContain('Team');
    });

    it('shows the shared "no access" screen at /team itself, with a way back to documents', async () => {
      const asked = api.received.length;
      const { response, main, html } = await open('/team');

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      expect(html).toContain('<title>Team · PaperStack</title>');
      expect(main).toContain("You don't have access to this page");
      expect(main).toContain('Ask an Owner or Admin if you need it.');
      expect(html).toMatch(/<main[^>]*>.*<a[^>]*href="\/"[^>]*>Go to documents<\/a>/s);
      expect(html).not.toContain('data-membership=');
      expect(html).not.toContain('data-add=');
      expect(
        api.received
          .slice(asked)
          .filter(({ url }) => /^\/api\/v1\/(memberships|invites)/.test(url)),
      ).toEqual([]);
    });
  });

  it('shows the Team item to whoever holds team.view, whatever their role is called', async () => {
    api.answerMe({ ...signedInAs('member'), can: [...signedInAs('member').can, 'team.view'] });

    const { sidebar } = await open('/');

    expect(sidebar).toContain('Team');
  });

  it('leaves out the invite row for someone who may see the team but not invite', async () => {
    api.answerMe({ ...signedInAs('member'), can: [...signedInAs('member').can, 'team.view'] });
    api.answer('/api/v1/memberships', {
      status: 200,
      body: JSON.stringify({ items: people, nextCursor: null }),
    });
    api.answer('/api/v1/invites', {
      status: 200,
      body: JSON.stringify({ items: invites, nextCursor: null }),
    });

    const { html, main } = await open('/team');

    expect(html).toContain('data-membership="m1"');
    expect(main).not.toContain('Invite someone by email');
  });

  it('shows the "no access" screen when the api refuses the team after the page opened', async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/memberships', {
      status: 403,
      body: JSON.stringify({ code: 'not_allowed', detail: "Your role doesn't allow this." }),
    });

    const { main } = await open('/team');

    expect(main).toContain("You don't have access to this page");
    expect(main).toContain('Go to documents');
  });

  it('says so when the invites could not be loaded', async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/memberships', {
      status: 200,
      body: JSON.stringify({ items: people, nextCursor: null }),
    });
    api.answer('/api/v1/invites', { status: 500, body: JSON.stringify({ code: 'internal' }) });

    const { main } = await open('/team');

    expect(main).toContain('The team could not be loaded');
  });

  it('says how long to wait when the flood limit refused the page', async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/memberships', {
      status: 429,
      headers: { 'retry-after': '90' },
      body: JSON.stringify({ status: 429, code: 'rate_limited', detail: 'Too many requests.' }),
    });

    const { main } = await open('/team');

    expect(main).toContain('The team could not be loaded');
    expect(main).toContain('Too many requests. Try again in 2 minutes.');
  });

  it('says so when the people could not be loaded', async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/memberships', { status: 500, body: JSON.stringify({ code: 'internal' }) });

    const { main } = await open('/team');

    expect(main).toContain('The team could not be loaded');
    // An earlier visit's refusal stays with that visit.
    expect(main).toContain("PaperStack's server didn't answer as expected.");
    expect(main).not.toContain('Too many requests');
  });
});
