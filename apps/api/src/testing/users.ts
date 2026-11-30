import type { MembershipRole } from '../database/schema/index.js';
import { hashPassword } from '../passwords/password-hash.js';
import { queryTestDatabase } from './postgres.js';

interface Owner {
  organizationId: string;
  userId: string;
  membershipId: string;
  email: string;
  password: string;
}

/** A person added by {@link addPerson}. */
export type Person = Omit<Owner, 'organizationId'>;

/**
 * Puts a set-up install in a test database: organization "Acme Docs" (slug `acme-docs`) and its owner Ann Lee
 * (`Ann@Example.com`, password `correct horse battery staple` unless given), as setup would:
 * the password hashed in its NFKC form.
 */
export async function addOwner(
  databaseUrl: string,
  password = 'correct horse battery staple',
): Promise<Owner> {
  const sql = async (statement: string) => (await queryTestDatabase(databaseUrl, statement))[0];
  const organization = await sql(
    `insert into organizations (name, slug) values ('Acme Docs', 'acme-docs') returning id::text`,
  );
  const user = await sql(
    `insert into users (name, email, password_hash)
     values ('Ann Lee', 'Ann@Example.com', '${await hashPassword(password.normalize('NFKC'))}') returning id::text`,
  );
  const membership = await sql(
    `insert into memberships (organization_id, user_id, role)
     values ('${String(organization?.id)}', '${String(user?.id)}', 'owner') returning id::text`,
  );
  return {
    organizationId: String(organization?.id),
    userId: String(user?.id),
    membershipId: String(membership?.id),
    email: 'Ann@Example.com',
    password,
  };
}

/**
 * Adds a user with `role` to the organization `organizationId` (from {@link addOwner}), straight
 * into the database: Mo Diaz (`mo@example.com`, password `quiet river stone path`) unless `name`,
 * `email` or `password` are given.
 */
export async function addPerson(
  databaseUrl: string,
  organizationId: string,
  role: MembershipRole,
  {
    name = 'Mo Diaz',
    email = 'mo@example.com',
    password = 'quiet river stone path',
  }: { name?: string; email?: string; password?: string } = {},
): Promise<Person> {
  const [user] = await queryTestDatabase(
    databaseUrl,
    `insert into users (name, email, password_hash) values ($1, $2, $3) returning id::text`,
    [name, email, await hashPassword(password.normalize('NFKC'))],
  );
  const [membership] = await queryTestDatabase(
    databaseUrl,
    `insert into memberships (organization_id, user_id, role) values ($1, $2, $3) returning id::text`,
    [organizationId, user?.id, role],
  );
  return {
    userId: String(user?.id),
    membershipId: String(membership?.id),
    email,
    password,
  };
}

/**
 * Deactivates the membership `membershipId` straight in the database, for tests where no endpoint
 * can set that up.
 */
export async function deactivateMembership(
  databaseUrl: string,
  membershipId: string,
): Promise<void> {
  await queryTestDatabase(
    databaseUrl,
    `update memberships set deactivated_at = now() where id = $1`,
    [membershipId],
  );
}

/** Signs `person` in on the api at `url` and answers the session cookie as a browser sends it back. */
export function signIn(url: string, person: { email: string; password: string }): Promise<string> {
  return signInAs(url, person.email, person.password);
}

/** Signs `email` in on the api at `url` and answers the session cookie as a browser sends it back. */
export async function signInAs(url: string, email: string, password: string): Promise<string> {
  const response = await fetch(`${url}/api/v1/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (response.status !== 200)
    throw new Error(`Signing in ${email} answered ${String(response.status)}`);
  return response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

/**
 * Deactivates (or, with `deactivated` false, reactivates) the membership `membershipId` through
 * the api at `url`, as the Owner or Admin signed in with `cookie`.
 */
export async function setDeactivated(
  url: string,
  cookie: string,
  membershipId: string,
  deactivated: boolean,
): Promise<void> {
  const action = deactivated ? 'deactivate' : 'reactivate';
  const response = await fetch(`${url}/api/v1/memberships/${membershipId}/${action}`, {
    method: 'POST',
    headers: { cookie },
  });
  if (response.status !== 200)
    throw new Error(`Trying to ${action} answered ${String(response.status)}`);
}
