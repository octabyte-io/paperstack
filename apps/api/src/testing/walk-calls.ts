import { Clock } from '../clock/clock.js';
import { newLinkToken } from '../database/link-token.js';
import { addAccessToken } from './access-tokens.js';
import { inviteSomeone } from './invites.js';
import { makeTestResetLink } from './password-resets.js';
import { filePart, type Part, type startUploadHarness } from './upload-harness.js';
import { addPerson, deactivateMembership } from './users.js';

// The recording walk's calls, and what it makes to call the team and account endpoints (invites,
// memberships, the organization, signing in and out, passwords, reset and verify links): each
// answers what fills the call's parameters, a `cookie` among them being the one the call is made
// with.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;
type Person = Awaited<ReturnType<typeof addPerson>>;
/**
 * What fills a path's parameters, by name (`id` for `:id`). A `cookie` among them is the one the
 * call is made with, in place of the walk's own.
 */
export type Params = Record<string, string>;

/** How the walk calls one endpoint so that it succeeds, and with a body it refuses. */
export interface Call {
  /** Makes what the call needs (say, a tag) and answers what fills the path's parameters. */
  prepare?: (harness: Harness) => Promise<Params>;
  /**
   * Makes, once the audit log is emptied after `prepare`, what emptying it would remove (an event
   * and its delivery lines), and answers more parameters. Note each event made with
   * `madeForTheWalk`, so no check counts it as sent.
   */
  ready?: (harness: Harness, params: Params) => Promise<Params>;
  /** The query the call is made with, from the parameters; a value left out is not sent. */
  queryOf?: (params: Params) => Partial<Params>;
  /** Sent as JSON. */
  body?: object;
  /** Sent as JSON instead, made from the parameters (say, holding a folder's id). */
  bodyOf?: (params: Params) => object;
  /** Sent as a `multipart/form-data` form instead. */
  parts?: Part[];
  /** A JSON body answered `400 validation_failed`. */
  badBody?: object;
  /** A Viewer may call it too (a download), so it has no `403` to check. */
  viewerMay?: true;
  /** A public endpoint: called signed out (no cookie), so it has no `403` to check either. */
  signedOut?: true;
  /** Called on a second api, whose install `prepare` empties so that setup isn't done yet. */
  notSetUp?: true;
  /**
   * Sent through the api's local-only door, as `paperstack` sends it (its endpoint refuses the
   * web port), so it has no cross-site or flood limit refusal to check, and is from the command line.
   */
  throughDoor?: true;
  /**
   * Only for plugin tokens: called with the token `prepare` hands over as `pluginToken` in place of a
   * cookie, so its `403` to check is a person's call, refused as `plugin_only`.
   */
  asPlugin?: true;
  /** The status it answers when it is refused yet recorded (a wrong password); a 2xx unless given. */
  answers?: number;
  /** Checks more of what the call saved, once it succeeded and its entries' events were checked. */
  saved?: (harness: Harness, params: Params) => Promise<void>;
}

/** How many people the walk has made: each gets an email of their own, as nothing removes them. */
let people = 0;

/** An email nobody in the walk has used yet. */
export const newEmail = () => `person${String(++people)}@example.com`;

/** A Member with an email of their own, who can sign in. */
const aPerson = async (harness: Harness): Promise<Person> =>
  addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', { email: newEmail() });

/** How many sign-ins the walk has made in its preparations. */
let signIns = 0;

/**
 * Signs `person` in from an IP of its own (handed over as web does), so the walk's many sign-ins
 * don't add up on one IP's brake, and answers the session cookie.
 */
async function signInFromAfar(harness: Harness, person: Person): Promise<string> {
  const response = await fetch(`${harness.url}/api/v1/session`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': `203.0.113.${String((signIns++ % 250) + 1)}`,
    },
    body: JSON.stringify({ email: person.email, password: person.password }),
  });
  if (response.status !== 200) throw new Error(`Signing in answered ${String(response.status)}`);
  return response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

/** A new Member, signed in: the call is made with their cookie. */
async function signedIn(harness: Harness): Promise<Params> {
  const person = await aPerson(harness);
  return { cookie: await signInFromAfar(harness, person), password: person.password };
}

/** A new Member, signed in, with a working access token: the call is made with their cookie. */
async function signedInWithToken(harness: Harness): Promise<Params> {
  const person = await aPerson(harness);
  const { id } = await addAccessToken(harness.databaseUrl, person.membershipId);
  return { cookie: await signInFromAfar(harness, person), id };
}

/** A new Member with a working access token: `:id` is the token, `person` their membership. */
async function teammateWithToken(harness: Harness): Promise<Params> {
  const person = await aPerson(harness);
  const { id } = await addAccessToken(harness.databaseUrl, person.membershipId);
  return { id, person: person.membershipId };
}

/** A new Member signed in on two browsers: the call is made on the first, `:id` is the other. */
async function twoBrowsers(harness: Harness): Promise<Params> {
  const person = await aPerson(harness);
  const cookie = await signInFromAfar(harness, person);
  await signInFromAfar(harness, person);
  const [other] = await harness.sql(
    'select id::text from sessions where user_id = $1 order by created_at desc, id desc limit 1',
    [person.userId],
  );
  return { cookie, id: String(other?.id) };
}

/** A new Member's live reset link. */
async function resetLink(harness: Harness): Promise<Params> {
  const person = await aPerson(harness);
  const now = harness.api.get(Clock).now();
  return { token: await makeTestResetLink(harness.databaseUrl, person.userId, now) };
}

/** A new Member's live verify link, put straight into the database. */
async function verifyLink(harness: Harness): Promise<Params> {
  const person = await aPerson(harness);
  const { token, hash } = newLinkToken();
  await harness.sql(
    `insert into verify_links (user_id, link_hash, created_at, expires_at)
     values ($1, $2, $3, $3::timestamptz + interval '1 day')`,
    [person.userId, hash, harness.api.get(Clock).now().toISOString()],
  );
  return { token };
}

/** An invite with a live link, to a new email. */
export const invited = (harness: Harness) => inviteSomeone(harness.url, harness.cookie, newEmail());

/** A Member of the organization, deactivated when `deactivated`. */
export const teammate =
  ({ deactivated }: { deactivated: boolean }) =>
  async (harness: Harness): Promise<Params> => {
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      email: newEmail(),
    });
    if (deactivated) await deactivateMembership(harness.databaseUrl, person.membershipId);
    return { id: person.membershipId };
  };

/** A small logo image any role-checked logo upload takes. */
const logoSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';
export const logoPart = filePart('logo.svg', logoSvg, 'image/svg+xml');

/** The organization with its first name and slug back, no logo, and the Default level Can delete. */
export async function namedAsAtFirst(harness: Harness): Promise<Params> {
  await harness.sql(
    `update organizations
     set name = 'Acme Docs', slug = 'acme-docs', logo_id = null, default_level = 'delete'`,
  );
  return {};
}

/** A new Member signing in, signed out: with their password, or a wrong one. */
const signingIn = { prepare: aPerson, badBody: {}, signedOut: true } as const;

/** The recording walk's calls of the account endpoints: signing in and out, passwords and links. */
export const accountWalk: Record<string, Call | Call[]> = {
  'POST /api/v1/session': [
    { ...signingIn, bodyOf: ({ email, password }) => ({ email, password }) },
    { ...signingIn, bodyOf: ({ email }) => ({ email, password: 'wrong guess' }), answers: 401 },
  ],
  'DELETE /api/v1/session': { prepare: signedIn, viewerMay: true },
  'DELETE /api/v1/sessions/:id': { prepare: twoBrowsers, viewerMay: true },
  'DELETE /api/v1/sessions': { prepare: twoBrowsers, viewerMay: true },
  'PUT /api/v1/me/password': {
    prepare: signedIn,
    bodyOf: ({ password }) => ({
      currentPassword: password,
      newPassword: 'a brand new password here',
    }),
    badBody: {},
    viewerMay: true,
  },
  'POST /api/v1/password-resets': {
    bodyOf: () => ({ email: newEmail() }),
    badBody: { email: 'nope' },
    signedOut: true,
  },
  'POST /api/v1/password-resets/lookup': {
    prepare: resetLink,
    bodyOf: ({ token }) => ({ token }),
    badBody: {},
    signedOut: true,
  },
  'POST /api/v1/password-resets/complete': {
    prepare: resetLink,
    bodyOf: ({ token }) => ({ token, password: 'a brand new password here' }),
    badBody: {},
    signedOut: true,
  },
  'POST /api/v1/me/email-verification': { prepare: signedIn, viewerMay: true },
  'POST /api/v1/email-verification/confirm': {
    prepare: verifyLink,
    bodyOf: ({ token }) => ({ token }),
    badBody: {},
    signedOut: true,
  },
  'POST /api/v1/email/test': { body: { to: 'someone@example.com' }, badBody: { to: 'nope' } },
  'POST /api/v1/access-tokens': {
    prepare: signedIn,
    bodyOf: ({ password }) => ({
      name: 'Backup script',
      scopes: ['documents:read'],
      expiry: { days: 30 },
      currentPassword: password,
    }),
    badBody: {},
    viewerMay: true,
  },
  'PATCH /api/v1/access-tokens/:id': {
    prepare: signedInWithToken,
    body: { name: 'Nightly backup' },
    badBody: { name: '' },
    viewerMay: true,
  },
  'DELETE /api/v1/access-tokens/:id': { prepare: signedInWithToken, viewerMay: true },
  'DELETE /api/v1/organization/access-tokens/:id': { prepare: teammateWithToken },
  'DELETE /api/v1/organization/access-tokens': {
    prepare: teammateWithToken,
    queryOf: ({ person }) => ({ person }),
  },
};
