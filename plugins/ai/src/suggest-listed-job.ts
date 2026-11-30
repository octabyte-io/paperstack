// The "Suggest with AI" job, which AI's list action of that name starts on the documents a person
// selects in the documents list (ADR 0110): PaperStack refuses the start unless that person may
// edit every one of them and AI sees it (a hidden one answers as unknown), and its items are their
// ids. Each item does the AI run's work itself, as "Suggest with AI" on that document would (see
// `suggest-run.ts`), so a document keeps one AI run row and one "already working" check, and the
// run is asked by the person who started the list action. It checks, as it starts: a document in
// the trash sends nothing, its run (when it has one) ending skipped as the person's, and the item
// ends quietly; one AI is already working on ends quietly, with no second request; with all four
// features Off, AI not set up, or no words to work from (the checks "Suggest" makes, see
// `preflight`), the item fails at once with its plain message and no request, saving nothing on
// the document; so it does with the organization's last request refused for its key or credit
// under settings unchanged since (asking again would fail the same way), the refused key or credit
// kept on the document's run so its section says so too. A later try of the same item, which the
// run row names, carries on with its run. At most two requests go at once, by the plugin queue's
// cap.
import {
  ItemFailed,
  type JobContext,
  type PluginJobCode,
} from '@octabyte-io/paperstack-plugin-sdk';

import {
  askRunRow,
  type Asker,
  failRun,
  isWorking,
  runRowOf,
  type RunVersion,
  skipRun,
} from './ai-runs.js';
import { inTrash } from './in-trash.js';
import { messageOf } from './run-reasons.js';
import { currentSettingsProblemOf } from './settings-problem.js';
import { settingsOf } from './setup.js';
import { preflight, refusals } from './suggest-call.js';
import { documentOrNothing, type RunInput, suggest } from './suggest-run.js';

/** The settings problems a list item skips its request for, while the settings are unchanged. */
const keyOrCredit = new Set(['keyRefused', 'outOfCredit']);

/** What a run of `version`, asked by the user `startedBy`, reads. */
const askedInput = (
  { documentId, versionId, versionNumber }: RunVersion,
  startedBy: string,
): RunInput => ({ documentId, versionId, versionNumber, startedHow: 'asked', startedBy });

/**
 * Fails the item at once, with its message and no request, while the organization's last request
 * was refused for its key or credit under the settings as they are; writes the run of `version`
 * failed so, asked by `by`.
 */
async function failOnKeyOrCredit(ctx: JobContext, version: RunVersion, by: Asker): Promise<void> {
  const settings = settingsOf(ctx);
  const problem = (await currentSettingsProblemOf(ctx, settings))?.problem;
  if (problem === undefined || !keyOrCredit.has(problem)) return;
  if (await askRunRow(ctx, version, by, ctx.run.id)) await failRun(ctx, version, problem);
  throw new ItemFailed(messageOf(problem, settings.model));
}

/**
 * Ends the item of document `documentId`, which AI can't fetch: in the trash, its run (`version`,
 * none when it has no run) ends skipped as asked by `by`, unless AI is already working on it (that
 * run's own job skips it); otherwise it fails as unknown.
 */
async function endOutOfSight(
  ctx: JobContext,
  documentId: string,
  version: RunVersion | undefined,
  by: Asker,
): Promise<void> {
  if (!(await inTrash(ctx.api, documentId))) throw new ItemFailed(refusals.unknown);
  if (version !== undefined && (await askRunRow(ctx, version, by, ctx.run.id))) {
    await skipRun(ctx, version);
  }
}

/** The item of document `documentId`, under the rules above. */
async function suggestListed(ctx: JobContext, documentId: string): Promise<void> {
  const by = ctx.run.startedBy;
  if (by === null) throw new ItemFailed('The run was started without the person who asked');
  const run = await runRowOf(ctx, documentId);
  // A later try of this same item: the run is its own, so it carries on with it.
  if (run !== undefined && isWorking(run) && run.listRunId === ctx.run.id) {
    await suggest(ctx, askedInput(run, by.id));
    return;
  }
  const document = await documentOrNothing(ctx, documentId);
  if (document === undefined) {
    await endOutOfSight(ctx, documentId, run, by);
    return;
  }
  if (isWorking(run)) return;
  const { versionId, versionNumber } = document;
  const version: RunVersion = { documentId, versionId, versionNumber };
  const refusal = await preflight(ctx, { ...document, documentId });
  if (refusal === 'unknown') {
    await endOutOfSight(ctx, documentId, version, by);
    return;
  }
  if (refusal !== undefined) throw new ItemFailed(refusals[refusal]);
  await failOnKeyOrCredit(ctx, version, by);
  // A press or a new upload at the same moment may have written the run first: it does the work.
  if (!(await askRunRow(ctx, version, by, ctx.run.id))) return;
  await suggest(ctx, askedInput(version, by.id));
}

/** The "Suggest with AI" job: one item per selected document, its id. */
export const suggestListedJob: PluginJobCode = {
  run: (item, _input, ctx) => suggestListed(ctx, item),
};
