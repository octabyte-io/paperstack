// The plugin jobs and plugin commands a manifest may list (`jobs` and `commands`), as Zod schemas:
// the manifest check reads the lists with them, and the published JSON Schema is made from them, so
// an editor and PaperStack agree on what the lists may hold. Commands are never stored: the buttons
// always follow the manifest as it is now.
import { z } from 'zod';

import {
  entryAt,
  entryName,
  key,
  keyedList,
  listProblems,
  mustBe,
  textOf,
} from './list-entries.js';

/** At most this many jobs, and commands, in one plugin. */
const mostJobs = 20;
const mostCommands = 10;

/** A command's fixed input, as JSON, may be at most this many bytes, as any job input. */
const mostInputBytes = 64 * 1024;

export const jobSchema = z.strictObject({
  key: key('job'),
  label: textOf('label', 80).describe(
    'What the plugin’s page calls the job, at most 80 characters.',
  ),
});

/** One plugin job as a manifest lists it. */
export interface PluginJob {
  /** The key its code is given under in definePlugin({ jobs }). */
  key: string;
  /** What the plugin's page calls the job, at most 80 characters. */
  label: string;
}

const descriptionMessage = 'one line of 1 to 200 characters';

export const commandSchema = z.strictObject({
  key: key('command'),
  label: textOf('label', 40).describe('The button’s words, at most 40 characters.'),
  description: textOf('description', 200, descriptionMessage)
    .regex(/^[^\r\n]*$/u, { error: `"description" must be ${descriptionMessage}` })
    .describe('One line under the button saying what it does, at most 200 characters.'),
  job: z
    .string({ error: mustBe('job', 'text') })
    .describe('The key of the plugin’s job the button starts.'),
  input: z
    .unknown()
    .refine((input) => new TextEncoder().encode(JSON.stringify(input)).length <= mostInputBytes, {
      error: '"input" must be at most 64 KB as JSON',
    })
    .describe('The fixed JSON input the job gets, at most 64 KB; null when left out.')
    .optional(),
  confirm: textOf('confirm', 300)
    .describe(
      'The question an “are you sure?” dialog asks before the job starts; none when left out.',
    )
    .optional(),
});

/** One plugin command as a manifest lists it. */
export interface PluginCommand {
  key: string;
  /** The button's words, at most 40 characters. */
  label: string;
  /** One line under the button saying what it does, at most 200 characters. */
  description: string;
  /** The key of the plugin's job the button starts. */
  job: string;
  /** The fixed JSON input the job gets, at most 64 KB. */
  input?: unknown;
  /** The question an "are you sure?" dialog asks before the job starts; none when left out. */
  confirm?: string | undefined;
}

export const pluginJobsSchema = keyedList(jobSchema, 'job', mostJobs).describe(
  'The background work the plugin offers, each given its code in definePlugin({ jobs }).',
);

export const pluginCommandsSchema = keyedList(commandSchema, 'command', mostCommands).describe(
  'The buttons on the plugin’s page that start one of its jobs, in the order shown.',
);

/** The problems with a jobs list, each naming its job; none when the list is good. */
export const jobsProblems = (list: unknown): string[] =>
  listProblems(pluginJobsSchema, 'Job', list);

/** The problems with a commands list, each naming its command; none when the list is good. */
export const commandsProblems = (list: unknown): string[] =>
  listProblems(pluginCommandsSchema, 'Command', list);

/** The commands among `commands` naming a job `jobs` doesn't list. */
export function unknownJobs(jobs: unknown, commands: unknown): string[] {
  if (!Array.isArray(commands)) return [];
  const known = new Set(
    (Array.isArray(jobs) ? jobs : []).map((_, index) => entryAt(jobs, index)?.key),
  );
  return commands.flatMap((_, index) => {
    const entry = entryAt(commands, index);
    if (typeof entry?.job !== 'string' || known.has(entry.job)) return [];
    return [
      `${entryName('Command', entry, index)}: "job" names "${entry.job}", which is not one of the plugin’s jobs`,
    ];
  });
}
