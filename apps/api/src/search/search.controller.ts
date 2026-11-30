import { Controller, Get, Query } from '@nestjs/common';
import { Responds } from '../api-pattern/responds.js';
import { Endpoint } from '../api-pattern/endpoint.js';
import { FloodCount } from '../flood-limit/flood-limit.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { SearchRequest, SearchResults } from './search.schemas.js';
import { SearchService } from './search.service.js';

/** Search across the caller's organization (see the ADR on search having its own endpoint). */
@Controller('v1/search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  @Endpoint({
    id: 'searchDocuments',
    summary: 'Search documents',
    area: 'Search',
    description:
      "Finds the organization's documents in use whose current file name, title or description hold every free word in `q`, even inside a longer word, ignoring upper and lower case and accents, punctuation counting as a space, and that match every key word (`tag:paid`, `-tag:paid`, `tag:paid,overdue`, `has:tag`, `no:tag`). Best match first: a match in the title above one in the file name above one in the description, a word starting with a search word above one holding it only inside, then the newest upload; with only key words, newest first. Each page echoes every word as understood; words not understood answer `400 search_words_not_understood` listing every one. A page at a time: send the previous page's `nextCursor` as `cursor` for the next one, with the same `q` and `tz`. A result found by its file text carries a `snippet`: up to 3 quotes of that text around the matched words, as plain-text parts, each saying whether text was left out before or after it.",
  })
  @Needs('documents.view')
  @FloodCount('search')
  @Responds(SearchResults)
  search(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: SearchRequest }) request: SearchRequest,
  ): Promise<SearchResults> {
    return this.searchService.search(signedIn, request);
  }
}
