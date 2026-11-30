import { loadAllPages } from '@/all-pages';
import { visitorRequest } from '@/ask-as-visitor';
import type { Export } from '@/export-view';
import { createApiClient } from '@/lib/api/client';
import type { LoadRefusal } from '@/page-load';
import { settings } from '@/settings';

/** What the Exports page lists: the visitor's own exports, newest first. */
export interface ExportsPageData {
  exports: Export[];
}

/**
 * Asks the api, on the private network and as the visitor, for every export they started,
 * following `nextCursor` to the end (a person keeps only a few: rows go 30 days after they end).
 * `'signed-out'` when the session ended meanwhile, `'not-allowed'` when the visitor's role may not
 * export, `'failed'` when the api can't answer.
 */
export async function loadExportsPage(): Promise<ExportsPageData | LoadRefusal> {
  const asVisitor = await visitorRequest();
  const api = createApiClient(settings().API_INTERNAL_URL);
  const exports = await loadAllPages(async (cursor) => {
    const { data, response } = await api.GET('/api/v1/exports', {
      ...asVisitor,
      params: { query: { cursor, limit: 100 } },
    });
    return { status: response.status, page: data };
  });
  return Array.isArray(exports) ? { exports } : exports;
}
