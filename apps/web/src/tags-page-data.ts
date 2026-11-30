import { visitorRequest } from '@/ask-as-visitor';
import { createApiClient } from '@/lib/api/client';
import type { LoadRefusal } from '@/page-load';
import { settings } from '@/settings';
import type { paths } from '@/lib/api/schema.gen';
import { type Tag, type TagPage, type TagSort, tagListQuery } from '@/tag-list';

/**
 * What the Tags page opens with: the first page of the organization's tags in its sort, matching
 * `q` when given.
 */
export interface TagsPageData {
  firstPage: TagPage;
}

/** Asks the api, on the private network and as the visitor, for one page of the tags with `query`. */
async function askForTags(query: NonNullable<paths['/api/v1/tags']['get']['parameters']['query']>) {
  return createApiClient(settings().API_INTERNAL_URL).GET('/api/v1/tags', {
    ...(await visitorRequest()),
    params: { query },
  });
}

/**
 * Asks the api for the first page of the tags whose name contains `q` (every tag when blank), in
 * `sort` order. `'signed-out'` when the session ended meanwhile, `'not-allowed'` when the visitor's
 * role may not see tags, `'failed'` when the api can't answer.
 */
export async function loadTagsPage(q: string, sort: TagSort): Promise<TagsPageData | LoadRefusal> {
  try {
    const { data, response } = await askForTags(tagListQuery(q, sort));
    if (response.status === 401) return 'signed-out';
    if (response.status === 403) return 'not-allowed';
    return data ? { firstPage: data } : 'failed';
  } catch {
    return 'failed';
  }
}

/** How many of the most-used tags the sidebar lists. */
const sidebarTagCount = 6;

/**
 * The organization's most-used tags for the sidebar, highest document count first: the first page
 * of the most-used order, a few long. None when the api refuses or can't answer, so the sidebar
 * simply leaves them out.
 */
export async function loadMostUsedTags(): Promise<Tag[]> {
  try {
    const { data } = await askForTags({
      ...tagListQuery('', 'most_used'),
      limit: sidebarTagCount,
    });
    return data?.items.slice(0, sidebarTagCount) ?? [];
  } catch {
    return [];
  }
}
