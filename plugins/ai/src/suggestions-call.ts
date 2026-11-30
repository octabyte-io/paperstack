// AI's `suggestions` call, the "AI suggestions" section's state: a read call, open to everyone who
// may see the document (PaperStack checks that first). It answers whether AI is set up, the
// document's current title, description ("Now: …") and tags, its AI run and its AI suggestions,
// each decided one with who decided it, its tag suggestions apart (existing tags first, in their
// current name and colour looked up fresh, then new ones, each in the AI's order; a waiting one
// whose tag was deleted, or that the document already carries, left out; an accepted new tag as
// the tag added), its field value suggestions apart (see `field-suggestions.ts`), and whether the
// current version, with no run of its own, has no words yet (worked out live from its words, see
// `version-words.ts`), whether its done run had newer words read since (for "Suggest again", ADR
// 0124), how the run started and who asked for it (they themselves, or by name), and whether all
// four features are Off, and the values AI filled in itself (see `filledLineOf`), as small
// plain JSON: never the key, the address or the document's text. A waiting suggestion the
// document already holds counts as used as it answers, a zone-less moment compared in the time
// zone the section sends of the person looking.
import {
  type CallFacts,
  type HandlerContext,
  type JsonValue,
} from '@octabyte-io/paperstack-plugin-sdk';

import { hasNewerWords, runAndSuggestionsOf } from './ai-runs.js';
import type { FetchedDocument } from './automatic-fill.js';
import { documentIdOf, lookerZoneOf } from './call-input.js';
import { fieldSuggestionsOf, holdsWritten, optionsOf, stillThere } from './field-suggestions.js';
import { type ApiField, organizationFieldsOf } from './suggested-fields.js';
import { type ListedTag, organizationTagsOf } from './suggested-tags.js';
import { allOff, missingOf, providerNames, settingsOf } from './setup.js';
import { countUsed, type SuggestionRow, tagIdOf } from './suggestion-decisions.js';
import { hasRealWords, wordsOf, type WordsVersion } from './version-words.js';

/**
 * How long after an upload or a new version its run may not be written yet: it starts once
 * PaperStack has read the file's words, a moment later, so the section checks again meanwhile.
 */
const justAddedMs = 60_000;

/** Who decided a suggestion, as the person asking is told: they themselves, or by name. */
const decidedByOf = (
  {
    state,
    decidedBy,
    decidedByName,
  }: { state: string; decidedBy: string | null; decidedByName: string | null },
  asking: CallFacts['person'],
) =>
  state === 'suggested' || decidedBy === null
    ? null
    : { you: decidedBy === asking.id, name: decidedByName };

/** What the person asking is told of a suggestion, whatever its kind. */
const decidedOf = (row: SuggestionRow, asking: CallFacts['person']) => ({
  id: row.id,
  state: row.state,
  /** The version whose run made it: "Made from version N" once another one is current. */
  versionNumber: row.versionNumber,
  decidedAt: row.decidedAt?.toISOString() ?? null,
  decidedBy: decidedByOf(row, asking),
});

/** The organization's tags, by id. */
type Tags = ReadonlyMap<string, ListedTag>;

/** Whether `row` is an Automatic fill (filled, or undone since), not a suggestion. */
const isFill = (row: SuggestionRow) => row.state === 'filled' || row.state === 'undone';

/**
 * The tag suggestions of `rows` as the section shows them, existing tags first, then new ones,
 * each in the AI's order: in its tag's current name and colour, looked up fresh. A waiting one
 * whose tag was deleted, or counted as used as the document carries it, is left out; a decided
 * one whose tag was deleted since keeps the name it had, uncoloured.
 */
function tagSuggestionsOf(tags: Tags, rows: readonly SuggestionRow[], asking: CallFacts['person']) {
  const tagRows = rows.filter(
    (row) =>
      row.kind === 'tag' && !isFill(row) && !(row.state === 'accepted' && row.decidedBy === null),
  );
  const shown = tagRows.flatMap((row) => {
    const tagId = tagIdOf(row);
    const tag = tagId === null ? undefined : tags.get(tagId);
    if (row.state === 'suggested' && row.tagId !== null && tag === undefined) return [];
    return [
      {
        ...decidedOf(row, asking),
        tagId: tag?.id ?? null,
        name: tag?.name ?? row.value,
        color: tag?.color ?? null,
        new: row.tagId === null,
      },
    ];
  });
  return shown.toSorted((a, b) => Number(a.new) - Number(b.new));
}

/**
 * What every filled line tells of its `row` to `asking`: once undone, who undid it and when, and
 * never changed since; otherwise whether it was changed since (`changed`: the document no longer
 * holds the value written), worked out as it answers, never stored. Who changed it is never told:
 * the document's last change may be another value's, even AI's own, and only the audit log knows.
 */
const fillOf = (row: SuggestionRow, changed: boolean, asking: CallFacts['person']) => ({
  ...decidedOf(row, asking),
  filledAt: row.filledAt?.toISOString() ?? null,
  changedSince: row.state !== 'undone' && changed,
});

/**
 * The filled line of `row`, a value AI filled in itself, as the section shows it: a title or
 * description with the value written and for a title the one it replaced ("Was: …"); a tag in
 * its current name and colour (the name it had, uncoloured, once deleted), changed since once off
 * the document; a field's value with the field's current name, type and options, changed since
 * once the document's value differs, left out once the field (or the option written) is gone.
 */
function filledLineOf(
  row: SuggestionRow,
  document: FetchedDocument,
  { tags, fields }: { tags: Tags; fields: readonly ApiField[] },
  asking: CallFacts['person'],
): JsonValue[] {
  if (row.kind === 'title' || row.kind === 'description') {
    return [
      {
        ...fillOf(row, document[row.kind] !== row.value, asking),
        kind: row.kind,
        value: row.value,
        was: row.kind === 'title' ? row.previousValue : null,
      },
    ];
  }
  if (row.kind === 'tag') {
    const tag = row.tagId === null ? undefined : tags.get(row.tagId);
    const onDocument = document.tags.some(({ id }) => id === row.tagId);
    return [
      {
        ...fillOf(row, !onDocument, asking),
        kind: row.kind,
        value: tag?.name ?? row.value,
        was: null,
        tagId: row.tagId,
        color: tag?.color ?? null,
      },
    ];
  }
  const field = fields.find(({ id }) => id === row.fieldId);
  const value = field === undefined ? undefined : stillThere(field, row.value);
  if (field === undefined || value === undefined) return [];
  const now = document.values.find(({ fieldId }) => fieldId === field.id)?.value;
  return [
    {
      ...fillOf(row, !holdsWritten(field.type, row.value, now), asking),
      kind: row.kind,
      value,
      was: null,
      fieldId: field.id,
      name: field.name,
      type: field.type,
      ...optionsOf(field),
    },
  ];
}

/**
 * The Automatic fills of `rows`, filled or undone since, as the section shows them to `asking` (see
 * `automatic-fill.ts`), a title first,
 * then a description, then tags and fields each in the order AI wrote them: see `filledLineOf`.
 */
const filledOf = (
  rows: readonly SuggestionRow[],
  document: FetchedDocument,
  organization: { tags: Tags; fields: readonly ApiField[] },
  asking: CallFacts['person'],
) => rows.flatMap((row) => (isFill(row) ? filledLineOf(row, document, organization, asking) : []));

/**
 * Whether `version` has no real words yet, though core is done reading its file text (read empty
 * or failed) or never reads its type, as a picture: AI starts by itself once OCR reads it.
 */
async function waitsOnOcr(ctx: HandlerContext, version: WordsVersion): Promise<boolean> {
  const words = await wordsOf(ctx, version);
  return words !== undefined && words.fileText !== 'notReadYet' && !hasRealWords(words);
}

/**
 * The `suggestions` answer for document `documentId`, to `asking`, looking from `timeZone` (a
 * zone-less moment is compared in it; never counted as used when it is unknown).
 */
export async function suggestionsOf(
  ctx: HandlerContext,
  documentId: string,
  asking: CallFacts['person'],
  timeZone: string | undefined,
): Promise<JsonValue> {
  const settings = settingsOf(ctx);
  const document = await ctx.api.documents.get({ path: { id: documentId } });
  const { run, suggestions: kept } = await runAndSuggestionsOf(ctx, documentId);
  const fields = kept.some(({ kind }) => kind === 'field') ? await organizationFieldsOf(ctx) : [];
  // The organization's tags, fresh, for the current name and colour of each tag row.
  const tags: Tags = new Map(
    kept.some(({ kind }) => kind === 'tag')
      ? (await organizationTagsOf(ctx)).map((tag) => [tag.id, tag])
      : [],
  );
  const suggestions = await countUsed(ctx, kept, { ...document, fields }, timeZone);
  const setUp = missingOf(settings) === null;
  // With all four features Off nothing starts, by itself or on a press: the section says so.
  const off = allOff(settings);
  const current = run !== undefined && run.versionId === document.versionId;
  // A new version is added as the document's latest change, so it shows when that was.
  const added = document.versionNumber === 1 ? document.createdAt : document.updatedAt;
  const justAdded =
    setUp &&
    !off &&
    settings.autoSuggest &&
    !current &&
    Date.now() - Date.parse(added) < justAddedMs;
  const noWordsYet =
    setUp && !off && !current && (await waitsOnOcr(ctx, { ...document, documentId }));
  return {
    setUp,
    /** Whether all four features are Off: AI does nothing, and "Suggest with AI" isn't offered. */
    allOff: off,
    /** Who answers, as the section's footer names it: the Provider setting's option. */
    provider: providerNames[settings.provider],
    versionNumber: document.versionNumber,
    /** Whether a run may still start by itself on a new upload or version: the section checks on. */
    justAdded,
    /** Whether the current version has no run and no words yet: the section waits on OCR. */
    noWordsYet,
    /** Whether the current version's run is done and its version has had newer words since. */
    newerWords: hasNewerWords(run, document.versionId),
    /** The document's current values: its title and description, and the tags it carries. */
    now: {
      title: document.title,
      description: document.description,
      tagIds: document.tags.map(({ id }) => id),
    },
    run:
      run === undefined
        ? null
        : {
            state: run.state,
            reason: run.reason,
            /** The model asked, for a run that failed as it wasn't found; otherwise `null`. */
            model: run.model,
            versionNumber: run.versionNumber,
            /** How it started: by itself on the upload, or "Suggest" pressed by `askedBy`. */
            startedHow: run.startedHow,
            askedBy:
              run.startedBy === null
                ? null
                : { you: run.startedBy === asking.id, name: run.startedByName },
            startedAt: run.startedAt.toISOString(),
            finishedAt: run.finishedAt?.toISOString() ?? null,
          },
    suggestions: suggestions
      .filter((row) => (row.kind === 'title' || row.kind === 'description') && !isFill(row))
      .map((row) => ({
        ...decidedOf(row, asking),
        kind: row.kind,
        value: row.value,
        edited: row.edited,
      })),
    /** The values AI filled in itself, for the "Filled in automatically" card. */
    filled: filledOf(suggestions, document, { tags, fields }, asking),
    tags: tagSuggestionsOf(tags, suggestions, asking),
    fields: fieldSuggestionsOf(fields, suggestions, document.values, (row) =>
      decidedOf(row, asking),
    ),
  };
}

/** AI's `suggestions` call, from its "AI suggestions" section. */
export const suggestionsCall = async (call: CallFacts, ctx: HandlerContext) =>
  suggestionsOf(ctx, documentIdOf(call), call.person, lookerZoneOf(call.input));
