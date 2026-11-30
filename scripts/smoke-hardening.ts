// The security hardening steps of `pnpm smoke` (scripts/smoke.ts), through the web port: the session
// cookie over http and over https, a cross-site POST refused, and the signed-out flood limit.
// Web trusts forwarded headers from the smoke script's private address (Docker's gateway), so a step
// can say it came over https, or from a made-up IP. The sign-ins and the flood come from made-up IPs
// (documentation addresses) so the script's own IP is never slowed by the sign-in brake or the flood
// limit for the rest of the run.
import { readFileSync } from 'node:fs';
import { expectEqual, step, webUrl } from './smoke-http.ts';

/** The session cookie's name and flags as a browser reads them from `Set-Cookie`. */
interface SessionCookie {
  name: string;
  path: string | undefined;
  httpOnly: boolean;
  sameSite: string | undefined;
  secure: boolean;
}

/**
 * The session cookie among the `Set-Cookie` headers of an answer (either name), with its flags
 * (case of the flag names ignored, `SameSite` lower-cased); undefined when none was set.
 */
export function sessionCookie(setCookies: string[]): SessionCookie | undefined {
  for (const header of setCookies) {
    const [pair = '', ...attributes] = header.split(';').map((part) => part.trim());
    const name = pair.split('=')[0] ?? '';
    if (name !== 'paperstack_session' && name !== '__Host-paperstack_session') continue;
    const flags = new Map(
      attributes.map((attribute) => {
        const [key = '', value = ''] = attribute.split('=');
        return [key.toLowerCase(), value];
      }),
    );
    return {
      name,
      path: flags.get('path'),
      httpOnly: flags.has('httponly'),
      sameSite: flags.get('samesite')?.toLowerCase(),
      secure: flags.has('secure'),
    };
  }
  return undefined;
}

interface Owner {
  email: string;
  password: string;
}

/**
 * The default of setting `name` as `envExample` (the text of `.env.example`) documents it, on its
 * commented-out `# NAME=value` line; throws when it documents none.
 */
export function documentedDefault(envExample: string, name: string): number {
  const value = new RegExp(`^# ${name}=(\\d+)$`, 'm').exec(envExample)?.[1];
  if (value === undefined) throw new Error(`.env.example documents no default for ${name}`);
  return Number(value);
}

/** Made-up visitor IPs: one for the cookie sign-ins, one for the flood. */
const signInIp = '203.0.113.70';
const floodIp = '203.0.113.71';
/** Signed-out requests a minute allowed per IP on the default install, as `.env.example` documents it. */
const signedOutPerMinute = documentedDefault(
  readFileSync(new URL('../.env.example', import.meta.url), 'utf8'),
  'RATE_LIMIT_SIGNED_OUT_PER_MINUTE',
);
/** How many requests past the allowance the flood step sends, at most, before giving up. */
const mostExtras = 100;

/** Signs `owner` in through the web port from {@link signInIp}, with `headers` added, and reads the cookie. */
async function signInCookie(
  owner: Owner,
  headers: Record<string, string> = {},
): Promise<SessionCookie | undefined> {
  const response = await fetch(`${webUrl}/api/v1/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': signInIp, ...headers },
    body: JSON.stringify({ email: owner.email, password: owner.password }),
    signal: AbortSignal.timeout(5000),
  });
  expectEqual(response.status, 200, 'POST /api/v1/session status');
  return sessionCookie(response.headers.getSetCookie());
}

/** A signed-out `GET /api/v1/me` from {@link floodIp}: its status, problem code and `Retry-After`. */
async function signedOutRequest(): Promise<{
  status: number;
  code: unknown;
  retryAfter: string | null;
}> {
  const response = await fetch(`${webUrl}/api/v1/me`, {
    headers: { 'x-forwarded-for': floodIp },
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await response.json()) as { code?: unknown };
  return {
    status: response.status,
    code: body.code,
    retryAfter: response.headers.get('retry-after'),
  };
}

/**
 * The session cookie over http is the plain one without `Secure`, and over https (said by
 * `X-Forwarded-Proto`) the `__Host-` one with `Secure`; a POST from another site's `Origin` is
 * refused with `403 csrf_rejected`; and from one IP, the signed-out request after the allowed ones
 * gets `429 rate_limited` with `Retry-After`.
 */
export async function hardeningHolds(owner: Owner): Promise<void> {
  await step(
    'signing in over http sets the plain session cookie, HttpOnly, without Secure',
    async () => {
      expectEqual(
        await signInCookie(owner),
        { name: 'paperstack_session', path: '/', httpOnly: true, sameSite: 'lax', secure: false },
        'session cookie',
      );
    },
  );
  await step('signing in over https sets the __Host- session cookie with Secure', async () => {
    expectEqual(
      await signInCookie(owner, { 'x-forwarded-proto': 'https' }),
      {
        name: '__Host-paperstack_session',
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
      },
      'session cookie',
    );
  });
  await step("a POST with another site's Origin is refused with 403 csrf_rejected", async () => {
    const refused = await fetch(`${webUrl}/api/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ email: owner.email, password: owner.password }),
      signal: AbortSignal.timeout(5000),
    });
    expectEqual(refused.status, 403, 'POST /api/v1/session status');
    expectEqual(((await refused.json()) as { code?: unknown }).code, 'csrf_rejected', 'code');
  });
  // Sent once: the flood's IP stays slowed for a minute.
  await step(
    `signed-out request ${String(signedOutPerMinute + 1)} from one IP, past what refilled meanwhile, gets 429 rate_limited`,
    async () => {
      const started = performance.now();
      // The allowed ones, all at once: none is refused.
      const allowed = await Promise.all(
        Array.from({ length: signedOutPerMinute }, signedOutRequest),
      );
      expectEqual(
        allowed
          .filter(({ status }) => status !== 401)
          .map(({ status, code }) => ({ status, code })),
        [],
        'refused among the allowed requests',
      );
      // The allowance refills steadily (5 a second by default) while the burst is answered: one
      // more request may pass for each token that came back since the burst began, never more.
      const refilled = () =>
        Math.floor(((performance.now() - started) / 60_000) * signedOutPerMinute);
      for (let extra = 1; extra <= mostExtras; extra += 1) {
        const answer = await signedOutRequest();
        const number = `signed-out request ${String(signedOutPerMinute + extra)}`;
        if (answer.status === 401) {
          if (extra > refilled()) {
            throw new Error(
              `${number} was let through, but only ${String(refilled())} came back since the burst began`,
            );
          }
          continue;
        }
        expectEqual(
          { status: answer.status, code: answer.code },
          { status: 429, code: 'rate_limited' },
          number,
        );
        if (!/^[1-9]\d*$/.test(answer.retryAfter ?? '')) {
          throw new Error(`Retry-After: expected whole seconds, got ${String(answer.retryAfter)}`);
        }
        return;
      }
      throw new Error(
        `no 429 within ${String(signedOutPerMinute + mostExtras)} signed-out requests`,
      );
    },
    0,
  );
}
