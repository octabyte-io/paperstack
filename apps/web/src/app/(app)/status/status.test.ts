import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../../../testing/fake-api';
import { type RunningWeb, startWeb } from '../../../testing/start-web';

/** Reads the status page's rows as `{ Web: 'Up', API: 'Up 1.2.3', ... }` from its HTML. */
async function statusRows(
  web: RunningWeb,
): Promise<{ status: number; rows: Record<string, string> }> {
  const response = await fetch(`${web.url}/status`);
  const html = await response.text();
  const rows: Record<string, string> = {};
  for (const [, row = ''] of html.matchAll(/<li[^>]*data-check[^>]*>(.*?)<\/li>/gs)) {
    const [name = '', ...rest] = row
      .replace(/<!-- -->/g, '')
      .split(/<[^>]+>/)
      .map((text) => text.trim())
      .filter(Boolean);
    rows[name] = rest.join(' ');
  }
  return { status: response.status, rows };
}

describe('GET /status', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('shows web, api with its version, database, storage and the queue server up when the api is healthy', async () => {
    api.beHealthy('9.8.7-fake');

    expect(await statusRows(web)).toEqual({
      status: 200,
      rows: {
        Web: 'Up',
        API: 'Up Version 9.8.7-fake',
        Database: 'Up',
        Storage: 'Up',
        'Queue server': 'Up',
      },
    });
  });

  it('shows the database down when the api reports it down', async () => {
    api.beHealthy('9.8.7-fake');
    api.loseDatabase();

    expect(await statusRows(web)).toEqual({
      status: 200,
      rows: {
        Web: 'Up',
        API: 'Up Version 9.8.7-fake',
        Database: 'Down',
        Storage: 'Up',
        'Queue server': 'Up',
      },
    });
  });

  it('shows storage down when the api reports it down', async () => {
    api.beHealthy('9.8.7-fake');
    api.loseStorage();

    expect(await statusRows(web)).toEqual({
      status: 200,
      rows: {
        Web: 'Up',
        API: 'Up Version 9.8.7-fake',
        Database: 'Up',
        Storage: 'Down',
        'Queue server': 'Up',
      },
    });
  });

  it('shows the queue server down when the api reports it down, and nothing about queues or error reports', async () => {
    api.beHealthy('9.8.7-fake');
    api.loseQueue();

    expect(await statusRows(web)).toEqual({
      status: 200,
      rows: {
        Web: 'Up',
        API: 'Up Version 9.8.7-fake',
        Database: 'Up',
        Storage: 'Up',
        'Queue server': 'Down',
      },
    });
    const html = await (await fetch(`${web.url}/status`)).text();
    const page = (/<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, ' ');
    expect(page).toContain('The queue server is not answering.');
    for (const hidden of ['Background work', 'Thumbnails', 'Waiting', 'Failed', 'Error reports']) {
      expect(page).not.toContain(hidden);
    }
  });

  it('shows storage and the queue server unknown when the api does not report them', async () => {
    api.beHealthy('9.8.7-fake');
    api.answer('/api/ready', {
      status: 200,
      body: JSON.stringify({ status: 'ok', checks: { database: 'ok' } }),
    });

    expect(await statusRows(web)).toEqual({
      status: 200,
      rows: {
        Web: 'Up',
        API: 'Up Version 9.8.7-fake',
        Database: 'Up',
        Storage: 'Unknown',
        'Queue server': 'Unknown',
      },
    });
  });

  it('never shows which storage, endpoint or bucket the install uses', async () => {
    api.beHealthy('9.8.7-fake');
    api.answer('/api/ready', {
      status: 200,
      body: JSON.stringify({
        status: 'ok',
        checks: { database: 'ok', storage: 'ok' },
        storage: { provider: 's3', endpoint: 'https://s3.example.test', bucket: 'acme-docs' },
      }),
    });

    const html = await (await fetch(`${web.url}/status`)).text();
    const page = (/<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '')
      .replace(/<[^>]+>/g, ' ')
      .toLowerCase();

    expect(page).toContain('storage');
    for (const secret of ['s3', 'local', 'disk', 'endpoint', 'bucket', 'example.test', 'acme']) {
      expect(page).not.toContain(secret);
    }
    expect(html).not.toContain('acme-docs');
  });
});

describe('GET /status for someone signed in', () => {
  let api: FakeApi;
  let web: RunningWeb;

  const signedInAs = (role: string, can: string[]) => ({
    user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
    membership: { id: 'm1', organizationId: 'o1', role },
    organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
    can,
  });

  /** Opens /status with a session cookie, not following a redirect. */
  async function open() {
    const response = await fetch(`${web.url}/status`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    const main = (/<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '')
      .replace(/<!-- -->/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');
    return { response, main };
  }

  const tellLine = 'If something here is down, tell the Owner or an Admin of Acme Inc.';

  beforeAll(async () => {
    api = await FakeApi.start();
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it.each(['owner', 'admin'])('sends the %s on to Settings → System', async (role) => {
    api.beHealthy('9.8.7-fake');
    api.answerMe(signedInAs(role, ['documents.view', 'system.view']));

    const { response } = await open();

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get('location') ?? '', web.url).pathname).toBe(
      '/settings/system',
    );
  });

  it.each(['member', 'viewer'])(
    'keeps the open page for the %s, telling them whom to tell',
    async (role) => {
      api.beHealthy('9.8.7-fake');
      api.answerMe(signedInAs(role, ['documents.view']));

      const { response, main } = await open();

      expect(response.status).toBe(200);
      expect(main).toContain('System status');
      expect(main).toContain(tellLine);
    },
  );

  it('keeps the open page, with no line, for someone signed out or while the database is down', async () => {
    api.beHealthy('9.8.7-fake');
    api.answerMe(undefined);
    const signedOut = await open();
    api.loseDatabase();
    api.answer('/api/v1/me', { status: 503, body: '{}' });
    const databaseDown = await open();

    for (const { response, main } of [signedOut, databaseDown]) {
      expect(response.status).toBe(200);
      expect(main).toContain('System status');
      expect(main).not.toContain('tell the Owner');
    }
  });
});

describe('GET /status when the api cannot be reached', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    web = await startWeb({ API_INTERNAL_URL: api.url });
    await api.stop();
  });

  afterAll(async () => {
    await web.stop();
  });

  it('still answers 200, with the api down and the database, storage and queue server unknown', async () => {
    expect(await statusRows(web)).toEqual({
      status: 200,
      rows: {
        Web: 'Up',
        API: 'Down',
        Database: 'Unknown',
        Storage: 'Unknown',
        'Queue server': 'Unknown',
      },
    });
  });
});
