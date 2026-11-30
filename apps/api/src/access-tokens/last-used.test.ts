import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addAccessToken, bearer, type TestAccessToken } from '../testing/access-tokens.js';
import { TestClock } from '../testing/test-clock.js';
import { startUploadHarness } from '../testing/upload-harness.js';

const now = new Date('2026-06-01T10:00:00.000Z');
const minutes = (count: number) => new Date(now.getTime() + count * 60 * 1000);

describe("an access token's last use", () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const clock = new TestClock();
  let token: TestAccessToken;

  beforeAll(async () => {
    harness = await startUploadHarness({ clock });
  });

  beforeEach(async () => {
    clock.set(now);
    await harness.sql('truncate access_tokens');
    token = await addAccessToken(harness.databaseUrl, harness.owner.membershipId);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Calls `GET /api/v1/me` with the token, from `ip` with the user agent `userAgent`. */
  async function use(userAgent: string, ip = '203.0.113.20'): Promise<void> {
    const response = await fetch(`${harness.url}/api/v1/me`, {
      headers: { ...bearer(token.token), 'user-agent': userAgent, 'x-forwarded-for': ip },
    });
    expect(response.status).toBe(200);
  }

  /** The token's last use as its database row holds it. */
  async function lastUse() {
    const [row] = await harness.sql(
      `select last_used_at as "at", last_used_ip as "ip", last_used_program as "program"
       from access_tokens where id = $1`,
      [token.id],
    );
    return row;
  }

  it('is empty until the token is first used', async () => {
    expect(await lastUse()).toEqual({ at: null, ip: null, program: null });
  });

  it('holds the time, IP and program of the first call', async () => {
    await use('curl/8.5.0');

    expect(await lastUse()).toEqual({ at: now, ip: '203.0.113.20', program: 'curl' });
  });

  it('is not written again within 10 minutes, and is at 10', async () => {
    await use('curl/8.5.0');

    clock.set(minutes(9));
    await use('python-requests/2.31.0', '203.0.113.21');
    expect(await lastUse()).toEqual({ at: now, ip: '203.0.113.20', program: 'curl' });

    clock.set(minutes(10));
    await use('python-requests/2.31.0', '203.0.113.21');
    expect(await lastUse()).toEqual({
      at: minutes(10),
      ip: '203.0.113.21',
      program: 'python-requests',
    });
  });

  it('is written once when calls arrive together', async () => {
    await Promise.all([use('curl/8.5.0'), use('Wget/1.21.4'), use('HTTPie/3.2.2')]);

    expect(await lastUse()).toMatchObject({ at: now });
    // A later call within 10 minutes still finds it written.
    clock.set(minutes(5));
    await use('Go-http-client/1.1');
    expect(await lastUse()).toMatchObject({ at: now });
  });

  it.each([
    [
      'the first product of a longer user agent',
      'python-requests/2.31.0 CPython/3.12',
      'python-requests',
    ],
    ['a product without a version', 'my-backup-script', 'my-backup-script'],
    ['surrounding spaces', '   curl/8.5.0  ', 'curl'],
    ['a browser', 'Mozilla/5.0 (X11; Linux x86_64) Firefox/131.0', 'Mozilla'],
    ['a very long name, cut to 50 characters', `${'x'.repeat(80)}/1.0`, 'x'.repeat(50)],
  ])('names the program from %s', async (_, userAgent, program) => {
    await use(userAgent);

    expect(await lastUse()).toMatchObject({ program });
  });

  it('leaves the program empty when the call sends no user agent', async () => {
    const status = await new Promise<number | undefined>((resolve, reject) => {
      // Node's own client sends no user agent unless told to.
      const sent = httpRequest(
        new URL('/api/v1/me', harness.url),
        { headers: bearer(token.token) },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      );
      sent.on('error', reject);
      sent.end();
    });

    expect(status).toBe(200);
    expect(await lastUse()).toMatchObject({ at: now, program: null });
  });

  it('is not written by an expired token, which is refused', async () => {
    token = await addAccessToken(harness.databaseUrl, harness.owner.membershipId, {
      name: 'Ended',
      expiresAt: now.toISOString(),
    });
    const response = await fetch(`${harness.url}/api/v1/me`, {
      headers: { ...bearer(token.token), 'user-agent': 'curl/8.5.0' },
    });

    expect(response.status).toBe(401);
    expect(await lastUse()).toEqual({ at: null, ip: null, program: null });
  });
});
