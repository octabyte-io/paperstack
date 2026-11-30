// Test helpers for the password reset tests: settings that turn email on, asking for, making and
// using a link, and waiting for the log.
import { drizzle } from 'drizzle-orm/node-postgres';
import { vi } from 'vitest';
import { makeResetLink } from '../password-resets/reset-links.js';
import type { RecordingLogger } from './recording-logger.js';

/** The public address the reset tests' api runs on. */
export const publicUrl = 'https://docs.example.com';

/** The settings that send email through the mail server at `smtp`, from `paperstack@example.com`. */
export const mailEnv = ({ smtp }: { smtp: { host: string; port: number } }): NodeJS.ProcessEnv => ({
  SMTP_HOST: smtp.host,
  SMTP_PORT: String(smtp.port),
  SMTP_SECURITY: 'none',
  SMTP_FROM_ADDRESS: 'paperstack@example.com',
  PUBLIC_URL: publicUrl,
});

/** Asks the api at `url` for a reset link for `email`, signed out, from `ip`. */
export function askForResetLink(url: string, email: unknown, ip?: string) {
  return answerOf(postResetLink(url, '', { email }, ip));
}

/** Looks up the reset link with `token` on the api at `url`, signed out, from `ip`. */
export function lookUpResetLink(url: string, token: unknown, ip?: string) {
  return answerOf(postResetLink(url, '/lookup', { token }, ip));
}

/**
 * Chooses `password` with the reset link `token` on the api at `url`, from `ip`, sending `cookie`
 * when given; also answers the cookies the api set.
 */
export async function completeReset(
  url: string,
  body: { token?: unknown; password?: unknown },
  { ip, cookie }: { ip?: string; cookie?: string } = {},
) {
  const response = await postResetLink(url, '/complete', body, ip, cookie);
  const setCookies = response.headers.getSetCookie();
  return { ...(await answerOf(Promise.resolve(response))), setCookies };
}

/** Makes a reset link for user `userId` the way the server's own code does, and answers its token. */
export async function makeTestResetLink(
  databaseUrl: string,
  userId: string,
  now: Date,
): Promise<string> {
  const db = drizzle(databaseUrl);
  try {
    return await makeResetLink(db, userId, now);
  } finally {
    await db.$client.end();
  }
}

/** Posts `body` to a reset link endpoint. */
function postResetLink(
  url: string,
  path: string,
  body: object,
  ip = '203.0.113.1',
  cookie?: string,
) {
  return fetch(`${url}/api/v1/password-resets${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip,
      ...(cookie === undefined ? {} : { cookie }),
    },
    body: JSON.stringify(body),
  });
}

/** What a test checks of a reset link endpoint's answer: status, `retry-after` and body. */
async function answerOf(sent: Promise<Response>) {
  const response = await sent;
  const text = await response.text();
  return {
    status: response.status,
    retryAfter: response.headers.get('retry-after'),
    body: text === '' ? '' : (JSON.parse(text) as Record<string, unknown>),
  };
}

/** Waits up to 10 s for `logger` to hold a line containing `text`, and answers that line. */
export function waitForLogLine(logger: RecordingLogger, text: string): Promise<string> {
  return vi.waitFor(
    () => {
      const line = logger.entries.find((entry) => entry.message.includes(text));
      if (!line) throw new Error(`No log line with "${text}" yet`);
      return line.message;
    },
    { timeout: 10_000, interval: 50 },
  );
}

/** The answer to a dead reset link: unknown, expired, used, replaced, or its user deactivated. */
export const resetLinkDead = {
  status: 404,
  retryAfter: null,
  body: {
    type: 'about:blank',
    title: 'Not Found',
    status: 404,
    code: 'reset_link_dead',
    detail: 'This reset link no longer works. Ask for a new one.',
  },
};
