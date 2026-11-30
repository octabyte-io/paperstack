// How AI suggestions get decided, in AI's own rows (ADR 0123): accepted with the text the section
// wrote to the document as the person, and "edited before accepting" when that differs from the
// suggestion, or a tag once the section added it to the document; rejected with nothing changed in
// the document; or, while waiting, counted as used (accepted by no one) the first time the document
// is seen holding the same value. A decided suggestion is never offered again, but a decided tag
// suggestion may be brought back to waiting (Undo, or the "Not added" line) once its tag is off
// the document. A waiting field value suggestion PaperStack refused to save (the value doesn't fit,
// or its field is gone) is removed, leaving no trace: neither accepted nor rejected.
import { GiveUp, type HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';
import { and, eq, inArray } from 'drizzle-orm';

import { aiSuggestions } from './data/ai-suggestions.js';
import { isSuggestedType, valueKindOf } from './field-value-kinds.js';
import { sameValue } from './moments.js';
import { remainingOptionsOf } from './multi-select-fields.js';
import { formatOptionIds } from './option-ids.js';
import { organizationFieldsOf } from './suggested-fields.js';

/**
 * A document's current title and description, the tags it carries and its field values, with the
 * organization's fields (by id and type) when it has field value suggestions.
 */
export type NowValues = Readonly<Record<'title' | 'description', string>> & {
  readonly tags: readonly { readonly id: string }[];
  readonly values: readonly { readonly fieldId: string; readonly value: unknown }[];
  readonly fields: readonly { readonly id: string; readonly type: string }[];
};

/**
 * Whether the document, as `now` holds it, already holds what waiting field value suggestion `row`
 * suggests: the same value as its field’s type compares them (a number by value; an option by id;
 * for a multi-select field, every suggested option; a zone-less moment in `timeZone`, the
 * looker's).
 */
function holdsValue(row: SuggestionRow, now: NowValues, timeZone: string | undefined): boolean {
  const type = now.fields.find(({ id }) => id === row.fieldId)?.type ?? '';
  const held = now.values.find(({ fieldId }) => fieldId === row.fieldId);
  if (held === undefined) return false;
  if (!isSuggestedType(type)) return held.value === row.value;
  return valueKindOf(type).same(row.value, held.value, timeZone);
}

/**
 * Whether the document, as `now` holds it, already holds what waiting `row` suggests, for a person
 * looking from `timeZone`.
 */
function holds(row: SuggestionRow, now: NowValues, timeZone: string | undefined): boolean {
  if (row.kind === 'field') return holdsValue(row, now, timeZone);
  if (row.kind !== 'tag') return row.value === now[row.kind];
  return row.tagId !== null && now.tags.some(({ id }) => id === row.tagId);
}

/** A suggestion row as AI keeps it. */
export type SuggestionRow = typeof aiSuggestions.$inferSelect;

/** The tag of tag suggestion `row`: an existing tag's own, or the one added for a new one. */
export const tagIdOf = (row: SuggestionRow): string | null => row.tagId ?? row.addedTagId;

/** Who decides: the person who clicked, by id and name. */
interface Decider {
  readonly id: string;
  readonly name: string;
}

/**
 * A suggestion accepted, by id, with the text the section wrote to the document for a title or
 * description, or the tag it added for a tag: a type, not an interface, so the section can send it
 * as a call's plain JSON input.
 */
export type Accepted =
  { readonly id: string; readonly value: string } | { readonly id: string; readonly tagId: string };

/**
 * What a person decided on a document's suggestions: those accepted, those rejected, decided tag
 * suggestions brought back to waiting, and waiting field value suggestions that couldn't be saved,
 * to remove, by id.
 */
export interface Decisions {
  readonly accept: readonly Accepted[];
  readonly reject: readonly string[];
  readonly reopen: readonly string[];
  readonly drop: readonly string[];
}

/** Whether `row` may still be decided: waiting, or only counted as used, which an accept may claim. */
const open = (row: SuggestionRow, accepting: boolean) =>
  row.state === 'suggested' || (accepting && row.state === 'accepted' && row.decidedBy === null);

/** The option ids of each multi-select field of the organization, by field id. */
type MultiSelectOptions = ReadonlyMap<string, readonly string[]>;

/**
 * The value `row` suggests as it could be accepted now: for a multi-select field of `options`,
 * without the options deleted since (the section shows it so); else as it is.
 */
function stillSuggested(row: SuggestionRow, options: MultiSelectOptions): string {
  const ids = row.fieldId === null ? undefined : options.get(row.fieldId);
  return ids === undefined ? row.value : formatOptionIds(remainingOptionsOf(row.value, ids));
}

/**
 * What accepting `row` with `accepted` sets on it, the document carrying `tagIds` and the
 * organization's multi-select fields `options`, by someone in `timeZone`; or why it can't. It is
 * edited only when the person changed it: a multi-select option deleted meanwhile and so not
 * added changes nothing.
 */
function acceptedChanges(
  row: SuggestionRow,
  accepted: Accepted,
  { tagIds, options }: { tagIds: ReadonlySet<string>; options: MultiSelectOptions },
  timeZone: string | undefined,
) {
  if (row.kind !== 'tag') {
    if (!('value' in accepted)) {
      throw new GiveUp('Send the value written for a title, a description or a field.');
    }
    const suggested = stillSuggested(row, options);
    return { value: accepted.value, edited: !sameValue(suggested, accepted.value, timeZone) };
  }
  if (!('tagId' in accepted)) throw new GiveUp('Send the tag added for a tag suggestion.');
  const added = accepted.tagId.toLowerCase();
  if (row.tagId !== null && row.tagId !== added) {
    throw new GiveUp('This suggestion is for another tag.');
  }
  if (!tagIds.has(added)) throw new GiveUp('Add the tag to the document first.');
  return row.tagId === null ? { addedTagId: added } : {};
}

/** Throws unless decided `row` may be brought back to waiting, the document carrying `tagIds`. */
function checkReopen(row: SuggestionRow, tagIds: ReadonlySet<string>): void {
  if (row.kind !== 'tag') throw new GiveUp('Only a tag suggestion can be brought back.');
  if (row.state === 'suggested') throw new GiveUp('This suggestion is waiting already.');
  const tagId = tagIdOf(row);
  if (row.state === 'accepted' && tagId !== null && tagIds.has(tagId)) {
    throw new GiveUp('Take the tag off the document first.');
  }
}

/** The tags document `documentId` carries now, by id, when `decisions` needs to know them. */
async function tagIdsOf(
  ctx: HandlerContext,
  documentId: string,
  decisions: Decisions,
): Promise<ReadonlySet<string>> {
  const needed = decisions.reopen.length > 0 || decisions.accept.some((each) => 'tagId' in each);
  if (!needed) return new Set();
  const { tags } = await ctx.api.documents.get({ path: { id: documentId } });
  return new Set(tags.map(({ id }) => id.toLowerCase()));
}

/**
 * The organization's multi-select fields' option ids, by field id, when accepting `rows` needs
 * them: when one is a field value suggestion; none otherwise.
 */
async function multiSelectOptionsOf(
  ctx: HandlerContext,
  rows: readonly SuggestionRow[],
): Promise<MultiSelectOptions> {
  if (!rows.some((row) => row.kind === 'field')) return new Map();
  const fields = await organizationFieldsOf(ctx);
  return new Map(
    fields.flatMap((field) =>
      field.type === 'multi_select' && 'options' in field
        ? [[field.id, field.options.map(({ id }) => id)] as const]
        : [],
    ),
  );
}

/**
 * Records `decisions` on document `documentId` by `by`, in `timeZone`, all or none: each accepted
 * one with the text written or the tag added, edited unless that is what it suggested (a
 * zone-less moment in `timeZone`). Gives up, changing nothing, when one isn't the document's, is
 * decided already (or, to bring back, still waiting), or its tag isn't (or still is) on the
 * document.
 */
export async function decide(
  ctx: HandlerContext,
  documentId: string,
  decisions: Decisions,
  by: Decider,
  timeZone: string | undefined,
): Promise<void> {
  const ids = [
    ...decisions.accept.map(({ id }) => id),
    ...decisions.reject,
    ...decisions.reopen,
    ...decisions.drop,
  ];
  const tagIds = await tagIdsOf(ctx, documentId, decisions);
  const decidedAt = new Date();
  const decided = { decidedBy: by.id, decidedByName: by.name, decidedAt };
  await ctx.db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(aiSuggestions)
      .where(and(eq(aiSuggestions.documentId, documentId), inArray(aiSuggestions.id, ids)))
      .for('update');
    const byId = new Map(rows.map((row) => [row.id, row]));
    const found = (id: string) => {
      const row = byId.get(id);
      if (row === undefined) throw new GiveUp('This suggestion no longer exists.');
      return row;
    };
    const rowOf = (id: string, accepting: boolean) => {
      const row = found(id);
      if (!open(row, accepting)) {
        throw new GiveUp('Someone already accepted or rejected this suggestion.');
      }
      return row;
    };
    const acceptedRows = decisions.accept.map((each) => ({ each, row: rowOf(each.id, true) }));
    const options = await multiSelectOptionsOf(
      ctx,
      acceptedRows.map(({ row }) => row),
    );
    const accepted = acceptedRows.map(({ each, row }) => ({
      row,
      changes: acceptedChanges(row, each, { tagIds, options }, timeZone),
    }));
    const rejected = decisions.reject.map((id) => rowOf(id, false));
    const reopened = decisions.reopen.map(found);
    for (const row of reopened) checkReopen(row, tagIds);
    const dropped = decisions.drop.map((id) => {
      const row = rowOf(id, false);
      if (row.kind !== 'field') throw new GiveUp('Only a field value suggestion can be removed.');
      return row;
    });
    for (const { row, changes } of accepted) {
      await tx
        .update(aiSuggestions)
        .set({ ...decided, state: 'accepted', ...changes })
        .where(eq(aiSuggestions.id, row.id));
    }
    const setEach = async (
      each: readonly SuggestionRow[],
      changes: Partial<typeof aiSuggestions.$inferInsert>,
    ) => {
      if (each.length === 0) return;
      await tx
        .update(aiSuggestions)
        .set(changes)
        .where(
          inArray(
            aiSuggestions.id,
            each.map((row) => row.id),
          ),
        );
    };
    await setEach(rejected, { ...decided, state: 'rejected' });
    if (dropped.length > 0) {
      await tx.delete(aiSuggestions).where(
        inArray(
          aiSuggestions.id,
          dropped.map((row) => row.id),
        ),
      );
    }
    await setEach(reopened, {
      state: 'suggested',
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      addedTagId: null,
    });
  });
}

/**
 * Counts as used each waiting suggestion of `rows` the document already holds in `now` (its value,
 * or its tag; a zone-less moment in `timeZone`, the person looking's): accepted by no one, so it
 * is never offered again. Answers the rows as they now stand.
 */
export async function countUsed(
  ctx: HandlerContext,
  rows: readonly SuggestionRow[],
  now: NowValues,
  timeZone: string | undefined,
): Promise<SuggestionRow[]> {
  const used = rows.filter((row) => row.state === 'suggested' && holds(row, now, timeZone));
  if (used.length === 0) return [...rows];
  const decidedAt = new Date();
  await ctx.db
    .update(aiSuggestions)
    .set({ state: 'accepted', decidedAt })
    .where(
      and(
        inArray(
          aiSuggestions.id,
          used.map((row) => row.id),
        ),
        eq(aiSuggestions.state, 'suggested'),
      ),
    );
  const usedIds = new Set(used.map((row) => row.id));
  return rows.map((row) =>
    usedIds.has(row.id) ? { ...row, state: 'accepted' as const, decidedAt } : row,
  );
}
