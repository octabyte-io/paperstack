import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const ann = {
  user: { id: 'u1', name: 'Ann Lee', email: 'ann@example.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Docs', logoUrl: null },
  can: ['documents.view'],
};

const webPolicy = "frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

// Other sites can't frame the web app, and it frames only its own address (ADR 0108). The api's
// answers keep their own headers: the plugin frame page under /api must not be unframeable.
describe("the web app's Content-Security-Policy", () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  const policyOf = async (path: string, cookie?: string) => {
    const response = await fetch(`${web.url}${path}`, {
      redirect: 'manual',
      headers: cookie ? { cookie } : {},
    });
    await response.arrayBuffer();
    return { status: response.status, policy: response.headers.get('content-security-policy') };
  };

  it.each([
    ['the sign-in page', '/sign-in', 200],
    ['a page that sends a signed-out person to sign in', '/settings', 307],
    ['the home page', '/', 307],
  ])('is sent with %s', async (_, path, status) => {
    api.answerMe(undefined);

    expect(await policyOf(path)).toEqual({ status, policy: webPolicy });
  });

  it.each([
    ['a page', '/settings', 200],
    ['an address with no page', '/no-such-page', 404],
  ])('is sent with %s, signed in', async (_, path, status) => {
    api.answerMe(ann);

    expect(await policyOf(path, api.cookie)).toEqual({ status, policy: webPolicy });
  });

  // A sandboxed plugin frame may always move itself (`location.href = …`): no frame-side rule
  // stops that, so this directive is the one wall keeping it, and what it carries, on our address.
  it('frames only our own address, the wall a plugin frame moving itself to another site meets', async () => {
    api.answerMe(ann);

    const { policy } = await policyOf('/', api.cookie);
    const directives = (policy ?? '').split(';').map((directive) => directive.trim());
    expect(directives.filter((directive) => directive.startsWith('frame-src'))).toEqual([
      "frame-src 'self'",
    ]);
  });

  it('is not added to an api answer', async () => {
    api.answer('/api/v1/notes', { status: 200, body: '{}' });

    expect(await policyOf('/api/v1/notes')).toEqual({ status: 200, policy: null });
  });
});
