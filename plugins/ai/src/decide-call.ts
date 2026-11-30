// AI's `decide` call, from its "AI suggestions" section: records the person's Accept or Reject of
// a document's AI suggestions (ADR 0123). A change call needing documents.edit, so PaperStack
// refuses anyone who may not edit the document, and answers a document they can't see as an
// unknown one, before this runs. An accept is recorded after the section wrote the value to the
// document as the person: a title or description with the text it wrote, as the document answered
// that write; a tag with the tag it added. A decided tag suggestion may be brought back to waiting
// (`reopen`, for Undo and the "Not added" line), and a waiting field value suggestion PaperStack
// refused to save removed (`drop`). The time zone of the person deciding (`timeZone`) tells
// whether a zone-less moment was accepted as it was suggested. It answers the section's new state, as the
// `suggestions` call does.
import {
  type CallFacts,
  GiveUp,
  type HandlerContext,
  type JsonValue,
} from '@octabyte-io/paperstack-plugin-sdk';

import { documentIdOf, isId, isRecord, lookerZoneOf } from './call-input.js';
import { type Accepted, type Decisions, decide } from './suggestion-decisions.js';
import { suggestionsOf } from './suggestions-call.js';

/** The list sent as `name` of `input`, each of it `fits`: none when left out. */
function listOf<T>(
  input: Readonly<Record<string, unknown>>,
  name: keyof Decisions,
  fits: (each: unknown) => each is T,
  sendAs: string,
): readonly T[] {
  const sent = input[name] ?? [];
  if (!Array.isArray(sent) || !sent.every(fits)) throw new GiveUp(`Send ${name} as ${sendAs}.`);
  return sent;
}

/**
 * Whether `each` is a suggestion to accept: its id, and the text the section wrote or the tag it
 * added, not both.
 */
const isAccepted = (each: unknown): each is Accepted =>
  isRecord(each) &&
  isId(each['id']) &&
  (typeof each['value'] === 'string') !== isId(each['tagId']) &&
  (each['tagId'] === undefined || isId(each['tagId'])) &&
  (each['value'] === undefined || typeof each['value'] === 'string');

/**
 * The decisions `input` sends: some suggestions to accept, some to reject, some to bring back,
 * none twice.
 */
function decisionsOf(input: JsonValue): Decisions {
  const sent = isRecord(input) ? input : {};
  const decisions = {
    accept: listOf(
      sent,
      'accept',
      isAccepted,
      'a list of suggestion ids, each with the text written or the tag added',
    ),
    reject: listOf(sent, 'reject', isId, 'a list of suggestion ids'),
    reopen: listOf(sent, 'reopen', isId, 'a list of suggestion ids'),
    drop: listOf(sent, 'drop', isId, 'a list of suggestion ids'),
  };
  const ids = [
    ...decisions.accept.map(({ id }) => id),
    ...decisions.reject,
    ...decisions.reopen,
    ...decisions.drop,
  ];
  if (ids.length === 0) throw new GiveUp('Choose a suggestion to accept or reject.');
  if (new Set(ids).size < ids.length) throw new GiveUp('Decide each suggestion once.');
  return decisions;
}

/** AI's `decide` call. */
export async function decideCall(call: CallFacts, ctx: HandlerContext): Promise<JsonValue> {
  const documentId = documentIdOf(call);
  const timeZone = lookerZoneOf(call.input);
  await decide(ctx, documentId, decisionsOf(call.input), call.person, timeZone);
  return suggestionsOf(ctx, documentId, call.person, timeZone);
}
