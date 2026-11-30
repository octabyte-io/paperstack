import { visitorRequest } from '@/ask-as-visitor';
import { createApiClient } from '@/lib/api/client';
import type { LoadRefusal } from '@/page-load';
import { settings } from '@/settings';
import type { TrashPage } from '@/trash-list';

/** What the Trash page opens with: the first page of the organization's trash. */
export interface TrashPageData {
  firstPage: TrashPage;
}

/**
 * Asks the api, on the private network and as the visitor, for the first page of the trash.
 * `'signed-out'` when the session ended meanwhile, `'not-allowed'` when the visitor's role may not
 * see the trash, `'failed'` when the api can't answer.
 */
export async function loadTrashPage(): Promise<TrashPageData | LoadRefusal> {
  const asVisitor = await visitorRequest();
  try {
    const { data, response } = await createApiClient(settings().API_INTERNAL_URL).GET(
      '/api/v1/trash',
      asVisitor,
    );
    if (response.status === 401) return 'signed-out';
    if (response.status === 403) return 'not-allowed';
    return data ? { firstPage: data } : 'failed';
  } catch {
    return 'failed';
  }
}
