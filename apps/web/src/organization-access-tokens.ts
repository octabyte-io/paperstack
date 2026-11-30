import { revokedToken, type RevokeOutcome, type Revoker } from '@/access-token-changes';
import { auditFilterAddress } from '@/audit-log-filter';
import { Problem, troubleText } from '@/form-problem';
import type { components } from '@/lib/api/schema.gen';

// Settings → Access tokens, where Owners and Admins see everyone's tokens (never the tokens
// themselves) and revoke them. The api lists them newest made first, a page at a time; the page
// groups the rows it has loaded by person.

/** One token in the organization as the Owner and Admins see it: as listed, plus whose it is. */
export type OrganizationAccessToken = components['schemas']['OrganizationAccessToken'];

/** One page of every token in the organization, newest made first. */
export type OrganizationAccessTokenPage = components['schemas']['OrganizationAccessTokenPage'];

/** Whose a token is: their membership, name and email. */
export type TokenPerson = OrganizationAccessToken['person'];

/** A loaded token and which loaded page it came on (0 for the first). */
export interface LoadedToken {
  token: OrganizationAccessToken;
  page: number;
}

/** One person's tokens on one loaded page, in the api's order. */
export interface PersonGroup {
  person: TokenPerson;
  tokens: OrganizationAccessToken[];
}

/**
 * The loaded tokens grouped by person, page by page: within each page every person's tokens are
 * gathered under them, in the order the person first appears. A page loaded later starts its own
 * groups, so rows already shown stay put and a person can appear again further down.
 */
export function groupByPerson(loaded: readonly LoadedToken[]): PersonGroup[] {
  const groups: PersonGroup[] = [];
  const open = new Map<string, PersonGroup>();
  let page: number | undefined;
  for (const { token, page: on } of loaded) {
    if (on !== page) {
      open.clear();
      page = on;
    }
    const group = open.get(token.person.membershipId);
    if (group) group.tokens.push(token);
    else {
      const started = { person: token.person, tokens: [token] };
      open.set(token.person.membershipId, started);
      groups.push(started);
    }
  }
  return groups;
}

/**
 * Turns the answer to `DELETE /api/v1/organization/access-tokens?person=` (its status and body;
 * status 0 when the api didn't answer) into what the page does: the tokens are revoked, or a note
 * says why nothing changed.
 */
export function revokeAllOutcome(status: number, body: unknown): RevokeOutcome {
  if (status === 204) return { kind: 'revoked' };
  const gone = Problem.safeParse(body).data?.code === 'membership_not_found';
  return {
    kind: 'failed',
    note: {
      tone: 'danger',
      title: 'Not revoked',
      text: gone
        ? 'This person is no longer on the team. Reload the page to see it as it is now.'
        : troubleText(body),
    },
  };
}

/**
 * The loaded tokens once `by` revoked all of `person`'s (a membership id) at `at`: their working
 * ones revoked, their ended ones and everyone else's as they were.
 */
export function withAllRevoked(
  tokens: readonly OrganizationAccessToken[],
  person: string,
  by: Revoker,
  at: Date,
): OrganizationAccessToken[] {
  return tokens.map((token) =>
    token.person.membershipId === person && token.status === 'working'
      ? revokedToken(token, by, at)
      : token,
  );
}

/** Settings → Access tokens, filtered to one person (a membership id) when given. */
export function organizationTokensAddress(person?: string): string {
  return person === undefined
    ? '/settings/access-tokens'
    : `/settings/access-tokens?${new URLSearchParams({ person }).toString()}`;
}

/** The audit log showing only what was done with the token `id`. */
export function tokenActivityAddress(id: string): string {
  return auditFilterAddress({ activities: [], accessToken: id });
}
