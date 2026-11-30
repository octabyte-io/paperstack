import { loadAllPages } from '@/all-pages';
import { visitorRequest } from '@/ask-as-visitor';
import { createApiClient } from '@/lib/api/client';
import type { OrganizationAccessTokenPage, TokenPerson } from '@/organization-access-tokens';
import type { LoadRefusal } from '@/page-load';
import { settings } from '@/settings';
import { isUuid } from '@/uuid';

/** What Settings → Access tokens shows: the first page of tokens, and the team to filter by. */
export interface OrganizationTokensPageData {
  firstPage: OrganizationAccessTokenPage;
  /** Everyone on the team (deactivated people too), for the Person menu. */
  people: TokenPerson[];
  /** The person the list is filtered to, when the address names one on the team. */
  person: TokenPerson | undefined;
}

/** The person (a membership id) a Settings → Access tokens address filters to, if it names one. */
export function personInAddress(
  query: Record<string, string | string[] | undefined>,
): string | undefined {
  const value = query.person;
  const first = Array.isArray(value) ? value[0] : value;
  return first !== undefined && isUuid(first) ? first : undefined;
}

/** The refusal that wins when both calls fail: a session that ended, then a role, then the rest. */
const refusals: LoadRefusal[] = ['signed-out', 'not-allowed', 'failed'];

/**
 * Asks the api, on the private network and as the visitor, for the first page of everyone's
 * tokens (only `person`'s, a membership id, when given and on the team) and for the whole team.
 * `'signed-out'` when the session ended meanwhile, `'not-allowed'` when the visitor's role may not
 * see them, `'failed'` when the api can't answer.
 */
export async function loadOrganizationTokensPage(
  person: string | undefined,
): Promise<OrganizationTokensPageData | LoadRefusal> {
  const asVisitor = await visitorRequest();
  const api = createApiClient(settings().API_INTERNAL_URL);
  const [firstPage, people] = await Promise.all([
    api
      .GET('/api/v1/organization/access-tokens', {
        ...asVisitor,
        params: { query: person === undefined ? {} : { person } },
      })
      .then(({ data, response }) =>
        response.status === 401
          ? 'signed-out'
          : response.status === 403
            ? 'not-allowed'
            : (data ?? 'failed'),
      )
      .catch(() => 'failed' as const),
    loadAllPages(async (cursor) => {
      const { data, response } = await api.GET('/api/v1/memberships', {
        ...asVisitor,
        params: { query: { cursor } },
      });
      return { status: response.status, page: data };
    }),
  ]);
  if (typeof firstPage === 'string' || !Array.isArray(people)) {
    return refusals.find((refusal) => refusal === firstPage || refusal === people) ?? 'failed';
  }
  const team = people.map(({ id, name, email }) => ({ membershipId: id, name, email }));
  return {
    firstPage,
    people: team,
    person: team.find(({ membershipId }) => membershipId === person),
  };
}
