// Starting a plugin list action in the test environment, as a person picks it in the documents
// list's selection bar (ADR 0110, ADR 0111): refused as the real api refuses it, in the same order
// and with the same problem (at most 1,000 documents, each once; the plugin on and its required
// settings filled in; the action listed; the person's role holding its `needs`; the plugin under
// its cap of live runs; every document in use, reached by the person at the level `needs` implies
// and seen by the plugin, else nothing starts), else one run of the action's job saved waiting,
// its job items exactly the selected ids, its input `{}`, started by that person. Every start is a
// new run.
import { listActionLimits } from '@paperstack/limits';

import { levelOfNeeds } from '../manifest/plugin-ui.js';
import { roleHolds } from '../roles.js';
import { Refusal, validationFailed } from './in-memory/refusal.js';
import { documentNotFound, seenDocument } from './in-memory/seen.js';
import { reaches, sightOf } from './in-memory/sight.js';
import { type Presser, thrown } from './command-presses.js';
import { tooManyRuns } from '../plugin.js';
import type { TestJobRun } from './job-runs.js';
import type { PluginUnderTest } from './plugin-under-test.js';

/**
 * `400 validation_failed` unless `documentIds` names 1 to 1,000 documents, each once, as the
 * api's input check words it.
 */
function checkSelection(documentIds: readonly string[]): void {
  const { mostDocuments } = listActionLimits;
  const problem =
    documentIds.length === 0
      ? 'Must name at least one document.'
      : documentIds.length > mostDocuments
        ? `Must name at most ${mostDocuments.toLocaleString('en-US')} documents.`
        : new Set(documentIds).size === documentIds.length
          ? undefined
          : 'Must name each document once.';
  if (problem !== undefined) throw validationFailed([{ field: 'documentIds', message: problem }]);
}

/** Starts list action `key`'s run as `person` on `documentIds` and answers its id. */
function started(
  underTest: PluginUnderTest,
  person: Presser,
  key: string,
  documentIds: readonly string[],
): string {
  checkSelection(documentIds);
  const { displayName, ui } = underTest.manifest;
  if (underTest.state === 'off') {
    throw new Refusal('plugin_off', `${displayName} is off right now.`);
  }
  const needs = underTest.settingsNeeded;
  if (needs !== undefined) {
    throw new Refusal('plugin_needs_settings', needs, { settings: underTest.missingSettings });
  }
  const action = ui?.listActions?.find((each) => each.key === key);
  if (!action) {
    throw new Refusal('plugin_list_action_not_found', `${displayName} has no list action ${key}.`);
  }
  if (!roleHolds(person.role, action.needs)) {
    throw new Refusal('not_allowed', "Your role doesn't allow this.");
  }
  return underTest.jobRuns.start(
    {
      job: action.job,
      input: {},
      key: null,
      startedHow: 'list_action',
      startedBy: person.user,
      items: documentIds,
    },
    () => new Refusal('plugin_too_many_runs', tooManyRuns),
    () => {
      checkDocuments(underTest, person, documentIds, levelOfNeeds(action.needs));
    },
  );
}

/**
 * `404 document_not_found`, as for a missing one, unless every one of `documentIds` is a document
 * in use that `person` reaches at `level` and the plugin sees.
 */
function checkDocuments(
  underTest: PluginUnderTest,
  person: Presser,
  documentIds: readonly string[],
  level: ReturnType<typeof levelOfNeeds>,
): void {
  const { world } = underTest;
  const sight = sightOf(world, person);
  const plugin = sightOf(world, underTest.caller);
  for (const id of documentIds) {
    const document = seenDocument(world, sight, id);
    const has = document && sight.levelOn(document);
    if (!document || has === undefined || !reaches(has, level)) throw documentNotFound();
    if (plugin.levelOn(document) === undefined) throw documentNotFound();
  }
}

/**
 * Starts list action `key` as `person` on `documentIds`: the run it started, waiting; rejects with
 * the api's refusal, starting nothing.
 */
export function startListAction(
  underTest: PluginUnderTest,
  person: Presser,
  key: string,
  documentIds: readonly string[],
): Promise<TestJobRun> {
  try {
    const id = started(underTest, person, key, documentIds);
    const run = underTest.jobRuns.list().find((each) => each.id === id);
    if (!run) throw new Error('The list action’s run was not saved');
    return Promise.resolve(run);
  } catch (error) {
    return Promise.reject(error instanceof Refusal ? thrown(error) : (error as Error));
  }
}
