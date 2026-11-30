import { createHash, randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { type AddressInfo, createServer as createNetServer } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeApi } from '../../../testing/fake-api';
import { type RunningWeb, startWeb } from '../../../testing/start-web';

describe('requests under /api', () => {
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

  it('reach the api with method, path, query, body and cookie intact', async () => {
    api.answer('/api/v1/notes', {
      status: 418,
      headers: { 'set-cookie': 'session=abc; HttpOnly' },
      body: '{"teapot":true}',
    });

    const response = await fetch(`${web.url}/api/v1/notes?tag=a&tag=b%20c&sum=1%2B1`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: 'session=xyz; theme=dark' },
      body: '{"title":"Lease"}',
    });

    expect(response.status).toBe(418);
    expect(await response.text()).toBe('{"teapot":true}');
    expect(response.headers.get('set-cookie')).toBe('session=abc; HttpOnly');
    const received = api.received.at(-1);
    // Next.js may re-encode the query (a space as `+`), so compare the values the api decodes.
    const url = new URL(received?.url ?? '', 'http://api');
    expect(url.pathname).toBe('/api/v1/notes');
    expect([...url.searchParams]).toEqual([
      ['tag', 'a'],
      ['tag', 'b c'],
      ['sum', '1+1'],
    ]);
    expect(received).toMatchObject({
      method: 'PATCH',
      body: '{"title":"Lease"}',
      headers: { cookie: 'session=xyz; theme=dark', 'content-type': 'application/json' },
    });
  });

  it("hand a script's access token to the api, and its refusal back as the api said it", async () => {
    const challenge = 'Bearer realm="paperstack", error="invalid_token"';
    api.answer('/api/v1/documents', {
      status: 401,
      headers: { 'www-authenticate': challenge },
      body: '{"code":"invalid_token"}',
    });

    const response = await fetch(`${web.url}/api/v1/documents`, {
      headers: { authorization: 'Bearer pst_made_up' },
    });

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(challenge);
    expect(await response.text()).toBe('{"code":"invalid_token"}');
    expect(api.received.at(-1)?.headers).toMatchObject({ authorization: 'Bearer pst_made_up' });
  });

  // Node's fetch adds `Cache-Control: no-cache` to any request carrying `If-None-Match`, so this
  // test asks with node:http, the way a tool re-checking a file would.
  it('pass a conditional request through as sent, and relay the 304 with no body', async () => {
    api.answer('/api/v1/openapi.json', {
      status: 304,
      headers: { etag: 'W/"2a-abc"', 'cache-control': 'no-cache' },
      body: '',
    });

    const response = await getWithNodeHttp(`${web.url}/api/v1/openapi.json`, {
      'if-none-match': 'W/"2a-abc"',
    });

    expect(response.status).toBe(304);
    expect(response.headers.etag).toBe('W/"2a-abc"');
    expect(response.body).toBe('');
    const received = api.received.at(-1)?.headers;
    expect(received?.['if-none-match']).toBe('W/"2a-abc"');
    expect(received?.['cache-control']).toBeUndefined();
    expect(received?.pragma).toBeUndefined();
  });

  it('stream a large upload to the api whole, with its content-length kept', async () => {
    api.answer('/api/v1/documents', { status: 201, body: '{}' });
    // Bigger than the 10 MB Next.js would cut a buffered body at.
    const upload = randomBytes(16 * 1024 * 1024);

    const response = await fetch(`${web.url}/api/v1/documents`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: upload,
    });

    expect(response.status).toBe(201);
    const received = api.received.at(-1);
    expect(received?.headers['content-length']).toBe(String(upload.length));
    expect(received?.rawBody.length).toBe(upload.length);
    expect(sha256(received?.rawBody ?? Buffer.alloc(0))).toBe(sha256(upload));
  });

  it('tell the api who the visitor is, which scheme and which host they used', async () => {
    api.beHealthy('1.0.0');

    await fetch(`${web.url}/api/health`);

    expect(api.received.at(-1)?.headers).toMatchObject({
      'x-forwarded-for': '127.0.0.1',
      'x-forwarded-proto': 'http',
      'x-forwarded-host': new URL(web.url).host,
    });
  });

  // The test's own address is localhost, which web trusts by default.
  it('hand on the one visitor a trusted proxy in front reports, read from the right', async () => {
    api.beHealthy('1.0.0');

    await fetch(`${web.url}/api/health`, {
      headers: {
        'x-forwarded-for': '6.6.6.6, 203.0.113.7, 10.0.0.2',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'docs.example.com',
        'x-forwarded-port': '8443',
      },
    });

    expect(api.received.at(-1)?.headers).toMatchObject({
      'x-forwarded-for': '203.0.113.7',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'docs.example.com',
    });
    expect(api.received.at(-1)?.headers['x-forwarded-port']).not.toBe('8443');
  });

  it('stream a binary download through unchanged, with every download header', async () => {
    const file = randomBytes(4 * 1024 * 1024);
    const downloadHeaders = {
      'content-type': 'application/pdf',
      'content-length': String(file.length),
      'content-disposition': `attachment; filename="Lease.pdf"; filename*=UTF-8''Lease.pdf`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'private, no-store',
      'accept-ranges': 'none',
    };
    api.answer('/api/v1/documents/lease/download', {
      status: 200,
      headers: downloadHeaders,
      body: file,
    });

    const response = await fetch(`${web.url}/api/v1/documents/lease/download`, {
      headers: { 'accept-encoding': 'gzip, deflate, br' },
    });

    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject(downloadHeaders);
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(sha256(Buffer.from(await response.arrayBuffer()))).toBe(sha256(file));
  });

  it('pass an encoded answer through still encoded, with its encoding and length', async () => {
    const encoded = gzipSync('{"notes":[]}');
    api.answer('/api/v1/notes', {
      status: 200,
      headers: { 'content-encoding': 'gzip', 'content-length': String(encoded.length) },
      body: encoded,
    });

    const response = await fetch(`${web.url}/api/v1/notes`);

    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(response.headers.get('content-length')).toBe(String(encoded.length));
    expect(await response.text()).toBe('{"notes":[]}');
  });

  it("cut the visitor's connection when the api cuts the body short", async () => {
    api.answer('/api/v1/documents/broken/download', {
      status: 200,
      headers: { 'content-type': 'application/octet-stream', 'content-length': '1000' },
      body: randomBytes(1000),
      cutAfter: 500,
    });

    const response = await fetch(`${web.url}/api/v1/documents/broken/download`);

    expect(response.headers.get('content-length')).toBe('1000');
    await expect(response.arrayBuffer()).rejects.toThrow();
  });

  it('drop the api request when the visitor cancels', async () => {
    api.answer('/api/v1/documents/huge/download', {
      status: 200,
      headers: { 'content-type': 'application/octet-stream', 'content-length': '10000000' },
      body: randomBytes(64 * 1024),
      neverEnd: true,
    });

    const response = await fetch(`${web.url}/api/v1/documents/huge/download`);
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();

    await vi.waitFor(() => {
      expect(api.closedEarly).toContain('/api/v1/documents/huge/download');
    });
  });
});

describe('a visitor whose hop in front is not a trusted proxy', () => {
  let api: FakeApi;
  let web: RunningWeb;
  const faked = {
    'x-forwarded-for': '203.0.113.7',
    'x-forwarded-proto': 'https',
    'x-forwarded-host': 'docs.example.com',
  };

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    // Setting the list replaces the default, so the test's localhost address is not believed.
    web = await startWeb({ API_INTERNAL_URL: api.url, TRUSTED_PROXIES: '10.0.0.5' });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  const own = () => ({
    'x-forwarded-for': '127.0.0.1',
    'x-forwarded-proto': 'http',
    'x-forwarded-host': new URL(web.url).host,
  });

  it("can't pick their own address, scheme or host on the /api forwarding", async () => {
    api.beHealthy('1.0.0');

    await fetch(`${web.url}/api/health`, { headers: faked });

    expect(api.received.at(-1)?.headers).toMatchObject(own());
  });

  it("can't pick them on web's own call to the api or its own reading of the scheme", async () => {
    api.answerMe(undefined);

    const response = await fetch(`${web.url}/documents`, {
      headers: { ...faked, cookie: '__Host-paperstack_session=abc' },
      redirect: 'manual',
    });

    expect(api.received.find(({ url }) => url === '/api/v1/me')?.headers).toMatchObject(own());
    // Over http the https cookie says nothing about a session that ended.
    expect(response.headers.get('location')).toMatch(/\/sign-in\?next=%2Fdocuments$/);
  });
});

describe('requests under /api when the api cannot be reached', () => {
  // An api that hangs up on every connection. It keeps its port for the whole test, so no other
  // server on the machine can start answering there (a stopped server's port can be reused at once).
  const down = createNetServer((socket) => socket.destroy());
  let web: RunningWeb;

  // Booting the web server is slow on a busy machine, so it belongs in a hook, not in the test.
  beforeAll(async () => {
    await new Promise<void>((resolve) => down.listen(0, '127.0.0.1', resolve));
    const address = down.address() as AddressInfo;
    web = await startWeb({ API_INTERNAL_URL: `http://127.0.0.1:${String(address.port)}` });
  });

  afterAll(async () => {
    await web.stop();
    await new Promise((resolve) => down.close(resolve));
  });

  it('answer 502', async () => {
    const response = await fetch(`${web.url}/api/health`);

    expect(response.status).toBe(502);
  });
});

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A GET sent with node:http, which sends the headers exactly as given. */
function getWithNodeHttp(
  url: string,
  headers: Record<string, string>,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    httpRequest(url, { headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString(),
        });
      });
      response.on('error', reject);
    })
      .on('error', reject)
      .end();
  });
}
