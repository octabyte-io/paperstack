import { describe, expect, it } from 'vitest';
import { createPageGate, type MeAnswer, type PageVisit, type SetupAnswer } from './page-gate';
import type { SignedIn } from './signed-in';

/** A stand-in for the api's `GET /api/v1/setup`, answering from a script and counting the calls. */
function fakeSetupApi(...answers: SetupAnswer[]) {
  const api = {
    calls: 0,
    ask: () => {
      api.calls++;
      return Promise.resolve(answers[Math.min(api.calls, answers.length) - 1] ?? 'unreachable');
    },
  };
  return api;
}

const notDone: SetupAnswer = { done: false };
const done: SetupAnswer = { done: true };

const jane: SignedIn = {
  user: { id: 'u1', name: 'Jane Doe', email: 'jane@acme.com', emailVerified: false },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: ['documents.view', 'documents.download', 'documents.upload', 'team.view'],
  topLevel: 'manage',
};
const signedIn: MeAnswer = { signedIn: jane };

/** A page request: `address` is the path and query; `me` is what `GET /api/v1/me` answers. */
function visit(
  address: string,
  { me = 'signed-out', cookie = false }: { me?: MeAnswer; cookie?: boolean } = {},
): PageVisit & { meCalls: () => number } {
  const url = new URL(address, 'http://paperstack.test');
  let calls = 0;
  return {
    path: url.pathname,
    search: url.search,
    sentSessionCookie: cookie,
    askMe: () => {
      calls++;
      return Promise.resolve(me);
    },
    meCalls: () => calls,
  };
}

/** A gate on an install whose setup is done. */
const doneGate = () => createPageGate(fakeSetupApi(done).ask);

describe('the page gate: skipped paths', () => {
  it.each([
    '/status',
    '/licenses',
    '/license.txt',
    '/third-party-notices.txt',
    '/server-unreachable',
    '/api',
    '/api/health',
    '/api/v1/setup',
    '/_next/static/chunks/main.js',
    '/_next/image',
    '/favicon.ico',
    '/robots.txt',
  ])('lets %s through without asking the api, before or after setup', async (path) => {
    for (const setup of [notDone, done]) {
      const api = fakeSetupApi(setup);
      const page = visit(path);

      expect(await createPageGate(api.ask)(page)).toEqual({ kind: 'through' });
      expect(api.calls).toBe(0);
      expect(page.meCalls()).toBe(0);
    }
  });
});

describe('the page gate: setup', () => {
  it.each([
    '/',
    '/documents',
    '/documents/42',
    '/documents/report.pdf',
    '/a.b/c',
    '/apix',
    '/statuses',
    '/sign-in',
    '/sign-in?next=/documents',
    '/invite',
    '/verify-email',
  ])('sends %s to /setup while setup is not done', async (address) => {
    const gate = createPageGate(fakeSetupApi(notDone).ask);

    expect(await gate(visit(address))).toEqual({ kind: 'redirect', to: '/setup' });
  });

  it('lets /setup through while setup is not done, without asking who is signed in', async () => {
    const page = visit('/setup');

    expect(await createPageGate(fakeSetupApi(notDone).ask)(page)).toEqual({ kind: 'through' });
    expect(page.meCalls()).toBe(0);
  });

  it('asks on every page request until setup is done', async () => {
    const api = fakeSetupApi(notDone, notDone, done);
    const gate = createPageGate(api.ask);

    expect(await gate(visit('/'))).toEqual({ kind: 'redirect', to: '/setup' });
    expect(await gate(visit('/'))).toEqual({ kind: 'redirect', to: '/setup' });
    expect(await gate(visit('/', { me: signedIn }))).toEqual({ kind: 'through', signedIn: jane });
    expect(api.calls).toBe(3);
  });

  it('remembers done and stops asking the api about setup', async () => {
    const api = fakeSetupApi(done);
    const gate = createPageGate(api.ask);

    await gate(visit('/'));
    await gate(visit('/documents'));
    expect(api.calls).toBe(1);
  });

  it('sends /setup to / once setup is done, asked or remembered', async () => {
    const gate = doneGate();

    expect(await gate(visit('/setup'))).toEqual({ kind: 'redirect', to: '/' });
    expect(await gate(visit('/setup', { me: signedIn }))).toEqual({ kind: 'redirect', to: '/' });
  });

  it('shows the can’t-reach page while the api is down and done is unknown, and retries next time', async () => {
    const gate = createPageGate(fakeSetupApi('unreachable', notDone).ask);

    expect(await gate(visit('/documents'))).toEqual({ kind: 'cant-reach' });
    expect(await gate(visit('/documents'))).toEqual({ kind: 'redirect', to: '/setup' });
  });

  it('shows the can’t-reach page on /setup too while the api is down and done is unknown', async () => {
    const gate = createPageGate(fakeSetupApi('unreachable').ask);

    expect(await gate(visit('/setup'))).toEqual({ kind: 'cant-reach' });
  });

  it('ignores setup api outages once done is remembered', async () => {
    const gate = createPageGate(fakeSetupApi(done, 'unreachable').ask);

    await gate(visit('/'));

    expect(await gate(visit('/', { me: signedIn }))).toEqual({ kind: 'through', signedIn: jane });
    expect(await gate(visit('/setup'))).toEqual({ kind: 'redirect', to: '/' });
  });
});

describe('the page gate: signing in', () => {
  it('lets a signed-in person through and hands on who they are', async () => {
    expect(await doneGate()(visit('/documents?page=2', { me: signedIn, cookie: true }))).toEqual({
      kind: 'through',
      signedIn: jane,
    });
  });

  it('sends a signed-out visitor of / to plain /sign-in', async () => {
    expect(await doneGate()(visit('/'))).toEqual({ kind: 'redirect', to: '/sign-in' });
  });

  it('sends a signed-out visitor to /sign-in with the page they asked for', async () => {
    expect(await doneGate()(visit('/documents/42?sort=name&page=2'))).toEqual({
      kind: 'redirect',
      to: '/sign-in?next=%2Fdocuments%2F42%3Fsort%3Dname%26page%3D2',
    });
  });

  it('lands a signed-out visitor of a details panel link on the same open panel after sign-in', async () => {
    const link = '/?document=0199a3b2-7c1e-7f00-8a00-000000000007';
    const signIn = await doneGate()(visit(link));

    expect(signIn).toEqual({
      kind: 'redirect',
      to: '/sign-in?next=%2F%3Fdocument%3D0199a3b2-7c1e-7f00-8a00-000000000007',
    });
    const signInPage = signIn.kind === 'redirect' ? signIn.to : '';
    expect(await doneGate()(visit(signInPage, { me: signedIn, cookie: true }))).toEqual({
      kind: 'redirect',
      to: link,
    });
  });

  it('says the session ended when a cookie was sent but the api refused it', async () => {
    const gate = doneGate();

    expect(await gate(visit('/documents', { cookie: true }))).toEqual({
      kind: 'redirect',
      to: '/sign-in?next=%2Fdocuments&expired=1',
    });
    expect(await gate(visit('/', { cookie: true }))).toEqual({
      kind: 'redirect',
      to: '/sign-in?expired=1',
    });
  });

  it('shows /sign-in to a signed-out visitor, even with a refused cookie', async () => {
    const gate = doneGate();

    expect(await gate(visit('/sign-in?next=/documents'))).toEqual({ kind: 'through' });
    expect(await gate(visit('/sign-in', { cookie: true }))).toEqual({ kind: 'through' });
  });

  it('sends a signed-in visitor of /sign-in on to a valid next', async () => {
    const page = visit('/sign-in?next=%2Fdocuments%3Fpage%3D2', { me: signedIn, cookie: true });

    expect(await doneGate()(page)).toEqual({ kind: 'redirect', to: '/documents?page=2' });
  });

  it.each(['/sign-in', '/sign-in?next=https://evil.example', '/sign-in?next=/setup'])(
    'sends a signed-in visitor of %s to /',
    async (address) => {
      expect(await doneGate()(visit(address, { me: signedIn, cookie: true }))).toEqual({
        kind: 'redirect',
        to: '/',
      });
    },
  );

  it.each(['/', '/documents', '/sign-in'])(
    'shows the can’t-reach page on %s when the api can’t say who is signed in',
    async (address) => {
      expect(await doneGate()(visit(address, { me: 'unreachable', cookie: true }))).toEqual({
        kind: 'cant-reach',
      });
    },
  );

  describe.each(['/invite', '/verify-email'])('%s, open signed in or out', (page) => {
    it('shows it to a signed-out visitor, even with a refused cookie', async () => {
      const gate = doneGate();

      expect(await gate(visit(page))).toEqual({ kind: 'through' });
      expect(await gate(visit(page, { cookie: true }))).toEqual({ kind: 'through' });
    });

    it('shows it to a signed-in visitor too, and hands on who they are', async () => {
      expect(await doneGate()(visit(page, { me: signedIn, cookie: true }))).toEqual({
        kind: 'through',
        signedIn: jane,
      });
    });

    it('shows the can’t-reach page when the api can’t say who is signed in', async () => {
      expect(await doneGate()(visit(page, { me: 'unreachable' }))).toEqual({
        kind: 'cant-reach',
      });
    });
  });

  it.each(['/forgot-password', '/reset-password'])(
    'shows %s to signed-out and signed-in visitors alike',
    async (path) => {
      const gate = doneGate();

      expect(await gate(visit(path))).toEqual({ kind: 'through' });
      expect(await gate(visit(path, { me: signedIn, cookie: true }))).toMatchObject({
        kind: 'through',
      });
    },
  );

  it.each(['/forgot-password', '/reset-password'])(
    'sends %s to setup before setup is done',
    async (path) => {
      const gate = createPageGate(fakeSetupApi(notDone).ask);

      expect(await gate(visit(path))).toEqual({ kind: 'redirect', to: '/setup' });
    },
  );
});

describe('the page gate while PaperStack is being restored', () => {
  it.each(['/', '/documents', '/setup', '/sign-in', '/invite'])(
    'shows the being-restored page for %s when the api says so about setup',
    async (path) => {
      expect(await createPageGate(fakeSetupApi('restoring').ask)(visit(path))).toEqual({
        kind: 'being-restored',
      });
    },
  );

  it.each(['/', '/documents', '/sign-in', '/invite'])(
    'shows the being-restored page for %s when the api says so about who is signed in',
    async (path) => {
      expect(await doneGate()(visit(path, { me: 'restoring', cookie: true }))).toEqual({
        kind: 'being-restored',
      });
    },
  );

  it('lets the being-restored page and /status through without asking the api', async () => {
    const api = fakeSetupApi('restoring');
    const gate = createPageGate(api.ask);

    expect(await gate(visit('/being-restored'))).toEqual({ kind: 'through' });
    expect(await gate(visit('/status'))).toEqual({ kind: 'through' });
    expect(api.calls).toBe(0);
  });

  it('lets pages through again once the api answers normally', async () => {
    const gate = createPageGate(fakeSetupApi('restoring', done).ask);

    expect(await gate(visit('/documents', { me: signedIn }))).toEqual({ kind: 'being-restored' });
    expect(await gate(visit('/documents', { me: signedIn }))).toEqual({
      kind: 'through',
      signedIn: jane,
    });
  });
});
