// AI's `match-tag` call, from its "AI suggestions" section: just before a person accepts a new
// tag, matches its name again against the organization's tags as they are now, with the same rule
// as when the answer came back (see `tag-matching.ts`), so a tag someone made meanwhile, in any
// spelling that matches, is added instead of a new one. It answers the tag's id, or null when the
// name is still new; an existing tag's suggestion answers its own tag. A read call, as it changes
// nothing: the section creates the tag itself, as the person (ADR 0123).
import {
  type CallFacts,
  GiveUp,
  type HandlerContext,
  type JsonValue,
} from '@octabyte-io/paperstack-plugin-sdk';
import { and, eq } from 'drizzle-orm';

import { documentIdOf, isId, isRecord } from './call-input.js';
import { aiSuggestions } from './data/ai-suggestions.js';
import { organizationTagsOf } from './suggested-tags.js';
import { matchTagNames } from './tag-matching.js';

/** The suggestion id `input` sends. */
function suggestionIdOf(input: JsonValue): string {
  const id = isRecord(input) ? input['id'] : undefined;
  if (!isId(id)) throw new GiveUp('Send the id of a tag suggestion.');
  return id;
}

/** AI's `match-tag` call. */
export async function matchTagCall(call: CallFacts, ctx: HandlerContext): Promise<JsonValue> {
  const documentId = documentIdOf(call);
  const [row] = await ctx.db
    .select()
    .from(aiSuggestions)
    .where(
      and(
        eq(aiSuggestions.documentId, documentId),
        eq(aiSuggestions.id, suggestionIdOf(call.input)),
        eq(aiSuggestions.kind, 'tag'),
      ),
    );
  if (row === undefined) throw new GiveUp('This suggestion no longer exists.');
  if (row.tagId !== null) return { tagId: row.tagId };
  const [match] = matchTagNames([row.value], await organizationTagsOf(ctx));
  return { tagId: match?.kind === 'existing' ? match.tagId : null };
}
