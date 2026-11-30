import { makeToken, hintOf } from '../access-tokens/token-format.js';
import { linkHash } from '../database/link-token.js';
import { scopes as allScopes, type Scope } from '../roles/scopes.js';
import { queryTestDatabase } from './postgres.js';

/** An access token put straight into the database, and the token a script would send. */
export interface TestAccessToken {
  id: string;
  token: string;
  hint: string;
}

/**
 * Gives the membership `membershipId` a working access token straight in the database, for tests
 * about calling in with one: "Backup script" holding every scope, made now and ending in 2099,
 * unless `name`, `scopes`, `createdAt` or `expiresAt` say otherwise.
 */
export async function addAccessToken(
  databaseUrl: string,
  membershipId: string,
  {
    name = 'Backup script',
    scopes = allScopes,
    createdAt = new Date().toISOString(),
    expiresAt = '2099-01-01T00:00:00Z',
  }: { name?: string; scopes?: readonly Scope[]; createdAt?: string; expiresAt?: string } = {},
): Promise<TestAccessToken> {
  const token = makeToken();
  const [row] = await queryTestDatabase(
    databaseUrl,
    `insert into access_tokens (membership_id, name, scopes, token_hash, hint, created_at, expires_at)
     values ($1, $2, $3, $4, $5, $6, $7) returning id::text`,
    [membershipId, name, scopes, linkHash(token), hintOf(token), createdAt, expiresAt],
  );
  return { id: String(row?.id), token, hint: hintOf(token) };
}

/** The `Authorization` header that sends `token` the standard way. */
export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
