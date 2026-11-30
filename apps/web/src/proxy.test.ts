import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from './testing/fake-api';
import { type RunningWeb, startWeb } from './testing/start-web';

async function get(web: RunningWeb, path: string) {
  const response = await fetch(`${web.url}${path}`, { redirect: 'manual' });
  const location = response.headers.get('location');
  return {
    status: response.status,
    location: location === null ? undefined : new URL(location, web.url).pathname,
    body: await response.text(),
  };
}

const cantReach = /PaperStack can(’|&#x27;|')t reach its server right now/;

describe('the setup gate on a fresh install', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(false);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    // The last test already stopped the fake api.
    await api.stop().catch(() => undefined);
  });

  it('sends / and any other page to /setup with a 307', async () => {
    expect(await get(web, '/')).toMatchObject({ status: 307, location: '/setup' });
    expect(await get(web, '/documents')).toMatchObject({ status: 307, location: '/setup' });
  });

  it('shows /setup and /status', async () => {
    expect(await get(web, '/setup')).toMatchObject({ status: 200, location: undefined });
    expect(await get(web, '/status')).toMatchObject({ status: 200, location: undefined });
  });

  it('stops redirecting once the api says setup is done, and sends /setup to /', async () => {
    api.setupDone(true);

    expect((await get(web, '/')).location).not.toBe('/setup');
    expect(await get(web, '/setup')).toMatchObject({ status: 307, location: '/' });
  });

  it('keeps setup done in memory when the api goes away', async () => {
    await api.stop();

    expect((await get(web, '/')).location).not.toBe('/setup');
    expect(await get(web, '/setup')).toMatchObject({ status: 307, location: '/' });
  });
});

describe('the setup gate when the api cannot be reached and setup is not known done', () => {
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

  it('answers 503 in place with the can’t-reach page and a link to /status', async () => {
    const page = await get(web, '/documents');

    expect(page.status).toBe(503);
    expect(page.location).toBeUndefined();
    expect(page.body).toMatch(cantReach);
    expect(page.body).toMatch(/href="\/status"/);
  });

  it('still shows /status', async () => {
    expect((await get(web, '/status')).status).toBe(200);
  });
});

const beingRestored = /PaperStack is being restored/;

/** The api's answer while PaperStack is being restored. */
const restoringAnswer = {
  status: 503,
  body: JSON.stringify({
    code: 'being_restored',
    status: 503,
    detail: 'PaperStack is being restored. Try again in a few minutes.',
  }),
};

describe('the page gate while PaperStack is being restored', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.answer('/api/v1/setup', restoringAnswer);
    api.answer('/api/v1/me', restoringAnswer);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('answers 503 in place with the being-restored page, before setup is known done', async () => {
    const page = await get(web, '/documents');

    expect(page.status).toBe(503);
    expect(page.location).toBeUndefined();
    expect(page.body).toMatch(beingRestored);
  });

  it('answers the being-restored page once setup is known done too', async () => {
    api.setupDone(true);
    await get(web, '/');

    const page = await get(web, '/sign-in');

    expect(page.status).toBe(503);
    expect(page.body).toMatch(beingRestored);
  });

  it('goes back to normal once the api answers normally again', async () => {
    api.answerMe(undefined);

    expect(await get(web, '/documents')).toMatchObject({ status: 307, location: '/sign-in' });
  });
});

describe('the setup gate when the api does not answer in time', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(false, 10_000);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('gives up after about two seconds with the can’t-reach page', async () => {
    const startedAt = Date.now();
    const page = await get(web, '/');

    expect(Date.now() - startedAt).toBeLessThan(4000);
    expect(page.status).toBe(503);
    expect(page.body).toMatch(cantReach);
  });
});
