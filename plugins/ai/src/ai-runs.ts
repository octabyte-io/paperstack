// A document's AI run and its AI suggestions as AI keeps them in its own tables (ADR 0123): a run
// is written `waiting` as it starts by itself on a new current version (only while that version
// has none: the row then describes it in place of an earlier version's run) or on "Suggest" (in
// place of one that ended); `running` while a try of its job asks the provider (each try
// counted), `waiting` again between tries, and `done` once the answer is kept as suggestions, in
// one transaction with them, replacing the earlier runs' waiting ones (ADR 0124), or `failed`
// with its reason; `skipped` when its job found the
// document in the trash. A job only ever changes the row while it is still its own version's run:
// once a newer version's run took the row's place, a late job leaves it as it is (ADR 0124); one
// that finds its version no longer current ends the row `done` when it is still its own, with no
// suggestions. A run that already read its words (running or done) is marked as having newer
// words when OCR hands in more for its version, which only "Suggest again" acts on; each try and
// each new run clears it. Turning AI off stops its waiting jobs for good (ADR 0079), so turning it
// on again ends their runs failed, as stopped. A document deleted for good takes its rows with it.
import type { HandlerContext, PluginContext } from '@octabyte-io/paperstack-plugin-sdk';
import { and, asc, eq, inArray, ne, notInArray, sql } from 'drizzle-orm';

import { aiRuns, type RunReason, type RunStart, type RunState } from './data/ai-runs.js';
import { aiSuggestions, type SuggestionKind } from './data/ai-suggestions.js';
import type { Fill } from './automatic-fill.js';
import type { KeptFieldValue } from './suggested-fields.js';
import type { DecidedTag } from './suggested-tags.js';
import type { TitleAndDescription } from './title-and-description.js';

/** A tag kept from an answer: one of the organization's tags by its id (and name then), or a new tag by its name. */
interface KeptTag {
  readonly tagId: string | null;
  readonly name: string;
}

/**
 * What a run keeps of an answer: its title and description, its tags after matching, given the
 * tags decided on the document before (read as the answer is kept, so a decision made while the
 * provider answered counts too), and its field values after checking.
 */
export type KeptAnswer = TitleAndDescription & {
  readonly tags: (decided: readonly DecidedTag[]) => readonly KeptTag[];
  readonly fields: readonly KeptFieldValue[];
  /** The values AI filled in itself from this answer: kept as filled, never offered. */
  readonly fills: readonly Fill[];
};

/** The version a run reads: the document, the version's id and its number. */
export interface RunVersion {
  readonly documentId: string;
  readonly versionId: string;
  readonly versionNumber: number;
}

/** The kinds of suggestion a run makes, in the order the section shows them. */
const kinds: readonly SuggestionKind[] = ['title', 'description', 'tag', 'field'];

/** The kinds a run makes one suggestion of, each with a value of the answer's. */
const valueKinds = ['title', 'description'] as const;

/** The run of `documentId`. */
const runOf = (documentId: string) => eq(aiRuns.documentId, documentId);

/** The run of `version`'s document while it is still that version's run. */
const runOfVersion = ({ documentId, versionId }: RunVersion) =>
  and(runOf(documentId), eq(aiRuns.versionId, versionId));

/** What a run that ends now in `state` is set to, `reason` saying why when it failed. */
const ended = (state: Extract<RunState, 'done' | 'failed' | 'skipped'>, reason?: RunReason) => {
  const now = new Date();
  return { state, ...(reason === undefined ? {} : { reason }), stateAt: now, finishedAt: now };
};

/** Who pressed "Suggest": their user id and their name. */
export interface Asker {
  readonly id: string;
  readonly name: string;
}

/**
 * A run of `version` started afresh now, `how` (by the user `by`, for "Suggest"), its work done by
 * the list action's job run `listRunId` when one does it.
 */
function freshRun(
  version: RunVersion,
  how: RunStart,
  by: Asker | null,
  listRunId: string | null = null,
) {
  const now = new Date();
  return {
    ...version,
    state: 'waiting',
    reason: null,
    model: null,
    tries: 0,
    startedHow: how,
    startedBy: by?.id ?? null,
    startedByName: by?.name ?? null,
    listRunId,
    startedAt: now,
    stateAt: now,
    finishedAt: null,
    newerWords: false,
  } as const;
}

/**
 * Writes a `waiting` run of `version`, started `how`, while that version has no run yet: when its
 * document has none, or in place of an earlier version's run (ADR 0124); answers whether it did.
 */
export async function startRunRow(
  ctx: HandlerContext,
  version: RunVersion,
  how: RunStart,
): Promise<boolean> {
  const fresh = freshRun(version, how, null);
  const written = await ctx.db
    .insert(aiRuns)
    .values(fresh)
    .onConflictDoUpdate({
      target: [aiRuns.organizationId, aiRuns.documentId],
      set: fresh,
      setWhere: ne(aiRuns.versionId, version.versionId),
    })
    .returning({ documentId: aiRuns.documentId });
  return written.length > 0;
}

/**
 * Whether `run` (none: the document has no run) is waiting or running: AI is already working on its
 * document, so nothing else may start a run there.
 */
export const isWorking = (run: Pick<typeof aiRuns.$inferSelect, 'state'> | undefined) =>
  run?.state === 'waiting' || run?.state === 'running';

/**
 * Writes the run of `version` `waiting` afresh, started by "Suggest" pressed by the user `by` (or
 * by the "Suggest with AI" list action they started, whose job run `listRunId` does its work), in
 * place of a run that ended (or none), never of one waiting or running; answers whether it did.
 */
export async function askRunRow(
  ctx: HandlerContext,
  version: RunVersion,
  by: Asker,
  listRunId?: string,
): Promise<boolean> {
  const fresh = freshRun(version, 'asked', by, listRunId);
  const written = await ctx.db
    .insert(aiRuns)
    .values(fresh)
    .onConflictDoUpdate({
      target: [aiRuns.organizationId, aiRuns.documentId],
      set: fresh,
      setWhere: notInArray(aiRuns.state, ['waiting', 'running']),
    })
    .returning({ documentId: aiRuns.documentId });
  return written.length > 0;
}

/** Puts the run of `documentId` back as it was, `before` (none: no run), when no job started. */
export async function putRunBack(
  ctx: HandlerContext,
  documentId: string,
  before: typeof aiRuns.$inferSelect | undefined,
): Promise<void> {
  if (before === undefined) {
    await ctx.db.delete(aiRuns).where(runOf(documentId));
    return;
  }
  await ctx.db.update(aiRuns).set(before).where(runOf(documentId));
}

/**
 * Sets the run of `version` `running` as a try of its job starts asking the provider, counting
 * the try; answers which try it is, the first being 1.
 */
export async function markRunning(ctx: HandlerContext, version: RunVersion): Promise<number> {
  const [run] = await ctx.db
    .update(aiRuns)
    // The try reads the latest words, so a mark set while an earlier try ran no longer holds.
    .set({
      state: 'running',
      stateAt: new Date(),
      tries: sql`${aiRuns.tries} + 1`,
      newerWords: false,
    })
    .where(runOfVersion(version))
    .returning({ tries: aiRuns.tries });
  return run?.tries ?? 1;
}

/** Sets the run of `version` `waiting` again, for its next try. */
export async function markWaiting(ctx: HandlerContext, version: RunVersion): Promise<void> {
  await ctx.db
    .update(aiRuns)
    .set({ state: 'waiting', stateAt: new Date() })
    .where(runOfVersion(version));
}

/**
 * Ends the run of `version` failed, for `reason`: a fixed code of AI's own, never a provider's
 * words; for a model that wasn't found, keeping `model`, the one asked, for its message.
 */
export async function failRun(
  ctx: HandlerContext,
  version: RunVersion,
  reason: RunReason,
  model?: string,
) {
  const named = reason === 'unknownModel' && model !== undefined ? { model } : {};
  await ctx.db
    .update(aiRuns)
    .set({ ...ended('failed', reason), ...named })
    .where(runOfVersion(version));
}

/**
 * Marks the run of `version` as having newer words (ADR 0124) once it read the words it sent:
 * while it is running or done. A run still waiting reads the latest words, so it is left as it is,
 * and the next run clears the mark (see `freshRun`).
 */
export async function markNewerWords(ctx: HandlerContext, version: RunVersion): Promise<void> {
  await ctx.db
    .update(aiRuns)
    .set({ newerWords: true })
    .where(and(runOfVersion(version), inArray(aiRuns.state, ['running', 'done'])));
}

/**
 * Whether `run` is the done run of the current version `versionId` and that version had newer words
 * since it read them: "Suggest again" is then offered, and allowed.
 */
export const hasNewerWords = (run: typeof aiRuns.$inferSelect | undefined, versionId: string) =>
  run?.versionId === versionId && run.state === 'done' && run.newerWords;

/** Ends the run of `version` done with no suggestions: its version is no longer the current one. */
export async function endLateRun(ctx: HandlerContext, version: RunVersion): Promise<void> {
  await ctx.db.update(aiRuns).set(ended('done')).where(runOfVersion(version));
}

/** The run of `documentId`, if it has one. */
export async function runRowOf(ctx: HandlerContext, documentId: string) {
  const [run] = await ctx.db.select().from(aiRuns).where(runOf(documentId));
  return run;
}

/** Whether `documentId` has a run: none once it was deleted for good. */
export async function hasRun(ctx: HandlerContext, documentId: string): Promise<boolean> {
  const rows = await ctx.db
    .select({ documentId: aiRuns.documentId })
    .from(aiRuns)
    .where(runOf(documentId));
  return rows.length > 0;
}

/** Ends the run of `version` skipped: its job found the document in the trash. */
export async function skipRun(ctx: HandlerContext, version: RunVersion): Promise<void> {
  await ctx.db.update(aiRuns).set(ended('skipped')).where(runOfVersion(version));
}

/**
 * Ends every waiting or running run failed, `turnedOff`: turning AI off stopped their jobs for good
 * (ADR 0079), so none is left waiting forever.
 */
export async function endStoppedRuns(ctx: PluginContext): Promise<void> {
  await ctx.db
    .update(aiRuns)
    .set(ended('failed', 'turnedOff'))
    .where(inArray(aiRuns.state, ['waiting', 'running']));
}

/** Deletes the run and the suggestions of `documentId`, deleted for good: they copy its content. */
export async function forgetDocument(ctx: PluginContext, documentId: string): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    await tx.delete(aiSuggestions).where(eq(aiSuggestions.documentId, documentId));
    await tx.delete(aiRuns).where(runOf(documentId));
  });
}

/** The database a write goes through: AI's own, or a transaction on it. */
type Writer = Pick<HandlerContext['db'], 'insert'>;

/**
 * Keeps `fills`, the values AI wrote to the document of `version`, as filled lines: whatever became
 * of its run, as they are on the document now. Kept until the document is deleted for good.
 */
export async function keepFills(
  db: Writer,
  { documentId, versionId, versionNumber }: RunVersion,
  fills: readonly Fill[],
): Promise<void> {
  if (fills.length === 0) return;
  await db.insert(aiSuggestions).values(
    // Each kind's fills keep the order they were written in, as the section shows them.
    fills.map((fill, position) => ({
      documentId,
      versionId,
      versionNumber,
      kind: fill.kind,
      value: fill.value,
      state: 'filled' as const,
      previousValue: 'previous' in fill ? fill.previous : null,
      tagId: fill.kind === 'tag' ? fill.tagId : null,
      fieldId: fill.kind === 'field' ? fill.fieldId : null,
      position,
      filledAt: fill.filledAt,
    })),
  );
}

/** The tags decided on the document by `rows` (filled ones among them), as `keptTagsOf` reads them. */
const decidedTagsIn = (
  rows: readonly {
    kind: SuggestionKind;
    value: string;
    tagId: string | null;
    addedTagId: string | null;
  }[],
): DecidedTag[] =>
  rows
    .filter(({ kind }) => kind === 'tag')
    .map(({ value, tagId, addedTagId }) => ({ tagId: tagId ?? addedTagId, name: value }));

/**
 * The tags decided on `documentId` (accepted, rejected, counted as used, filled or undone): never
 * filled or offered there again.
 */
export async function decidedTagsOf(ctx: HandlerContext, documentId: string) {
  const rows = await ctx.db
    .select({
      kind: aiSuggestions.kind,
      value: aiSuggestions.value,
      tagId: aiSuggestions.tagId,
      addedTagId: aiSuggestions.addedTagId,
    })
    .from(aiSuggestions)
    .where(
      and(
        eq(aiSuggestions.documentId, documentId),
        eq(aiSuggestions.kind, 'tag'),
        ne(aiSuggestions.state, 'suggested'),
      ),
    );
  return decidedTagsIn(rows);
}

/**
 * Whether a title or description of `documentId` was decided on it already (accepted, rejected,
 * filled or undone), by kind and value: such a value is never filled or offered again.
 */
export async function decidedValuesOf(
  ctx: HandlerContext,
  documentId: string,
): Promise<(kind: 'title' | 'description', value: string) => boolean> {
  const rows = await ctx.db
    .select({ kind: aiSuggestions.kind, value: aiSuggestions.value })
    .from(aiSuggestions)
    .where(
      and(
        eq(aiSuggestions.documentId, documentId),
        inArray(aiSuggestions.kind, ['title', 'description']),
        ne(aiSuggestions.state, 'suggested'),
      ),
    );
  return (kind, value) => rows.some((row) => row.kind === kind && row.value === value);
}

/**
 * Keeps `answer` as the suggestions of `version` and marks its run `done`, all at once, while it is
 * still that version's run (ADR 0124): the waiting suggestions of every earlier run go, tags among
 * them, while decided rows stay; a title or description already accepted or rejected on the
 * document is never offered again, nor is a tag decided on it (see `keptTagsOf`), nor a value for
 * a field decided on it. The values AI filled in itself are kept as filled lines first, even once
 * the run is no longer its version's (they are on the document), so they are never offered too.
 * Its tags are kept in the AI's order.
 */
export async function keepSuggestions(
  ctx: HandlerContext,
  version: RunVersion,
  answer: KeptAnswer,
): Promise<void> {
  const { documentId, versionId, versionNumber } = version;
  await ctx.db.transaction(async (tx) => {
    await keepFills(tx, version, answer.fills);
    const own = await tx
      .update(aiRuns)
      .set(ended('done'))
      .where(runOfVersion(version))
      .returning({ documentId: aiRuns.documentId });
    if (own.length === 0) return;
    const ofDocument = eq(aiSuggestions.documentId, documentId);
    await tx.delete(aiSuggestions).where(and(ofDocument, eq(aiSuggestions.state, 'suggested')));
    const decided = await tx
      .select({
        kind: aiSuggestions.kind,
        value: aiSuggestions.value,
        tagId: aiSuggestions.tagId,
        addedTagId: aiSuggestions.addedTagId,
        fieldId: aiSuggestions.fieldId,
      })
      .from(aiSuggestions)
      .where(ofDocument);
    // A title or description not asked for (its feature Off) has no value, so none is offered.
    const offered = valueKinds.flatMap((kind) => {
      const value = answer[kind];
      if (value === undefined) return [];
      return decided.some((row) => row.kind === kind && row.value === value)
        ? []
        : [{ kind, value }];
    });
    const decidedTags = decidedTagsIn(decided);
    const row = { documentId, versionId, versionNumber };
    const rows = [
      ...offered.map(({ kind, value }) => ({ ...row, kind, value })),
      ...answer.tags(decidedTags).map(({ tagId, name }, position) => ({
        ...row,
        kind: 'tag' as const,
        value: name,
        tagId,
        position,
      })),
      ...answer.fields
        .filter(({ fieldId }) => !decided.some((each) => each.fieldId === fieldId))
        .map(({ fieldId, value }) => ({ ...row, kind: 'field' as const, value, fieldId })),
    ];
    if (rows.length === 0) return;
    await tx.insert(aiSuggestions).values(rows);
  });
}

/**
 * The fields of `documentId` with a suggestion accepted or rejected on it, by id: never sent to
 * the AI again there.
 */
export async function decidedFieldIdsOf(
  ctx: HandlerContext,
  documentId: string,
): Promise<ReadonlySet<string>> {
  const rows = await ctx.db
    .select({ fieldId: aiSuggestions.fieldId })
    .from(aiSuggestions)
    .where(
      and(
        eq(aiSuggestions.documentId, documentId),
        eq(aiSuggestions.kind, 'field'),
        ne(aiSuggestions.state, 'suggested'),
      ),
    );
  return new Set(rows.flatMap(({ fieldId }) => (fieldId === null ? [] : [fieldId])));
}

/**
 * The run of `documentId`, if it has one, and its suggestions, oldest first, a title first, then a
 * description, then tags in the AI's order.
 */
export async function runAndSuggestionsOf(ctx: HandlerContext, documentId: string) {
  const run = await runRowOf(ctx, documentId);
  const rows = await ctx.db
    .select()
    .from(aiSuggestions)
    .where(eq(aiSuggestions.documentId, documentId))
    .orderBy(asc(aiSuggestions.createdAt));
  const order = (kind: SuggestionKind) => kinds.indexOf(kind);
  const suggestions = rows.toSorted(
    (a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() ||
      order(a.kind) - order(b.kind) ||
      (a.position ?? 0) - (b.position ?? 0),
  );
  return { run, suggestions };
}
