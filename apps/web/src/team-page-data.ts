import { loadAllPages } from '@/all-pages';
import { visitorRequest } from '@/ask-as-visitor';
import { createApiClient } from '@/lib/api/client';
import type { LoadRefusal } from '@/page-load';
import { settings } from '@/settings';
import type { Invite, Membership } from '@/team-list';

/** Everything the Team page lists. */
export interface TeamPageData {
  people: Membership[];
  invites: Invite[];
}

/** The refusal that wins when both lists fail: a session that ended, then a role, then the rest. */
const refusals: LoadRefusal[] = ['signed-out', 'not-allowed', 'failed'];

/**
 * Asks the api, on the private network and as the visitor, for everyone on the team and every
 * invite, following `nextCursor` until both lists are complete (teams are small). `'signed-out'`
 * when the session ended meanwhile, `'not-allowed'` when the visitor's role may not see the team,
 * `'failed'` when the api can't answer.
 */
export async function loadTeamPage(): Promise<TeamPageData | LoadRefusal> {
  const asVisitor = await visitorRequest();
  const api = createApiClient(settings().API_INTERNAL_URL);
  const [people, invites] = await Promise.all([
    loadAllPages(async (cursor) => {
      const { data, response } = await api.GET('/api/v1/memberships', {
        ...asVisitor,
        params: { query: { cursor } },
      });
      return { status: response.status, page: data };
    }),
    loadAllPages(async (cursor) => {
      const { data, response } = await api.GET('/api/v1/invites', {
        ...asVisitor,
        params: { query: { cursor } },
      });
      return { status: response.status, page: data };
    }),
  ]);
  if (Array.isArray(people) && Array.isArray(invites)) return { people, invites };
  return refusals.find((refusal) => refusal === people || refusal === invites) ?? 'failed';
}
