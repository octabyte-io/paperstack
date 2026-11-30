import type { AccessToken } from '@/access-tokens';

const day = 24 * 60 * 60 * 1000;

/**
 * Access tokens as the api lists them, for tests that freeze the clock at `now`: `inDays(n)` is n
 * days from `now`, and `token` makes a working, never-used token holding `documents:read`, made a
 * day ago and ending in 29 days, unless `fields` say otherwise.
 */
export function tokensAt(now: Date) {
  const inDays = (days: number) => new Date(now.getTime() + days * day).toISOString();
  const token = (id: string, name: string, fields: Partial<AccessToken> = {}): AccessToken => ({
    id,
    name,
    hint: 'a1b2',
    scopes: ['documents:read'],
    createdAt: inDays(-1),
    expiresAt: inDays(29),
    lastUsedAt: null,
    lastUsedIp: null,
    lastUsedProgram: null,
    status: 'working',
    revokedAt: null,
    revokedBy: null,
    ...fields,
  });
  return { inDays, token };
}
