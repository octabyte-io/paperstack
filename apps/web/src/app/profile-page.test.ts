import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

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

const session = (id: string, fields: object) => ({
  id,
  current: false,
  browser: null,
  os: null,
  ip: null,
  signedInAt: '2026-10-01T08:00:00.000Z',
  lastActiveAt: '2026-10-11T08:00:00.000Z',
  ...fields,
});

const thisBrowser = session('s1', {
  current: true,
  browser: 'Chrome',
  os: 'macOS',
  ip: '203.0.113.24',
});
const firefox = session('s2', { browser: 'Firefox', os: 'Windows', ip: '198.51.100.7' });
const script = session('s3', {});

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const backupToken = {
  id: 't1',
  name: 'Backup script',
  hint: 'x9Yz',
  scopes: ['documents:read'],
  createdAt: '2026-10-01T08:00:00.000Z',
  expiresAt: '2026-10-31T08:00:00.000Z',
  lastUsedAt: null,
  lastUsedIp: null,
  lastUsedProgram: null,
  status: 'working',
  revokedAt: null,
  revokedBy: null,
};

describe('the Profile page at /profile', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `/profile` as the signed-in user while the api lists `items` (then `nextCursor`). */
  async function openWith(items: object[], nextCursor: string | null = null) {
    api.answer('/api/v1/sessions', { status: 200, body: JSON.stringify({ items, nextCursor }) });
    const response = await fetch(`${web.url}/profile`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return { response, html, main: textOf(html, /<main[^>]*>(.*?)<\/main>/s) };
  }

  /** Has the api list `items` as the user's access tokens (then `nextCursor`). */
  function answerTokens(items: object[], nextCursor: string | null = null) {
    api.answer('/api/v1/access-tokens', {
      status: 200,
      body: JSON.stringify({ items, nextCursor }),
    });
  }

  /** The Access tokens section's HTML, from the page `html`. */
  const tokensSection = (html: string) =>
    /<section[^>]*aria-label="Access tokens"[^>]*>(.*?)<\/section>/s.exec(html)?.[1] ?? '';

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answerMe(jane);
    answerTokens([]);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('opens for the signed-in user under its own title', async () => {
    const { response, html } = await openWith([thisBrowser]);

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Profile · PaperStack</title>');
  });

  it('shows who you are in About you: name, email and role, with nothing to edit', async () => {
    const { html } = await openWith([thisBrowser]);
    const raw = /<section[^>]*aria-label="About you"[^>]*>(.*?)<\/section>/s.exec(html)?.[1] ?? '';
    const about = textOf(raw, /(.*)/s);

    expect(about).toContain('Jane Müller');
    expect(about).toContain('jane@acme.com');
    expect(about).toContain('Owner');
    expect(raw).not.toMatch(/<input|<button|<textarea/);
  });

  it("lists where you're signed in, this browser first and marked, with the avatar-menu note", async () => {
    const { html } = await openWith([thisBrowser, firefox, script]);
    const rows = [...html.matchAll(/<div[^>]*role="row"[^>]*data-session="(\w+)"/g)];
    const first = /<div[^>]*data-session="s1".*?(?=<div[^>]*data-session="s2")/s.exec(html)?.[0];
    const section = textOf(
      html,
      /<section[^>]*aria-label="Where you&#x27;re signed in"[^>]*>(.*?)<\/section>/s,
    );

    expect(rows.map((row) => row[1])).toEqual(['s1', 's2', 's3']);
    expect(textOf(first ?? '', /(.*)/s)).toContain('Chrome on macOS');
    expect(textOf(first ?? '', /(.*)/s)).toContain('This browser');
    expect(textOf(first ?? '', /(.*)/s)).toContain('Active now');
    expect(textOf(first ?? '', /(.*)/s)).toContain(
      'To sign out here, use Sign out in your avatar menu.',
    );
    expect(section).toContain('Firefox on Windows');
    expect(section).toContain('198.51.100.7');
    expect(section).toContain('Unknown browser');
    expect(html).toContain('dateTime="2026-10-01T08:00:00.000Z"');
    for (const heading of ['Browser', 'IP address', 'First signed in', 'Last active', 'Sign out'])
      expect(html).toContain(`role="columnheader">${heading}<`);
  });

  it('shows the email address as Not verified, with the Send verify email button', async () => {
    const { html } = await openWith([thisBrowser]);
    const raw =
      /<section[^>]*aria-label="Email address"[^>]*>(.*?)<\/section>/s.exec(html)?.[1] ?? '';
    const section = textOf(raw, /(.*)/s);

    expect(section).toContain('jane@acme.com');
    expect(section).toContain('Not verified');
    expect(section).toContain(
      "We'll send a link to jane@acme.com, so password reset emails can reach you.",
    );
    expect(raw).toMatch(/<button[^>]*>Send verify email<\/button>/);
  });

  it('shows a verified email address as Verified, with no button', async () => {
    api.answerMe({ ...jane, user: { ...jane.user, emailVerified: true } });
    const { html } = await openWith([thisBrowser]);
    api.answerMe(jane);
    const raw =
      /<section[^>]*aria-label="Email address"[^>]*>(.*?)<\/section>/s.exec(html)?.[1] ?? '';
    const section = textOf(raw, /(.*)/s);

    expect(section).toContain('jane@acme.com');
    expect(section).toContain('Verified');
    expect(section).not.toContain('Not verified');
    expect(raw).not.toContain('<button');
  });

  it('offers Show more only while the api has a next page', async () => {
    const more = await openWith([thisBrowser], 'next-page');
    const last = await openWith([thisBrowser]);

    expect(more.main).toContain('Show more');
    expect(last.main).not.toContain('Show more');
  });

  it('asks the api for the sessions as the visitor', async () => {
    await openWith([thisBrowser]);
    const asked = api.received.filter(({ url }) => url.startsWith('/api/v1/sessions')).at(-1);

    expect(asked?.method).toBe('GET');
    expect(asked?.headers.cookie).toBe(api.cookie);
  });

  it('sends a signed-out visitor to sign-in', async () => {
    api.answerMe(undefined);
    const response = await fetch(`${web.url}/profile`, { redirect: 'manual' });
    api.answerMe(jane);

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/sign-in?next=%2Fprofile');
  });

  it('sends the user to sign-in when their session ended while the list loaded', async () => {
    api.answer('/api/v1/sessions', {
      status: 401,
      body: JSON.stringify({ code: 'not_signed_in' }),
    });
    const response = await fetch(`${web.url}/profile`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/sign-in?next=%2Fprofile&expired=1');
  });

  it('still shows About you when the sessions could not be loaded', async () => {
    api.answer('/api/v1/sessions', { status: 500, body: JSON.stringify({ code: 'internal' }) });
    const response = await fetch(`${web.url}/profile`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const main = textOf(await response.text(), /<main[^>]*>(.*?)<\/main>/s);

    expect(main).toContain('jane@acme.com');
    expect(main).toContain("The browsers you're signed in on could not be loaded");
  });

  it("lists your access tokens under Where you're signed in, with Make token", async () => {
    answerTokens([backupToken], 'next-page');
    const { html } = await openWith([thisBrowser]);
    answerTokens([]);
    const section = textOf(tokensSection(html), /(.*)/s);

    expect(html.indexOf('aria-label="Access tokens"')).toBeGreaterThan(
      html.indexOf('aria-label="Where you&#x27;re signed in"'),
    );
    expect(section).toContain('Backup script');
    expect(section).toContain('pst_…x9Yz');
    expect(section).toContain('documents:read');
    expect(section).toContain('Never used');
    expect(section).toContain('Show more');
    expect(tokensSection(html)).toMatch(/<button[^>]*>.*?Make token<\/button>/s);
  });

  it('asks the api for the access tokens as the visitor', async () => {
    await openWith([thisBrowser]);
    const asked = api.received.filter(({ url }) => url.startsWith('/api/v1/access-tokens')).at(-1);

    expect(asked?.method).toBe('GET');
    expect(asked?.headers.cookie).toBe(api.cookie);
  });

  it('shows Access tokens for a Viewer too', async () => {
    api.answerMe({
      ...jane,
      membership: { ...jane.membership, role: 'viewer' },
      can: ['documents.view', 'documents.download'],
    });
    const { html } = await openWith([thisBrowser]);
    api.answerMe(jane);

    expect(textOf(tokensSection(html), /(.*)/s)).toContain('Make token');
  });

  it('links to your exports, at /exports', async () => {
    const { html } = await openWith([thisBrowser]);
    const exports =
      /<section[^>]*aria-label="Exports"[^>]*>(.*?)<\/section>/s.exec(html)?.[1] ?? '';

    expect(exports).toMatch(/<a[^>]*href="\/exports"[^>]*>.*Your exports<\/a>/s);
    expect(textOf(exports, /(.*)/s)).toContain('kept 7 days after it is ready');
  });

  it('gives no exports link to someone who may not export', async () => {
    api.answerMe({ ...jane, can: ['documents.view'] });
    const { html } = await openWith([thisBrowser]);
    api.answerMe(jane);

    expect(html).not.toContain('href="/exports"');
  });

  it('still shows the rest of the page when the access tokens could not be loaded', async () => {
    api.answer('/api/v1/access-tokens', {
      status: 500,
      body: JSON.stringify({ code: 'internal' }),
    });
    const { main } = await openWith([thisBrowser]);
    answerTokens([]);

    expect(main).toContain('Chrome on macOS');
    expect(main).toContain('Your access tokens could not be loaded');
  });
});
