import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
import { PluginJobQueues } from '../plugins/plugin-job-queues.js';
import type { PluginStack } from './plugin-stack.js';
import type { RecordingLogger } from './recording-logger.js';
import { type TestPluginsFolder, testManifest } from './plugins-folder.js';

// The test-only plugin with jobs (never in the repo's plugins folder), "Chores": each call of a
// job's item step (and of a listing step) is logged as JSON, so a test reads from the worker's log
// what reached the plugin's own process. Some of its jobs misbehave on purpose.

/** What Chores logged for one call of a job's item step. */
export interface JobCall {
  job: string;
  item: string;
  input: unknown;
  run: { id: string; job: string; startedBy: { id: string; name: string } | null };
  keys: string[];
}

const ranPrefix = 'Ran ';
const listedPrefix = 'Listed ';
const gatePrefix = 'At the gate ';
const beganPrefix = 'Began ';
const signalPrefix = 'Signal fired ';
const refusedPrefix = 'Refused ';

/** The file whose being there opens Chores' gate, in its own folder. */
const gateFile = 'gate-open';

/**
 * Chores' code: `tidy` records its call, `slow` logs as it begins and records a second later,
 * `forgotten` has none. `sort`
 * lists its input's `items`, or `count` items `item-1`, `item-2`…, and waits its input's `waitMs`
 * on each; its items `broken` (and any named `broken…`) always throw (a long error) and `hopeless` throws `ItemFailed`; the
 * item named by its input's `gate` waits until the gate opens (see {@link openChoresGate}). Its
 * listing step first waits its input's `listWaitMs`, and each item logs as it begins (with the
 * process it runs in). On its first try in a run, its item `dawdler` waits for its signal, then
 * finishes half a second late, and `stubborn` never ends, ignoring its signal; later tries finish
 * at once. Its item `grow` adds its input's `adds` to the run (`ctx.items.add`), and `overflow`
 * tries to add 20 items, as its listing step tries to add one when its input has `addWhileListing`:
 * each refusal is logged. `muddle`'s listing step always throws.
 */
const choresCode = `import { existsSync, writeFileSync } from 'node:fs';
import { ItemFailed } from '@octabyte-io/paperstack-plugin-sdk';
const record = (job) => async (item, input, ctx) => {
  ctx.log.info(${JSON.stringify(ranPrefix)} + JSON.stringify({
    job, item, input, run: ctx.run, keys: Object.keys(ctx).sort(),
  }));
};
const gateOpen = new URL(${JSON.stringify(`./${gateFile}`)}, import.meta.url);
const atGate = async (item, ctx) => {
  ctx.log.info(${JSON.stringify(gatePrefix)} + JSON.stringify({ item, run: ctx.run.id }));
  while (!existsSync(gateOpen)) await new Promise((resolve) => setTimeout(resolve, 20));
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const firstTry = (item, ctx) => {
  const mark = new URL('./tried-' + ctx.run.id + '-' + item, import.meta.url);
  if (existsSync(mark)) return false;
  writeFileSync(mark, '');
  return true;
};
const listed = (job, ctx) => {
  ctx.log.info(${JSON.stringify(listedPrefix)} + JSON.stringify({ job, run: ctx.run.id }));
};
const tryAdding = async (items, ctx) => {
  try {
    await ctx.items.add(items);
  } catch (error) {
    ctx.log.info(${JSON.stringify(refusedPrefix)} + error.message);
  }
};
export default {
  jobs: {
    tidy: { run: record('tidy') },
    slow: {
      run: async (item, input, ctx) => {
        ctx.log.info(${JSON.stringify(beganPrefix)} + JSON.stringify({ item, run: ctx.run.id, pid: process.pid }));
        await new Promise((resolve) => setTimeout(resolve, 1000));
        await record('slow')(item, input, ctx);
      },
    },
    sort: {
      items: async (input, ctx) => {
        listed('sort', ctx);
        if (input.listWaitMs) await pause(input.listWaitMs);
        if (input.addWhileListing) await tryAdding(['extra'], ctx);
        if (input.count === undefined) return input.items;
        return Array.from({ length: input.count }, (_, index) => 'item-' + String(index + 1));
      },
      run: async (item, input, ctx) => {
        ctx.log.info(${JSON.stringify(beganPrefix)} + JSON.stringify({ item, run: ctx.run.id, pid: process.pid }));
        if (input.waitMs) await pause(input.waitMs);
        if (item === input.gate) await atGate(item, ctx);
        if (item === 'dawdler' && firstTry(item, ctx)) {
          await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve));
          ctx.log.info(${JSON.stringify(signalPrefix)} + JSON.stringify({ item, run: ctx.run.id }));
          await pause(500);
        }
        if (item === 'stubborn' && firstTry(item, ctx)) await new Promise(() => undefined);
        if (item === 'grow') await ctx.items.add(input.adds);
        if (item === 'overflow') {
          await tryAdding(Array.from({ length: 20 }, (_, index) => 'more-' + String(index)), ctx);
          await tryAdding([7], ctx);
        }
        await record('sort')(item, input, ctx);
        if (item.startsWith('broken')) throw new Error('The item is broken. ' + 'x'.repeat(600));
        if (item === 'hopeless') throw new ItemFailed('This one can’t be sorted.');
      },
    },
    muddle: {
      items: async (input, ctx) => {
        listed('muddle', ctx);
        throw new Error('Could not list the documents.');
      },
      run: record('muddle'),
    },
  },
};
`;

/** Chores' commands, as its manifest lists them. */
const choresCommands = [
  {
    key: 'tidy-up',
    label: 'Tidy up',
    description: 'Tidies every document once.',
    job: 'tidy',
    input: { depth: 2 },
    confirm: 'Tidy every document now?',
  },
  {
    key: 'tidy-slowly',
    label: 'Tidy slowly',
    description: 'Tidies, taking its time.',
    job: 'slow',
  },
  {
    key: 'forget',
    label: 'Forget',
    description: 'Starts the job whose code is missing.',
    job: 'forgotten',
  },
  ...(
    [
      ['sort-all', { items: ['a', 'b', 'a', 'c'] }],
      ['sort-mixed', { items: ['a', 'broken', 'hopeless', 'b'] }],
      ['sort-lots', { count: 12 }],
      ['sort-big', { count: 8, waitMs: 250 }],
      ['sort-small', { items: ['tiny'] }],
      ['sort-gated', { count: 6, gate: 'item-3' }],
    ] as const
  ).map(([key, input]) => ({ key, label: key, description: 'Sorts.', job: 'sort', input })),
  { key: 'muddle', label: 'Muddle', description: 'Fails to list.', job: 'muddle' },
] as const;

/** Chores' jobs, as its manifest lists them. */
const choresJobs = [
  { key: 'tidy', label: 'Tidy' },
  { key: 'slow', label: 'Slow tidy' },
  { key: 'forgotten', label: 'Forgotten' },
  { key: 'sort', label: 'Sort' },
  { key: 'muddle', label: 'Muddle' },
] as const;

/**
 * Adds Chores to `folder` (as subfolder `chores`, or `name` with that name in its manifest, and
 * `paperstack` as the PaperStack versions it fits) at `version`: its manifest lists the jobs
 * `tidy`, `slow`, `forgotten` (with no code), `sort` and `muddle` and the commands
 * {@link choresCommands}, less the jobs in `dropping` and their commands, as a new version that no
 * longer lists them would. `settings`, when given, is its manifest's settings list.
 */
export async function addChores(
  folder: TestPluginsFolder,
  {
    name = 'chores',
    paperstack = '*',
    version = '1.0.0',
    dropping = [],
    settings,
  }: {
    name?: string;
    paperstack?: string;
    version?: string;
    dropping?: readonly string[];
    settings?: readonly Record<string, unknown>[];
  } = {},
): Promise<void> {
  await folder.add(name, {
    manifest: testManifest(name, {
      version,
      paperstack,
      settings,
      jobs: choresJobs.filter(({ key }) => !dropping.includes(key)),
      commands: choresCommands.filter(({ job }) => !dropping.includes(job)),
    }),
    code: choresCode,
  });
}

/** Every call of a job's item step Chores (or its copy `name`) logged in `logger`, oldest first. */
export function jobCallsIn(logger: RecordingLogger, name = 'chores'): JobCall[] {
  return logger
    .from(`plugin:${name}`)
    .filter(({ message }) => message.startsWith(ranPrefix))
    .map(({ message }) => JSON.parse(message.slice(ranPrefix.length)) as JobCall);
}

/** The run id of each call of a listing step Chores logged in `logger`, oldest first, by job. */
export function listingCallsIn(logger: RecordingLogger, job: string): string[] {
  return logger
    .from('plugin:chores')
    .filter(({ message }) => message.startsWith(listedPrefix))
    .map(
      ({ message }) =>
        JSON.parse(message.slice(listedPrefix.length)) as { job: string; run: string },
    )
    .filter((call) => call.job === job)
    .map((call) => call.run);
}

/** Each refusal of `ctx.items.add` Chores logged in `logger`, oldest first. */
export function refusedAddsIn(logger: RecordingLogger): string[] {
  return logger
    .from('plugin:chores')
    .filter(({ message }) => message.startsWith(refusedPrefix))
    .map(({ message }) => message.slice(refusedPrefix.length));
}

/** Opens the gate of Chores in `folder`: the item waiting there, and any later, goes on. */
export async function openChoresGate(folder: TestPluginsFolder): Promise<void> {
  await writeFile(join(folder.path, 'chores', gateFile), '');
}

/** Shuts the gate of Chores in `folder` again. */
export async function shutChoresGate(folder: TestPluginsFolder): Promise<void> {
  await rm(join(folder.path, 'chores', gateFile), { force: true });
}

/** The item and run of each time a Chores item reached its gate, logged in `logger`, oldest first. */
export function gateCallsIn(logger: RecordingLogger): { item: string; run: string }[] {
  return logger
    .from('plugin:chores')
    .filter(({ message }) => message.startsWith(gatePrefix))
    .map(
      ({ message }) =>
        JSON.parse(message.slice(gatePrefix.length)) as { item: string; run: string },
    );
}

/** What Chores logged as a `sort` item began, or as an item's signal fired. */
export interface ItemMoment {
  item: string;
  run: string;
  pid?: number;
}

/**
 * Each moment a `sort` or `slow` item of Chores (or its copy `name`) began, or (`signal`) had its signal
 * fire, logged in `logger`, oldest first.
 */
export function itemMomentsIn(
  logger: RecordingLogger,
  moment: 'began' | 'signal',
  name = 'chores',
): ItemMoment[] {
  const prefix = moment === 'began' ? beganPrefix : signalPrefix;
  return logger
    .from(`plugin:${name}`)
    .filter(({ message }) => message.startsWith(prefix))
    .map(({ message }) => JSON.parse(message.slice(prefix.length)) as ItemMoment);
}

/**
 * The most `sort` items of the runs `runIds` of Chores (or its copy `name`) that ran at once, as
 * read from `logger`: each counts from its log line as it began to the one as it ran.
 */
export function mostAtOnceIn(
  logger: RecordingLogger,
  runIds: readonly string[],
  name = 'chores',
): number {
  let atOnce = 0;
  let most = 0;
  for (const { message } of logger.from(`plugin:${name}`)) {
    const began = message.startsWith(beganPrefix);
    if (!began && !message.startsWith(ranPrefix)) continue;
    const prefix = began ? beganPrefix : ranPrefix;
    const { run } = JSON.parse(message.slice(prefix.length)) as { run: string | { id: string } };
    if (!runIds.includes(typeof run === 'string' ? run : run.id)) continue;
    atOnce += began ? 1 : -1;
    most = Math.max(most, atOnce);
  }
  return most;
}

/**
 * Starts a run of the `sort` job of Chores (or its copy `name`) with `input`, as an event handler
 * of the plugin would (Chores' commands are all taken), on `stack`'s api; answers its id.
 */
export async function startSortRun(
  stack: Pick<PluginStack, 'api' | 'sql'>,
  input: object,
  name = 'chores',
): Promise<string> {
  const [row] = await stack.sql(
    `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how)
     select organization_id, id, name, 'sort', $2, 'event' from installed_plugins where name = $1
     returning id`,
    [name, JSON.stringify(input)],
  );
  const runId = String(row?.id);
  expect(await stack.api.get(PluginJobQueues, { strict: false }).add(name, runId)).toBe(true);
  return runId;
}
