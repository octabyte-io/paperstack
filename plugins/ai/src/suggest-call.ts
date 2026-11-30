// AI's `suggest` call: "Suggest with AI" in its section, "Suggest again" once the document has
// had a run. A change call, so PaperStack lets only people who may edit the document run it
// (anyone else is refused, and a document they can't see answers as unknown), and records "ran
// Suggest" in the audit log as for every plugin call. It works whatever "Use AI on new uploads" is. It checks, in
// order, each with its plain sentence: the document isn't in the trash (nor out of AI's sight
// meanwhile, answered as unknown); no run is waiting or running (suggestions the document already
// has never block it: the new answer replaces the waiting ones as it arrives, and a decided value
// is never offered again, ADR 0124); then, as the list action's items do too (see `preflight`),
// not all four features are Off; AI is set up; and the current version's file text or OCR's
// plugin text has real words (see `version-words.ts`), "still reading" while neither has and core
// hasn't read the file text yet, "no words" otherwise. Then it writes the run `waiting`, started
// by the user (named, for the card's "asked by"), and starts the same job as an upload does on
// the document's current version, keyed by that version's id (a waiting or running run with the
// same key is reused; one that finished is not, so a new one starts), which clears the newer
// words mark, and answers the section's new state.
import {
  type CallFacts,
  GiveUp,
  type HandlerContext,
  type JsonValue,
  tooManyRuns,
} from '@octabyte-io/paperstack-plugin-sdk';

import {
  askRunRow,
  isWorking,
  putRunBack,
  runAndSuggestionsOf,
  type RunVersion,
} from './ai-runs.js';
import { documentIdOf, lookerZoneOf } from './call-input.js';
import { inTrash } from './in-trash.js';
import { noWordsLine } from './run-reasons.js';
import { allOff, allOffLine, missingOf, notSetUpLine, settingsOf } from './setup.js';
import { job } from './suggest-job.js';
import { documentOrNothing, type RunInput } from './suggest-run.js';
import { suggestionsOf } from './suggestions-call.js';
import { hasRealWords, wordsOf, type WordsVersion } from './version-words.js';

/** Each check's plain sentence, as the user reads it: also a list action item's error. */
export const refusals = {
  inTrash: 'This document is in the trash. Restore it to ask for suggestions.',
  unknown: 'This document does not exist or you cannot see it.',
  allOff: allOffLine,
  notSetUp: notSetUpLine,
  working: 'AI is already working on this document.',
  noWords: noWordsLine,
  stillReading: 'PaperStack is still reading this file’s words. Try again in a moment.',
  tooMany: 'Too many runs waiting, try again later.',
} as const;

/** Why asking for `version` now can't help, before anything is written: one of `refusals`. */
type Unaskable = 'allOff' | 'notSetUp' | 'unknown' | 'stillReading' | 'noWords';

/**
 * The checks "Suggest" and each list action item make before asking for `version`, in order: not
 * all four features Off, AI set up, and real words to send (`unknown` once AI can't fetch them);
 * answers the first that fails, or nothing when the version may be asked for.
 */
export async function preflight(
  ctx: HandlerContext,
  version: WordsVersion,
): Promise<Unaskable | undefined> {
  const settings = settingsOf(ctx);
  if (allOff(settings)) return 'allOff';
  if (missingOf(settings) !== null) return 'notSetUp';
  const words = await wordsOf(ctx, version);
  if (words === undefined) return 'unknown';
  if (hasRealWords(words)) return undefined;
  return words.fileText === 'notReadYet' ? 'stillReading' : 'noWords';
}

/** "Suggest" on document `documentId`, pressed by `user` in `timeZone`. */
async function suggestOn(
  ctx: HandlerContext,
  documentId: string,
  user: CallFacts['person'],
  timeZone: string | undefined,
): Promise<JsonValue> {
  // A document the call reaches but AI can't fetch went to the trash or out of AI's sight meanwhile.
  const document = await documentOrNothing(ctx, documentId);
  if (document === undefined) {
    throw new GiveUp((await inTrash(ctx.api, documentId)) ? refusals.inTrash : refusals.unknown);
  }
  const { run } = await runAndSuggestionsOf(ctx, documentId);
  if (isWorking(run)) throw new GiveUp(refusals.working);
  const refusal = await preflight(ctx, { ...document, documentId });
  if (refusal !== undefined) throw new GiveUp(refusals[refusal]);
  const { versionId, versionNumber } = document;
  const version: RunVersion = { documentId, versionId, versionNumber };
  // A press at the same moment may have written the run first: its run is the one shown.
  if (await askRunRow(ctx, version, user)) {
    const input: RunInput = { ...version, startedHow: 'asked', startedBy: user.id };
    try {
      await ctx.jobs.start(job, { ...input }, { key: versionId });
    } catch (error) {
      await putRunBack(ctx, documentId, run);
      if (error instanceof Error && error.message === tooManyRuns) {
        throw new GiveUp(refusals.tooMany);
      }
      throw error;
    }
  }
  return suggestionsOf(ctx, documentId, user, timeZone);
}

/** AI's `suggest` call, from its "AI suggestions" section. */
export const suggestCall = async (call: CallFacts, ctx: HandlerContext) =>
  suggestOn(ctx, documentIdOf(call), call.person, lookerZoneOf(call.input));
