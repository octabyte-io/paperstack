// AI's `undo` call, from its "AI suggestions" section: records a person's Undo of an Automatic
// fill (see `GLOSSARY.md`), after the section put the value back on the document as them (ADR
// 0123): a title to the one it replaced, a description or a field emptied, a tag taken off. A
// change call needing documents.edit, so PaperStack refuses anyone who may not edit the document,
// and answers a document they can't see (or hidden from plugins) as an unknown one, before this
// runs. It marks the line undone, by them and when, so its value counts as rejected: never filled
// in or suggested again on that document (see `ai-runs.ts`). It refuses, changing nothing, a line
// undone already, or the document still holding the AI's value, or one changed since. It answers
// the section's new state, as the `suggestions` call does.
import {
  type CallFacts,
  GiveUp,
  type HandlerContext,
  type JsonValue,
} from '@octabyte-io/paperstack-plugin-sdk';
import { and, eq } from 'drizzle-orm';

import { type FetchedDocument, isEmpty } from './automatic-fill.js';
import { documentIdOf, isId, isRecord, lookerZoneOf } from './call-input.js';
import { aiSuggestions } from './data/ai-suggestions.js';
import { holdsWritten } from './field-suggestions.js';
import type { SuggestionRow } from './suggestion-decisions.js';
import { organizationFieldsOf } from './suggested-fields.js';
import { suggestionsOf } from './suggestions-call.js';
import { alreadyUndoneLine, changedSinceLine } from './undo-lines.js';

/** The filled line's id `input` sends. */
function lineIdOf(input: JsonValue): string {
  const id = isRecord(input) ? input['id'] : undefined;
  if (!isId(id)) throw new GiveUp('Send the id of a value filled in automatically.');
  return id;
}

/**
 * Where a filled line stands on the document now (put back, still the AI's value, or changed
 * since), and the value's name, as the call's sentences say it.
 */
interface Standing {
  readonly standing: 'putBack' | 'aiValue' | 'changed';
  readonly name: string;
}

/** How filled `row` of one kind stands on `document`. */
type StandingOf = (
  ctx: HandlerContext,
  row: SuggestionRow,
  document: FetchedDocument,
) => Promise<Standing>;

/** A title or description: put back once it is the one it replaced (a description: empty). */
const valueStanding =
  (kind: 'title' | 'description'): StandingOf =>
  async (_ctx, row, document) => {
    const now = document[kind];
    const back = kind === 'title' ? (row.previousValue ?? '') : '';
    const standing = now === back ? 'putBack' : now === row.value ? 'aiValue' : 'changed';
    return { standing, name: `the ${kind}` };
  };

/** How a filled line of each kind stands, a field's type read fresh from the organization's. */
const standings: Readonly<Record<SuggestionRow['kind'], StandingOf>> = {
  title: valueStanding('title'),
  description: valueStanding('description'),
  tag: async (_ctx, row, document) => {
    const on = document.tags.some(({ id }) => id === row.tagId);
    return { standing: on ? 'aiValue' : 'putBack', name: 'the tag' };
  },
  field: async (ctx, row, document) => {
    const field = (await organizationFieldsOf(ctx)).find(({ id }) => id === row.fieldId);
    if (field === undefined) return { standing: 'putBack', name: 'the field' };
    const { name } = field;
    if (isEmpty(document, field.id)) return { standing: 'putBack', name };
    const now = document.values.find((each) => each.fieldId === field.id)?.value;
    return { standing: holdsWritten(field.type, row.value, now) ? 'aiValue' : 'changed', name };
  },
};

/** AI's `undo` call. */
export async function undoCall(call: CallFacts, ctx: HandlerContext): Promise<JsonValue> {
  const documentId = documentIdOf(call);
  const timeZone = lookerZoneOf(call.input);
  const id = lineIdOf(call.input);
  const ofLine = and(eq(aiSuggestions.documentId, documentId), eq(aiSuggestions.id, id));
  const [row] = await ctx.db.select().from(aiSuggestions).where(ofLine);
  if (row === undefined || (row.state !== 'filled' && row.state !== 'undone')) {
    throw new GiveUp('This value filled in automatically no longer exists.');
  }
  if (row.state === 'undone') throw new GiveUp(alreadyUndoneLine);
  const document = await ctx.api.documents.get({ path: { id: documentId } });
  const { standing, name } = await standings[row.kind](ctx, row, document);
  if (standing === 'aiValue') throw new GiveUp(`Put ${name} back first.`);
  if (standing === 'changed') throw new GiveUp(changedSinceLine(name));
  const undone = await ctx.db
    .update(aiSuggestions)
    .set({
      state: 'undone',
      decidedBy: call.person.id,
      decidedByName: call.person.name,
      decidedAt: new Date(),
    })
    .where(and(ofLine, eq(aiSuggestions.state, 'filled')))
    .returning({ id: aiSuggestions.id });
  if (undone.length === 0) throw new GiveUp(alreadyUndoneLine);
  return suggestionsOf(ctx, documentId, call.person, timeZone);
}
