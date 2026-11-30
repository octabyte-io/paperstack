import { Injectable } from '@nestjs/common';
import {
  type SearchWordProblem,
  type TypedWords,
  type Understood,
  understandSearchWords,
} from '@paperstack/document-rules';
import { Database } from '../database/database.js';
import { personBehind, type SignedInContext } from '../sessions/signed-in.js';
import { searchNamesOf } from './names.js';

// Reads search words into what the search provider takes (see the ADR on search words being read by
// the api into plain conditions), by the shared document rules: every name typed is looked up in
// the caller's organization.

/** Turns search words into plain conditions, looking up every name in the caller's organization. */
@Injectable()
export class SearchWordsService {
  constructor(private readonly database: Database) {}

  /**
   * The search words `typed` as understood in the caller's organization, or every word that isn't
   * understood (an unknown key or tag, a key with no value, too many words). Days are
   * judged in the IANA zone `timeZone`.
   */
  understand(
    signedIn: SignedInContext,
    words: TypedWords,
    timeZone: string,
  ): Promise<Understood | { problems: SearchWordProblem[] }> {
    return understandSearchWords(words, {
      names: searchNamesOf(this.database, signedIn.membership.organizationId),
      userId: personBehind(signedIn),
      timeZone,
    });
  }
}
