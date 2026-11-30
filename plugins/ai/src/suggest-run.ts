// One AI run's work on its version, as one try of a job item: the keyed per-document job's item
// (see `suggest-job.ts`) and each item of the "Suggest with AI" list action (see
// `suggest-listed-job.ts`) both do it, so a document keeps one AI run row. The try checks AI can
// still fetch the document, sending nothing when it can't (in the trash: the run is skipped;
// deleted for good: done quietly; hidden from plugins: the run fails at once), checks its version
// is still the document's current one, marks the run running and then reads the version's words
// (see `version-words.ts`), the organization's tags (see `suggested-tags.ts`) and its fields with
// the document's values (see `suggested-fields.ts`), asks the provider for a title, a description,
// tags and the values of the fields left to fill in within 25 seconds of its 30-second try (each
// only unless its feature is Off in the settings the run reads then: an Off feature's tags or
// fields are never read, and with all four Off the run ends done, asking nothing), checks its
// version again, matches the answer's tag names to the organization's tags and checks its field
// values by their fields' rules, fills in itself what is on Fill in automatically where it may (a
// title, a description, existing tags, empty fields; see `automatic-fill.ts`), and keeps the rest
// of the answer as the document's suggestions (each naming the version its run read). A run whose
// version is no longer current (ADR 0124) sends nothing when it hasn't sent yet, saves nothing,
// and ends quietly, done, leaving the row to the current version's run. A busy or briefly
// unreachable provider (or a failure reading the words) is tried again by the normal tries; a
// settings problem or one with this document fails the run at once with its reason, as does the
// last try. Neither the text nor the AI's answer is ever logged.
import { type HandlerContext, ItemFailed, refusalOf } from '@octabyte-io/paperstack-plugin-sdk';

import { providerFor } from './ai-provider.js';
import { fillAutomatically } from './automatic-fill.js';
import { inTrash } from './in-trash.js';
import {
  decidedFieldIdsOf,
  decidedTagsOf,
  decidedValuesOf,
  endLateRun,
  failRun,
  hasRun,
  keepFills,
  keepSuggestions,
  markRunning,
  markWaiting,
  type RunVersion,
  skipRun,
} from './ai-runs.js';
import { ProviderError, triesInAll } from './provider-error.js';
import { messageOf } from './run-reasons.js';
import { clearSettingsProblem, keepSettingsProblem } from './settings-problem.js';
import { allOff, asks, settingsOf } from './setup.js';
import { keptFieldValuesOf, organizationFieldsOf, sentFieldsOf } from './suggested-fields.js';
import { type DecidedTag, keptTagsOf, organizationTagsOf, sentTagsOf } from './suggested-tags.js';
import { askSuggestions } from './title-and-description.js';
import { wordsOf } from './version-words.js';

/** How long the provider may take to answer in one try, in milliseconds: 25 seconds, inside a try's 30. */
const askingTimeMs = 25_000;

/**
 * What a run reads: a version, and how the run started: by itself on the upload, or by "Suggest",
 * pressed by the user `startedBy` names (by id).
 */
export type RunInput = RunVersion &
  (
    { readonly startedHow: 'upload' } | { readonly startedHow: 'asked'; readonly startedBy: string }
  );

/** What the API answers to `asked`, or nothing when it answers `404`: gone, or out of AI's sight. */
async function unlessNotFound<T>(asked: Promise<T>): Promise<T | undefined> {
  try {
    return await asked;
  } catch (error) {
    if (refusalOf(error)?.status === 404) return undefined;
    throw error;
  }
}

/** Document `documentId` as the API answers it, or nothing when it is gone or AI can't see it. */
export const documentOrNothing = (ctx: HandlerContext, documentId: string) =>
  unlessNotFound(ctx.api.documents.get({ path: { id: documentId } }));

/**
 * Document `documentId` while version `versionId` is its current one; `notCurrent` once another
 * version is (ADR 0124); nothing when it is gone or AI can't see it.
 */
export async function currentVersionOf(
  ctx: HandlerContext,
  { documentId, versionId }: { readonly documentId: string; readonly versionId: string },
) {
  const document = await documentOrNothing(ctx, documentId);
  if (document === undefined) return undefined;
  return document.versionId === versionId ? document : 'notCurrent';
}

/**
 * Ends the run of `version` once AI can't fetch the document, having sent nothing: skipped when it
 * is in the trash (newest-trashed first, so it is soon found); done quietly when its rows are gone,
 * deleted for good; otherwise, hidden from plugins, failed at once.
 */
async function endOutOfSight(ctx: HandlerContext, version: RunVersion): Promise<void> {
  if (await inTrash(ctx.api, version.documentId)) {
    await skipRun(ctx, version);
    return;
  }
  if (!(await hasRun(ctx, version.documentId))) return;
  await failRun(ctx, version, 'hidden');
  throw new ItemFailed('The document was hidden from plugins');
}

/**
 * Whether a try that failed with `error` leaves the run for its next try: only a provider that is
 * busy or briefly away (or a failure of PaperStack's own) while the run has tries left.
 */
const triesAgain = (error: unknown, tries: number) =>
  (!(error instanceof ProviderError) || error.kind === 'tryAgainLater') && tries < triesInAll;

/**
 * Ends try number `tries` of the run of `input`, which failed with `error`: the run is left
 * `waiting` while trying again can help; otherwise it ends `failed` with its reason and the item
 * with `ItemFailed`, so it is never left waiting.
 */
async function failedTry(
  ctx: HandlerContext,
  input: RunInput,
  error: unknown,
  tries: number,
): Promise<never> {
  if (triesAgain(error, tries)) {
    await markWaiting(ctx, input);
    throw error;
  }
  // The run keeps only AI's own reason; the provider's words (the key out of sight) go only into
  // the failed item's error, after AI's own message, which PaperStack cuts to 500 characters.
  const settings = settingsOf(ctx);
  const reason = error instanceof ProviderError ? error.problem : 'failed';
  await failRun(ctx, input, reason, settings.model);
  if (error instanceof ProviderError && error.kind === 'fixSettings') {
    await keepSettingsProblem(ctx, error.problem, settings);
  }
  const message = messageOf(reason, settings.model);
  const providerText = error instanceof ProviderError ? error.providerText : undefined;
  throw new ItemFailed(providerText === undefined ? message : `${message} ${providerText}`);
}

/**
 * Asks the provider for the run of `input` and keeps its answer, as one try of its item, counted
 * on the run (see {@link failedTry} for a try that fails).
 */
export async function suggest(ctx: HandlerContext, input: RunInput): Promise<void> {
  const document = await currentVersionOf(ctx, input);
  // A newer version came before the run sent anything: its text never leaves for nothing.
  if (document === 'notCurrent') {
    await endLateRun(ctx, input);
    return;
  }
  if (document === undefined) {
    await endOutOfSight(ctx, input);
    return;
  }
  // Running before the words are read, so OCR's words handed in from now on mark it (ADR 0124).
  const tries = await markRunning(ctx, input);
  let words;
  try {
    words = await wordsOf(ctx, { ...document, ...input });
  } catch (error) {
    await failedTry(ctx, input, error, tries);
  }
  if (words === undefined) {
    await endOutOfSight(ctx, input);
    return;
  }
  // This run's settings, fresh: each feature asked for only unless it is Off.
  const settings = settingsOf(ctx);
  // All four features turned Off since the run started: nothing is asked, and nothing kept.
  if (allOff(settings)) {
    await endLateRun(ctx, input);
    return;
  }
  const provider = providerFor(settings);
  try {
    // The organization's tags, fresh: their names are sent, and the answer's are matched to them.
    // With Tags Off none is read, so none can be sent.
    const tags = asks(settings, 'tags') ? await organizationTagsOf(ctx) : [];
    const onDocument = new Set(document.tags.map(({ id }) => id));
    // The organization's fields, fresh, and the document's values as AI reads it now.
    const fields = asks(settings, 'fields')
      ? sentFieldsOf(
          await organizationFieldsOf(ctx),
          new Set(document.values.map(({ fieldId }) => fieldId)),
          await decidedFieldIdsOf(ctx, input.documentId),
        )
      : [];
    const answer = await askSuggestions(provider, {
      sent: words.sent,
      asked: {
        title: asks(settings, 'title'),
        description: asks(settings, 'description'),
        tags: asks(settings, 'tags')
          ? { ...sentTagsOf(tags, onDocument), newTags: settings.newTags }
          : undefined,
        fields,
      },
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(askingTimeMs)]),
    });
    // The provider answered: whatever settings problem came before is fixed.
    await clearSettingsProblem(ctx);
    // A newer version came while the provider answered: suggestions from two files never mix. A
    // document AI can no longer fetch counts as still current, so its answer is kept as before.
    if ((await currentVersionOf(ctx, input)) === 'notCurrent') {
      await endLateRun(ctx, input);
      return;
    }
    const tagName = new Map(tags.map(({ id, name }) => [id, name]));
    /** The answer's tags AI keeps, `decided` on the document before, each by id and name. */
    const namedTagsOf = (decided: readonly DecidedTag[]): DecidedTag[] =>
      keptTagsOf(answer.tags, tags, onDocument, decided, settings.newTags).flatMap(
        (tag): DecidedTag[] => {
          if (tag.kind === 'new') return [{ tagId: null, name: tag.name }];
          const name = tagName.get(tag.tagId);
          return name === undefined ? [] : [{ tagId: tag.tagId, name }];
        },
      );
    const keptFields = keptFieldValuesOf(answer.fields, fields);
    // The decisions on the document as the answer came back: what was decided is never filled.
    const decidedFields = await decidedFieldIdsOf(ctx, input.documentId);
    const existingTags = namedTagsOf(await decidedTagsOf(ctx, input.documentId)).flatMap(
      ({ tagId, name }) => (tagId === null ? [] : [{ tagId, name }]),
    );
    // What is on Fill in automatically is written now, where the rules allow.
    const filled = await fillAutomatically(ctx, {
      ...input,
      answer,
      tags: existingTags,
      fields: keptFields.filter(({ fieldId }) => !decidedFields.has(fieldId)),
      settings,
      decided: await decidedValuesOf(ctx, input.documentId),
      fetch: () => documentOrNothing(ctx, input.documentId),
    });
    if (filled.late) {
      await keepFills(ctx.db, input, filled.fills);
      await endLateRun(ctx, input);
      return;
    }
    // The tags filled are this answer's own: they keep their places among its first five.
    const filledTags = new Set(
      filled.fills.flatMap((fill) => (fill.kind === 'tag' ? [fill.tagId] : [])),
    );
    const isFilled = (tagId: string | null) => tagId !== null && filledTags.has(tagId);
    const kept = (decided: readonly DecidedTag[]) =>
      namedTagsOf(decided.filter(({ tagId }) => !isFilled(tagId))).filter(
        ({ tagId }) => !isFilled(tagId),
      );
    await keepSuggestions(ctx, input, {
      ...answer,
      tags: kept,
      fields: keptFields,
      fills: filled.fills,
    });
  } catch (error) {
    await failedTry(ctx, input, error, tries);
  }
}
