import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { DocumentsService } from '../documents/documents.service.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { SightService } from '../sight/sight.service.js';
import type { SearchRequest, SearchResults } from './search.schemas.js';
import { SEARCH, SearchCursorInvalidError, type SearchProvider } from './search-provider.js';
import { SearchWordsService } from './search-words.service.js';

/** Search: finding the organization's documents by the words someone types. */
@Injectable()
export class SearchService {
  constructor(
    @Inject(SEARCH) private readonly provider: SearchProvider,
    private readonly searchWords: SearchWordsService,
    private readonly documents: DocumentsService,
    private readonly sight: SightService,
  ) {}

  /**
   * One page of results for the caller's organization, in the provider's order, each loaded as the
   * documents list's item with the provider's snippet, when it gave one, with the words as
   * understood. Words not understood answer `400 search_words_not_understood` listing every one; a
   * cursor the provider refuses answers `400 validation_failed` on `cursor`.
   */
  async search(signedIn: SignedInContext, request: SearchRequest): Promise<SearchResults> {
    const { organizationId } = signedIn.membership;
    const read = await this.searchWords.understand(signedIn, request.q, request.tz);
    if ('problems' in read) {
      const count =
        read.problems.length === 1
          ? 'One search word needs'
          : `${String(read.problems.length)} search words need`;
      throw new ProblemException(
        HttpStatus.BAD_REQUEST,
        'search_words_not_understood',
        `${count} fixing.`,
        { members: { problems: read.problems } },
      );
    }
    const sight = await this.sight.of(signedIn);
    const page = await this.provider
      .search({
        organizationId,
        hiddenFolderIds: sight.hiddenFolderIds,
        membershipId: sight.membershipId,
        words: read.words,
        conditions: read.conditions,
        asked: JSON.stringify([request.q.typed, request.tz]),
        cursor: request.cursor,
        limit: request.limit,
      })
      .catch((error: unknown) => {
        if (error instanceof SearchCursorInvalidError) {
          throw validationFailed([{ field: 'cursor', message: error.message }]);
        }
        throw error;
      });
    const ids = page.items.map((item) => item.documentId);
    const snippets = new Map(page.items.map((item) => [item.documentId, item.snippet]));
    const found = await this.documents.getMany(sight, organizationId, ids);
    return {
      items: found.map((document) => ({ ...document, snippet: snippets.get(document.id) })),
      nextCursor: page.nextCursor,
      words: read.understood,
    };
  }
}
