import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com' },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'team.view',
    'organization.editSettings',
    'email.sendTest',
  ],
};

const lina = {
  ...jane,
  user: { id: 'u2', name: 'Lina Park', email: 'lina@acme.com' },
  membership: { id: 'm2', organizationId: 'o1', role: 'member' },
  can: ['documents.view', 'documents.download', 'documents.upload'],
};

const fastmail = {
  host: 'smtp.fastmail.com',
  security: 'starttls',
  port: 587,
  portIsDefault: true,
  username: 'docs@acme.com',
  passwordSet: true,
  fromName: 'Acme Inc.',
  fromAddress: 'docs@acme.com',
  tlsSkipVerify: false,
  publicUrl: 'https://docs.acme.com',
};

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The text of the page section labelled `label`, or ''. */
function sectionText(html: string, label: string): string {
  const escaped = label.replace(/'/g, '&#x27;');
  return textOf(html, new RegExp(`<section[^>]*aria-label="${escaped}"[^>]*>(.*?)</section>`, 's'));
}

/** The forwarded headers a reverse proxy at `address` adds. */
function arrivingAt(address: string): Record<string, string> {
  const { protocol, host } = new URL(address);
  return { 'x-forwarded-proto': protocol.replace(':', ''), 'x-forwarded-host': host };
}

describe('the Settings › Email page at /settings/email', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `/settings/email` as Jane, arriving at the public address unless told otherwise. */
  async function openWith(
    status: number,
    body: object,
    headers: Record<string, string> = arrivingAt('https://docs.acme.com'),
  ) {
    api.answer('/api/v1/email', { status, body: JSON.stringify(body) });
    const response = await fetch(`${web.url}/settings/email`, {
      headers: { cookie: api.cookie, ...headers },
      redirect: 'manual',
    });
    const html = await response.text();
    return { response, html, main: textOf(html, /<main[^>]*>(.*?)<\/main>/s) };
  }

  const openOn = (settings: object = {}, headers?: Record<string, string>) =>
    openWith(200, { setUp: true, settings: { ...fastmail, ...settings } }, headers);

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answerMe(jane);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('opens under its own title, with Settings in the sidebar as the current place', async () => {
    const { response, html } = await openOn();

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Email settings · PaperStack</title>');
    expect(html).toMatch(
      /<a(?=[^>]*href="\/settings\/organization")(?=[^>]*aria-current="page")[^>]*>.*?Settings/s,
    );
    expect(html).toMatch(
      /<a(?=[^>]*href="\/settings\/email")(?=[^>]*aria-current="page")[^>]*>.*?Email/s,
    );
  });

  it('says email is off and shows a short .env example when it is not set up', async () => {
    const { html, main } = await openWith(200, { setUp: false });
    const off = sectionText(html, 'Email is off');

    expect(off).toContain('SMTP_HOST is the switch');
    expect(off).toContain('restart PaperStack');
    for (const line of [
      'PUBLIC_URL=',
      'SMTP_HOST=',
      'SMTP_SECURITY=',
      'SMTP_USERNAME=',
      'SMTP_PASSWORD=',
      'SMTP_FROM_ADDRESS=',
    ])
      expect(off).toContain(line);
    expect(main).not.toContain('Send to');
    expect(main).not.toContain('Settings in use');
  });

  it('offers the test form, filled with your own email, when email is on', async () => {
    const { html } = await openOn();
    const form = /<section[^>]*aria-label="Send a test email"[^>]*>(.*?)<\/section>/s.exec(
      html,
    )?.[1];

    expect(form).toMatch(/<input[^>]*name="to"[^>]*value="jane@acme.com"/);
    expect(textOf(form ?? '', /(.*)/s)).toContain('Send to');
    expect(form).toMatch(/<button[^>]*type="submit"[^>]*>.*?Send/s);
  });

  it('shows the settings in use, each tagged with its env var, the password only as Set', async () => {
    const { html } = await openOn();
    const settings = sectionText(html, 'Settings in use');

    const lines: [label: string, value: string, tag: string][] = [
      ['Server', 'smtp.fastmail.com', 'SMTP_HOST'],
      ['Security', 'starttls', 'SMTP_SECURITY'],
      ['Port', '587 (default)', 'SMTP_PORT'],
      ['Username', 'docs@acme.com', 'SMTP_USERNAME'],
      ['Password', 'Set', 'SMTP_PASSWORD'],
      ['Sender', 'Acme Inc. <docs@acme.com>', 'SMTP_FROM_ADDRESS'],
      ['Skip certificate check', 'No', 'SMTP_TLS_SKIP_VERIFY'],
      ['Links point to', 'https://docs.acme.com', 'PUBLIC_URL'],
    ];

    for (const [label, value, tag] of lines) expect(settings).toContain(`${label} ${value} ${tag}`);
  });

  it('shows no username as None, an unset password as Not set and a chosen port plainly', async () => {
    const { html } = await openOn({
      security: 'none',
      port: 2525,
      portIsDefault: false,
      username: null,
      passwordSet: false,
      tlsSkipVerify: true,
    });
    const settings = sectionText(html, 'Settings in use');

    expect(settings).toContain('Port 2525 SMTP_PORT');
    expect(settings).toContain('Username None SMTP_USERNAME');
    expect(settings).toContain('Password Not set SMTP_PASSWORD');
    expect(settings).toContain('Skip certificate check Yes SMTP_TLS_SKIP_VERIFY');
  });

  it('warns when the page was opened on another address than the public address', async () => {
    const elsewhere = await openOn({}, arrivingAt('http://192.168.1.20:3000'));
    const same = await openOn({}, arrivingAt('https://docs.acme.com'));

    expect(elsewhere.main).toContain(
      "Links in emails will point to https://docs.acme.com, but you're using http://192.168.1.20:3000.",
    );
    expect(elsewhere.main).toMatch(/PUBLIC_URL.*Send to/s);
    expect(same.main).not.toContain('Links in emails will point to');
  });

  it('shows the "no access" screen when the api refuses the email settings', async () => {
    const { response, main } = await openWith(403, { code: 'not_allowed' });

    expect(response.status).toBe(200);
    expect(main).toContain("You don't have access to this page");
    expect(main).toContain('Go to documents');
    expect(main).not.toContain('Send to');
    expect(main).not.toContain('Settings in use');
  });

  describe('for someone who may not edit organization settings', () => {
    beforeAll(() => {
      api.answerMe(lina);
    });

    afterAll(() => {
      api.answerMe(jane);
    });

    it('never shows the Settings item', async () => {
      const response = await fetch(`${web.url}/`, {
        headers: { cookie: api.cookie },
      });
      const sidebar = textOf(await response.text(), /<aside[^>]*>(.*?)<\/aside>/s);

      expect(sidebar).toContain('Documents');
      expect(sidebar).not.toContain('Settings');
    });

    it('shows the shared "no access" screen at /settings/email itself, without asking the api', async () => {
      const asked = api.received.length;
      const { response, html, main } = await openOn();

      expect(response.status).toBe(200);
      expect(html).toContain('<title>Email settings · PaperStack</title>');
      expect(main).toContain("You don't have access to this page");
      expect(main).toContain('Ask an Owner or Admin if you need it.');
      expect(html).toMatch(/<main[^>]*>.*<a[^>]*href="\/"[^>]*>Go to documents<\/a>/s);
      expect(main).not.toContain('Send to');
      expect(main).not.toContain('Settings in use');
      expect(api.received.slice(asked).filter(({ url }) => url === '/api/v1/email')).toEqual([]);
    });
  });

  describe('for someone who may edit organization settings but not send test emails', () => {
    beforeAll(() => {
      api.answerMe({ ...jane, can: jane.can.filter((action) => action !== 'email.sendTest') });
    });

    afterAll(() => {
      api.answerMe(jane);
    });

    it('shows the "no access" screen and no Email section, without asking the api', async () => {
      const asked = api.received.length;
      const { html, main } = await openOn();

      expect(main).toContain("You don't have access to this page");
      expect(html).not.toMatch(/<a[^>]*href="\/settings\/email"/);
      expect(api.received.slice(asked).filter(({ url }) => url === '/api/v1/email')).toEqual([]);
    });
  });

  it("says so when the api can't tell the email settings", async () => {
    const { main } = await openWith(500, { code: 'internal' });

    expect(main).toContain('The email settings could not be loaded');
  });

  it('asks the api for the email settings as the visitor', async () => {
    await openOn();
    const asked = api.received.filter(({ url }) => url === '/api/v1/email').at(-1);

    expect(asked?.method).toBe('GET');
    expect(asked?.headers.cookie).toBe(api.cookie);
  });

  it('sends the user to sign-in when their session ended meanwhile', async () => {
    const { response } = await openWith(401, { code: 'not_signed_in' });

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/sign-in?next=%2Fsettings%2Femail&expired=1');
  });
});
