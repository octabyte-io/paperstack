import { createHash, randomBytes } from 'node:crypto';

/**
 * How a link, a session or an access token is found: its token's SHA-256 (hex), so the token
 * itself is never stored.
 */
export const linkHash = (token: string) => createHash('sha256').update(token).digest('hex');

/** A new link's token (32 random bytes, base64url) and the hash stored for it. */
export function newLinkToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: linkHash(token) };
}
