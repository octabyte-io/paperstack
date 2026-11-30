// The "Suggest title, description and tags" job, and what starts it on each new current version
// (a new upload, a new version or a restore, ADR 0124): the first real words that version has (ADR
// 0122), never waiting for OCR to finish. Core sends `version.text_read` once it has read a
// version's file text or given up on it (ADR 0121), and `version.text_saved` when a plugin hands
// in its plugin text for a version; only OCR's counts. AI starts a run only when all hold: the
// version is the document's current one (the version id the document answers is the event's),
// "Use AI on new uploads" is on, at least one feature isn't Off, AI is set up, that version has no
// AI run yet (the document's one run row is another version's, or there is none), and the file
// text or OCR's plugin text has real words (not only whitespace). OCR's words wait while core is
// still reading a type it reads, as `version.text_read` will come; a type core never reads, such
// as a picture, starts on them at once. Otherwise it does nothing, saving no row, and waits for the
// next signal. "Suggest" starts the same job on any document's current version (see
// `suggest-call.ts`). A run has one item, keyed by the version's id (a waiting or running run with
// that key is reused), which does the run's work (see `suggest-run.ts`). OCR's words for the
// current version handed in once its run is running never start it again (ADR 0124): they mark
// the run as having newer words, whatever "Use AI on new uploads" is, and the section offers
// "Suggest again". The key never goes into the run's input.
import {
  type HandlerContext,
  ItemFailed,
  type PluginJobCode,
  type JsonValue,
  type PaperStackEvent,
} from '@octabyte-io/paperstack-plugin-sdk';

import { markNewerWords, type RunVersion, startRunRow } from './ai-runs.js';
import { allOff, missingOf, settingsOf } from './setup.js';
import { currentVersionOf, type RunInput, suggest } from './suggest-run.js';
import { hasRealWords, ocrPluginName, wordsOf } from './version-words.js';

/** The job's key, as the manifest lists it. */
export const job = 'suggest';

/** Which signal of new words came: core read the file text, or OCR handed in its plugin text. */
type WordsSignal = 'fileText' | 'ocrPluginText';

/**
 * Starts a run on version `versionId` of document `documentId` as `signal` came, under the rules
 * above, writing it `waiting` first, so a later signal for the document finds its run there.
 */
async function startOnWords(
  ctx: HandlerContext,
  documentId: string,
  versionId: string,
  signal: WordsSignal,
): Promise<void> {
  const settings = settingsOf(ctx);
  if (!settings.autoSuggest || missingOf(settings) !== null || allOff(settings)) return;
  const document = await currentVersionOf(ctx, { documentId, versionId });
  // Only the current version: otherwise a newer one came meanwhile, which gets its own run.
  if (document === undefined || document === 'notCurrent') return;
  const words = await wordsOf(ctx, { ...document, documentId });
  if (words === undefined) return;
  // OCR's words wait while core is still reading a file it reads: `version.text_read` will come.
  if (signal === 'ocrPluginText' && words.fileText === 'notReadYet') return;
  if (!hasRealWords(words)) return;
  const version: RunVersion = { documentId, versionId, versionNumber: document.versionNumber };
  if (!(await startRunRow(ctx, version, 'upload'))) return;
  const input: RunInput = { ...version, startedHow: 'upload' };
  await ctx.jobs.start(job, { ...input }, { key: versionId });
}

/**
 * Marks the run of version `versionId` of document `documentId` as having newer words while that
 * version is still the current one and its run already read its words (see `markNewerWords`):
 * whatever "Use AI on new uploads" is, as nothing runs again by itself (ADR 0124).
 */
async function markOnCurrent(ctx: HandlerContext, documentId: string, versionId: string) {
  const document = await currentVersionOf(ctx, { documentId, versionId });
  if (document === undefined || document === 'notCurrent') return;
  await markNewerWords(ctx, { documentId, versionId, versionNumber: document.versionNumber });
}

/** On `version.text_read`: core read (or gave up reading) a version's file text. */
export const startOnTextRead = (
  event: PaperStackEvent<'version.text_read', 1>,
  ctx: HandlerContext,
) => startOnWords(ctx, event.subject.id, event.data.versionId, 'fileText');

/** On `version.text_saved`: a plugin handed in text for a version; only OCR's counts. */
export async function startOnTextSaved(
  event: PaperStackEvent<'version.text_saved', 1>,
  ctx: HandlerContext,
): Promise<void> {
  if (event.data.plugin !== ocrPluginName) return;
  const documentId = event.subject.id;
  const { versionId } = event.data;
  await markOnCurrent(ctx, documentId, versionId);
  await startOnWords(ctx, documentId, versionId, 'ocrPluginText');
}

function inputOf(input: JsonValue): RunInput {
  const { documentId, versionId, versionNumber, startedHow, startedBy } = (input ?? {}) as Partial<
    Record<string, unknown>
  >;
  if (
    typeof documentId !== 'string' ||
    typeof versionId !== 'string' ||
    typeof versionNumber !== 'number'
  ) {
    throw new ItemFailed('The run was started without the version to read');
  }
  const version = { documentId, versionId, versionNumber };
  if (startedHow === 'upload') return { ...version, startedHow };
  if (startedHow === 'asked' && typeof startedBy === 'string') {
    return { ...version, startedHow, startedBy };
  }
  throw new ItemFailed('The run was started without saying how');
}

/** The "Suggest title, description and tags" job: one item per run, its key the version's id. */
export const suggestJob: PluginJobCode = {
  async run(_item, input, ctx) {
    await suggest(ctx, inputOf(input));
  },
};
