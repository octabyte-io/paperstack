import { headers } from 'next/headers';
import type { Document } from '@/document-list';
import { loadLinked } from '@/documents-page-data';
import type { Folder } from '@/folder-tree';
import { askForFolders } from '@/folders-data';
import { Problem } from '@/form-problem';
import { visitorRequest } from '@/ask-as-visitor';
import { createApiClient } from '@/lib/api/client';
import { isRateLimited } from '@/lib/api/rate-limited';
import type { components } from '@/lib/api/schema.gen';
import { wordsOf } from '@/search-marks';
import type { SearchWordProblem } from '@/search-word-problems';
import { settings } from '@/settings';
import { timeZoneOf } from '@/time-zone';
import type { UploadLimits } from '@/upload-limits';

/** One page of results, best first, as `GET /api/v1/search` gives it. */
export type ResultsPage = components['schemas']['SearchResults'];

/**
 * What the Results page opens with: the first page of results, the viewer's time zone it was
 * judged in (none: UTC), every folder of the organization (to say where each result sits), the
 * install's upload limits (for the details panel's new versions), and the document a link opens
 * the panel of (`'unavailable'` when the api has none for that link; none without a link); or
 * every search word the api didn't understand; or the api's message when it refused the search
 * words (too long, no word); the `Retry-After` wait when the flood limit refused the search
 * (`429 rate_limited`); `'signed-out'` when the session ended meanwhile; `'failed'` when the
 * api can't answer.
 */
export type SearchPageData =
  | {
      firstPage: ResultsPage;
      timeZone: string | undefined;
      folders: Folder[];
      limits: UploadLimits;
      linked?: Document | 'unavailable' | undefined;
    }
  | { problems: SearchWordProblem[] }
  | { refused: string }
  | { tooManySearches: { retryAfter: string | null } }
  | 'signed-out'
  | 'failed';

/**
 * Whether `typed` holds anything to search for: at least one word, punctuation counting as a
 * space, as the api reads it.
 */
export function hasSearchWords(typed: string | undefined): typed is string {
  return typed !== undefined && wordsOf(typed).length > 0;
}

/**
 * Asks the api, on the private network and as the visitor, for the first page of results for the
 * search words `q`, exactly as typed, in the viewer's time zone (from its cookie; never in the
 * page address), for the organization's folders and the upload limits, and for the document
 * `linkedId` when the address links to one.
 */
export async function loadSearchPage(q: string, linkedId?: string): Promise<SearchPageData> {
  const asVisitor = await visitorRequest();
  const timeZone = timeZoneOf((await headers()).get('cookie'));
  const api = createApiClient(settings().API_INTERNAL_URL);
  try {
    const [results, folders, limits, linked] = await Promise.all([
      api.GET('/api/v1/search', {
        ...asVisitor,
        params: { query: { q, ...(timeZone === undefined ? {} : { tz: timeZone }) } },
      }),
      askForFolders(),
      api.GET('/api/v1/uploads/limits', asVisitor),
      linkedId === undefined ? undefined : loadLinked(api, asVisitor, linkedId),
    ]);
    if ([results, folders, limits].some(({ response }) => response.status === 401))
      return 'signed-out';
    if (linked === 'signed-out') return 'signed-out';
    if (isRateLimited(results.response.status, results.error))
      return { tooManySearches: { retryAfter: results.response.headers.get('retry-after') } };
    if (results.response.status === 400) {
      if (results.error?.code === 'search_words_not_understood' && results.error.problems)
        return { problems: results.error.problems };
      const problem = Problem.safeParse(results.error);
      const message = problem.data?.errors?.find(({ field }) => field === 'q')?.message;
      if (message !== undefined) return { refused: message };
    }
    if (!results.data || !folders.data || !limits.data || linked === 'failed') return 'failed';
    return {
      firstPage: results.data,
      timeZone,
      folders: folders.data.items,
      limits: limits.data,
      linked,
    };
  } catch {
    return 'failed';
  }
}
