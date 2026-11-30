// Pressing a plugin command in the test environment, as a person clicks it on the plugin's page
// (ADR 0075): refused as the real api refuses it, in the same order and with the same problem (only
// the Owner and Admins may; the command must be listed; the plugin on, its required settings
// filled in; the command's last run not still live; the plugin under its cap of live runs), else a
// run of the command's job saved waiting with the command's fixed input, started by that person.
import { PaperStackError } from '@octabyte-io/paperstack-api-client';

import type { JsonValue } from '../plugin.js';
import { roleHolds } from '../roles.js';
import { Refusal } from './in-memory/refusal.js';
import type { Caller } from './in-memory/world.js';
import { tooManyRuns } from '../plugin.js';
import type { TestJobRun } from './job-runs.js';
import type { PluginUnderTest } from './plugin-under-test.js';

/** A person who may press a command. */
export type Presser = Extract<Caller, { kind: 'person' }>;

/** `refusal` as the real api-client throws it. */
export const thrown = (refusal: Refusal): PaperStackError =>
  new PaperStackError(
    refusal.problem,
    new Headers({ ...refusal.headers, 'content-type': 'application/problem+json' }),
  );

/** Starts command `key`'s run as `person` and answers its id; throws the api's refusal. */
function started(underTest: PluginUnderTest, person: Presser, key: string): string {
  const { displayName, commands = [] } = underTest.manifest;
  if (!roleHolds(person.role, 'plugins.manage')) {
    throw new Refusal('not_allowed', "Your role doesn't allow this.");
  }
  const command = commands.find((each) => each.key === key);
  if (!command) {
    throw new Refusal('plugin_command_not_found', `${displayName} has no command ${key}.`);
  }
  if (underTest.state === 'off') {
    throw new Refusal('plugin_off', `${displayName} is off. Turn it on to use its commands.`);
  }
  const needs = underTest.settingsNeeded;
  if (needs !== undefined) {
    throw new Refusal('plugin_needs_settings', needs, { settings: underTest.missingSettings });
  }
  const { jobRuns } = underTest;
  if (jobRuns.liveWithKey(command.key) !== undefined) {
    throw new Refusal('plugin_command_running', `${command.label} is running already.`);
  }
  return jobRuns.start(
    {
      job: command.job,
      input: (command.input ?? null) as JsonValue,
      key: command.key,
      startedHow: 'command',
      command: command.key,
      startedBy: person.user,
    },
    () => new Refusal('plugin_too_many_runs', tooManyRuns),
  );
}

/** Presses command `key` as `person`: the run it started, waiting; rejects with the api's refusal. */
export function pressCommand(
  underTest: PluginUnderTest,
  person: Presser,
  key: string,
): Promise<TestJobRun> {
  try {
    const id = started(underTest, person, key);
    const run = underTest.jobRuns.list().find((each) => each.id === id);
    if (!run) throw new Error('The command’s run was not saved');
    return Promise.resolve(run);
  } catch (error) {
    return Promise.reject(error instanceof Refusal ? thrown(error) : (error as Error));
  }
}
