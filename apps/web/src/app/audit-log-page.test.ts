import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

type Role = 'owner' | 'admin' | 'member' | 'viewer';

const viewerCan = ['documents.view', 'documents.download'];
const memberCan = [...viewerCan, 'documents.upload', 'documents.edit', 'tags.create'];
const adminCan = [
  ...memberCan,
  'tags.manage',
  'fields.manage',
  'team.view',
  'organization.editSettings',
  'email.sendTest',
  'audit.view',
];
const canOf: Record<Role, string[]> = {
  owner: adminCan,
  admin: adminCan,
  member: memberCan,
  viewer: viewerCan,
};

const signedInAs = (role: Role, can = canOf[role]) => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can,
});

const renamedId = '0190a1b2-c3d4-7e5f-8a9b-0000000000a2';
const cleanedUpId = '0190a1b2-c3d4-7e5f-8a9b-0000000000a1';
const oldId = '0190a1b2-c3d4-7e5f-8a9b-0000000000a0';

const renamed = {
  id: renamedId,
  happenedAt: '2026-10-17T15:38:12.000Z',
  activity: 'document.edited',
  doer: {
    kind: 'person',
    userId: 'u2',
    name: 'Daniel Reyes',
    email: 'daniel@harborpine.example',
  },
  subject: { kind: 'document', id: 'd1', name: 'Lease 2026 – Pier 4.pdf' },
  details: { title: { from: 'Lease 2026', to: 'Lease 2026 – Pier 4.pdf' } },
  causedBy: null,
  startedCount: 0,
  ip: '203.0.113.5',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0',
  browser: 'Firefox',
  os: 'Windows',
  accessToken: null,
  throughPlugin: null,
  fromCommandLine: false,
};

const cleanedUp = {
  ...renamed,
  id: cleanedUpId,
  happenedAt: '2026-10-17T03:00:00.000Z',
  activity: 'trash.cleaned_up',
  doer: { kind: 'system', userId: null, name: null, email: null },
  subject: { kind: 'organization', id: 'o1', name: 'Acme Inc.' },
  details: {},
  startedCount: 5,
  ip: null,
  userAgent: null,
  browser: null,
  os: null,
};

const failedSignIn = {
  ...renamed,
  id: oldId,
  happenedAt: '2026-10-16T22:10:00.000Z',
  activity: 'user.sign_in_failed',
  doer: { kind: 'not_signed_in', userId: null, name: null, email: null },
  subject: { kind: 'person', id: '', name: 'sara@acme.com' },
  details: { email: 'sara@acme.com' },
  browser: 'Safari',
  os: 'iOS',
};

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Each element of `html` whose `role` is one of `roles`, as its inner HTML, in order. */
function withRole(html: string, roles: string): string[] {
  return [...html.matchAll(new RegExp(`<(\\w+)[^>]*role="(?:${roles})"[^>]*>`, 'g'))].map(
    (start) => {
      const tag = start[1] ?? '';
      const from = start.index + start[0].length;
      const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g');
      tags.lastIndex = from;
      let depth = 1;
      for (let found = tags.exec(html); found; found = tags.exec(html)) {
        depth += found[1] ? -1 : 1;
        if (depth === 0) return html.slice(from, found.index);
      }
      return html.slice(from);
    },
  );
}

/** Every table row of `html` (the header first), as its cells' text. */
const rowsOf = (html: string) =>
  withRole(html, 'row').map((row) =>
    withRole(row, 'cell|columnheader').map((cell) => textOf(cell, /(.*)/s)),
  );

const auditLink = /<a(?=[^>]*href="\/settings\/audit-log")[^>]*>.*?Audit log/s;

describe('the Settings › Audit log page at /settings/audit-log', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person (with more `cookies`, such as the time zone's). */
  async function open(path = '/settings/audit-log', cookies = '') {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: `${api.cookie}${cookies}` },
      redirect: 'manual',
    });
    const html = await response.text();
    const mainHtml = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';
    return { response, html, mainHtml, main: textOf(html, /<main[^>]*>(.*?)<\/main>/s) };
  }

  const answerLog = (items: object[], nextCursor: string | null = null) => {
    api.answer('/api/v1/audit-entries', {
      status: 200,
      body: JSON.stringify({ items, nextCursor }),
    });
  };

  const logAsks = () => api.received.filter(({ url }) => url.startsWith('/api/v1/audit-entries'));

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/organization', {
      status: 200,
      body: JSON.stringify({ id: 'o1', name: 'Acme Inc.', slug: 'acme-inc', logoUrl: null }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  beforeEach(() => {
    answerLog([renamed, cleanedUp, failedSignIn]);
  });

  it.each(['owner', 'admin'] as const)(
    'shows the %s an Audit log section in Settings, current on its page',
    async (role) => {
      api.answerMe(signedInAs(role));

      const organization = await open('/settings/organization');
      const log = await open();

      expect(organization.html).toMatch(auditLink);
      expect(log.response.status).toBe(200);
      expect(log.html).toContain('<title>Audit log · PaperStack</title>');
      expect(log.html).toMatch(
        /<a(?=[^>]*href="\/settings\/audit-log")(?=[^>]*aria-current="page")[^>]*>.*?Audit log/s,
      );
    },
  );

  it('leaves Audit log out of Settings for a role without audit.view', async () => {
    api.answerMe(
      signedInAs(
        'admin',
        adminCan.filter((action) => action !== 'audit.view'),
      ),
    );

    const { html } = await open('/settings/organization');

    expect(html).toMatch(/<a(?=[^>]*href="\/settings\/fields")[^>]*>/);
    expect(html).not.toMatch(auditLink);
  });

  it.each(['member', 'viewer'] as const)(
    'shows a %s the "no access" screen at its address, without asking the api',
    async (role) => {
      api.answerMe(signedInAs(role));
      const before = logAsks().length;

      const { response, main } = await open();

      expect(response.status).toBe(200);
      expect(main).toContain("You don't have access to this page");
      expect(logAsks()).toHaveLength(before);
    },
  );

  it('lists the entries newest first: when, who, activity, what and from', async () => {
    api.answerMe(signedInAs('owner'));

    const { mainHtml } = await open();
    const asked = logAsks().at(-1);

    expect(asked?.url).toBe('/api/v1/audit-entries');
    expect(asked?.headers.cookie).toBe(api.cookie);
    expect(rowsOf(mainHtml).map((cells) => cells.slice(1))).toEqual([
      ['Who', 'Activity', 'What', 'From'],
      [
        'DR Daniel Reyes',
        'Edited a document’s details',
        'Lease 2026 – Pier 4.pdf',
        '203.0.113.5 · Firefox on Windows',
      ],
      ['System', 'Cleaned up the trash', 'Acme Inc.', '—'],
      ['Not signed in', 'Failed to sign in', 'sara@acme.com', '203.0.113.5 · Safari on iOS'],
    ]);
    expect(mainHtml).toContain('dateTime="2026-10-17T15:38:12.000Z"');
  });

  it('puts each row in two lines for phones: who did what, then what and when', async () => {
    api.answerMe(signedInAs('owner'));

    const { main } = await open();

    expect(main).toContain('Daniel Reyes edited a document’s details');
    expect(main).toContain('System cleaned up the trash');
    expect(main).toContain('Someone not signed in failed to sign in');
  });

  it('offers "Show older entries" while the log has more, and no total', async () => {
    api.answerMe(signedInAs('owner'));
    answerLog([renamed], 'next-page');

    const { main } = await open();

    expect(main).toContain('Show older entries');
    expect(main).not.toMatch(/\d+ entries/);
  });

  it('offers no "Show older entries" on the last page', async () => {
    api.answerMe(signedInAs('owner'));

    expect((await open()).main).not.toContain('Show older entries');
  });

  it('says the log has nothing yet when it is empty', async () => {
    api.answerMe(signedInAs('owner'));
    answerLog([]);

    const { main, mainHtml } = await open();

    expect(main).toContain('Nothing in the audit log yet');
    expect(main).toContain('From now on, PaperStack writes down what people do here');
    expect(mainHtml).not.toContain('role="table"');
  });

  it('shows the "no access" screen when the api refuses the role', async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/audit-entries', {
      status: 403,
      body: JSON.stringify({ status: 403, code: 'not_allowed' }),
    });

    expect((await open()).main).toContain("You don't have access to this page");
  });

  it('says so when the audit log could not be loaded', async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/audit-entries', { status: 500, body: '{}' });

    expect((await open()).main).toContain('The audit log could not be loaded');
  });

  it('shows a starting entry with how many entries it started, folded under it', async () => {
    api.answerMe(signedInAs('owner'));

    const { mainHtml } = await open();

    expect(mainHtml).toMatch(/<button[^>]*aria-expanded="false"[^>]*>.*?5 entries<\/button>/s);
  });

  describe('filters in the address', () => {
    const chipsOf = (html: string) =>
      [
        ...(/<ul aria-label="Filtered by"[^>]*>(.*?)<\/ul>/s.exec(html)?.[1] ?? '').matchAll(
          /<li[^>]*>(.*?)<\/li>/gs,
        ),
      ].map((chip) => textOf(chip[1] ?? '', /(.*)/s));

    beforeEach(() => {
      api.answerMe(signedInAs('owner'));
    });

    it('asks the api with the address’s filters, in the viewer’s time zone, and shows them as chips', async () => {
      const { mainHtml } = await open(
        '/settings/audit-log?doer=me&activity=document.trashed&activity=folder.exploded&from=2026-10-01',
        '; paperstack_tz=Asia%2FKarachi',
      );

      expect(logAsks().at(-1)?.url).toBe(
        '/api/v1/audit-entries?doer=me&activity=document.trashed&from=2026-10-01&tz=Asia%2FKarachi',
      );
      expect(chipsOf(mainHtml)).toEqual([
        'Person: Me',
        'Activity: Moved a document to the trash',
        'Dates: From 1 Oct 2026',
        'Clear filters',
      ]);
    });

    const maya = {
      id: '0190a1b2-c3d4-7e5f-8a9b-0000000000b2',
      name: 'Maya Okafor',
      email: 'maya@acme.com',
      deactivated: true,
    };

    const answerUsers = (items: object[]) => {
      api.answer('/api/v1/users', {
        status: 200,
        body: JSON.stringify({ items, nextCursor: null }),
      });
    };

    it('names a person filter no entry on screen names by the user list, deactivated users too', async () => {
      answerLog([]);
      answerUsers([maya]);

      const { mainHtml } = await open(
        '/settings/audit-log?doer=0190A1B2-C3D4-7E5F-8A9B-0000000000B2',
      );

      expect(logAsks().at(-1)?.url).toBe(
        '/api/v1/audit-entries?doer=0190a1b2-c3d4-7e5f-8a9b-0000000000b2',
      );
      expect(api.received.some(({ url }) => url === '/api/v1/users?deactivated=include')).toBe(
        true,
      );
      expect(chipsOf(mainHtml)[0]).toBe('Person: Maya Okafor');
    });

    it('names a person filter "someone" when the user list doesn’t know them', async () => {
      answerLog([]);
      answerUsers([]);

      const { mainHtml } = await open(`/settings/audit-log?doer=${maya.id}`);

      expect(chipsOf(mainHtml)[0]).toBe('Person: someone');
    });

    it('names a plugin filter no entry on screen names by the plugins list, else by its name', async () => {
      answerLog([]);
      api.answer('/api/v1/plugins', {
        status: 200,
        body: JSON.stringify({
          paperstackVersion: '0.9.0',
          unreadable: [],
          plugins: [{ name: 'auto-tag', displayName: 'Auto-tag by file type' }],
        }),
      });

      const named = await open('/settings/audit-log?doer=plugin:auto-tag');
      const unknown = await open('/settings/audit-log?doer=plugin:old-cleaner');

      expect(logAsks().at(-2)?.url).toBe('/api/v1/audit-entries?doer=plugin%3Aauto-tag');
      expect(chipsOf(named.mainHtml)[0]).toBe('Done by plugin: Auto-tag by file type');
      expect(chipsOf(unknown.mainHtml)[0]).toBe('Done by plugin: old-cleaner');
    });

    it('names a causedBy chip by the entry that started them, asked for by id', async () => {
      api.answer(`/api/v1/audit-entries/${cleanedUpId}`, {
        status: 200,
        body: JSON.stringify(cleanedUp),
      });

      const { mainHtml } = await open(`/settings/audit-log?causedBy=${cleanedUpId}`);

      expect(
        logAsks().some(({ url }) => url === `/api/v1/audit-entries?causedBy=${cleanedUpId}`),
      ).toBe(true);
      expect(logAsks().some(({ url }) => url === `/api/v1/audit-entries/${cleanedUpId}`)).toBe(
        true,
      );
      expect(chipsOf(mainHtml)).toEqual(['Part of: System cleaned up the trash', 'Clear filters']);
    });

    it('says no entries match the filters, with a way to clear them', async () => {
      answerLog([]);

      const { main } = await open('/settings/audit-log?doer=system');

      expect(main).toContain('No entries match these filters');
      expect(main).not.toContain('Nothing in the audit log yet');
      expect(main).toContain('Clear filters');
    });

    it('keeps the filters in sign-in’s next when the session ended meanwhile', async () => {
      api.answer('/api/v1/audit-entries', {
        status: 401,
        body: JSON.stringify({ code: 'not_signed_in' }),
      });

      const { response } = await open('/settings/audit-log?doer=me&activity=tag.created');

      expect(response.headers.get('location')).toBe(
        '/sign-in?next=%2Fsettings%2Faudit-log%3Fdoer%3Dme%26activity%3Dtag.created&expired=1',
      );
    });
  });

  describe('opening one entry from the address', () => {
    const oneEntryAsks = () =>
      api.received.filter(({ url }) => url.startsWith('/api/v1/audit-entries/'));

    beforeEach(() => {
      api.answerMe(signedInAs('owner'));
    });

    it('asks the api for that one entry and opens its details, though it isn’t in the list', async () => {
      const far = { ...renamed, id: '0190a1b2-c3d4-7e5f-8a9b-0000000000ff' };
      api.answer(`/api/v1/audit-entries/${far.id}`, { status: 200, body: JSON.stringify(far) });
      answerLog([cleanedUp]);

      const { response, html } = await open(`/settings/audit-log?entry=${far.id}`);
      const asked = oneEntryAsks().at(-1);

      expect(response.status).toBe(200);
      expect(asked?.url).toBe(`/api/v1/audit-entries/${far.id}`);
      expect(asked?.headers.cookie).toBe(api.cookie);
      expect(html).toContain('daniel@harborpine.example');
    });

    it('shows one calm note above the list when the entry is unknown', async () => {
      api.answer(`/api/v1/audit-entries/${renamedId}`, {
        status: 404,
        body: JSON.stringify({ code: 'audit_entry_not_found' }),
      });

      const { main } = await open(`/settings/audit-log?entry=${renamedId}`);

      expect(main).toContain('That audit entry can’t be found.');
      expect(main.indexOf('That audit entry')).toBeLessThan(main.indexOf('Daniel Reyes'));
    });

    it('shows the same note for a malformed id, without asking the api', async () => {
      const before = oneEntryAsks().length;

      const { main } = await open('/settings/audit-log?entry=..%2F..%2Fsetup');

      expect(main).toContain('That audit entry can’t be found.');
      expect(oneEntryAsks()).toHaveLength(before);
    });

    it('keeps the link in sign-in’s next when the session ended meanwhile', async () => {
      api.answer(`/api/v1/audit-entries/${renamedId}`, {
        status: 401,
        body: JSON.stringify({ code: 'not_signed_in' }),
      });

      const { response } = await open(`/settings/audit-log?entry=${renamedId}`);

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `/sign-in?next=%2Fsettings%2Faudit-log%3Fentry%3D${renamedId}&expired=1`,
      );
    });
  });
});
