// The plugin runtime's rules an author's tests depend on, checked with the tiny runtime plugin on
// both sides (ADR 0098): which events a plugin hears (never its own changes), how often a failing
// handler is tried, with the number from the shared limits, the order of its lifecycle hooks, how
// its settings and secrets reach it, who may press its command, and how its job runs are worked
// (retries, failed items, `ctx.jobs.start`'s rules). The runtime stays private in the api, so the
// test environment copies these rules; these checks keep the copy true.
import type { PaperStack } from '@octabyte-io/paperstack-api-client';
import { eventRetries, jobRunLimits, jobStartLimits } from '@paperstack/limits';
import { describe, expect, it, vi } from 'vitest';

import { unique } from './check.js';
import { upload } from './files.js';
import { hookLine, triedLine } from './runtime-plugin.js';
import { triesOf, versionChecks } from './runtime-version-checks.js';

/** One event the plugin failed for good. */
export interface FailedEventSeen {
  readonly name: string;
  readonly subjectId: string;
  readonly tries: number;
  readonly error: string;
}

/** A save of the plugin's settings: each value by key, `null` clearing one to its default. */
type SettingsSave = Readonly<Record<string, string | number | boolean | string[] | null>>;

/** Someone in the organization, by role. */
export type PersonRole = 'owner' | 'admin' | 'member' | 'viewer';

/** How pressing a command went: the run it started, or the refusal's status and code. */
export type PressOutcome =
  | { readonly status: 200; readonly runId: string }
  | { readonly status: number; readonly code: string };

/** One job run, as the plugin's page shows it. */
export interface JobRunSeen {
  readonly state: string;
  readonly startedHow: string;
  /** The name of the person who started it; null when the plugin did. */
  readonly startedBy: string | null;
  readonly itemCount: number;
  readonly doneCount: number;
  readonly failedCount: number;
  readonly failedItems: readonly { readonly item: string; readonly error: string | null }[];
}

/** An organization with the runtime plugin installed and on, for one check. */
export interface RunningPlugin {
  /** The real api-client, signed in as the organization's Owner. */
  readonly person: PaperStack;
  /** The real api-client with the plugin token of another plugin, approved for `documents:write`. */
  readonly otherPlugin: PaperStack;
  /** Waits until every event sent so far, and every one their handling sends, is handed on for good. */
  settle(): Promise<void>;
  /**
   * Has PaperStack read the file text of document `documentId`'s current version, a text file: the
   * test environment sets it (`ps.setText`), a real api waits for its worker to read it.
   */
  textRead(documentId: string): Promise<void>;
  /** Every line the plugin logged, oldest first. */
  log(): Promise<readonly string[]>;
  /** Every event the plugin failed for good. */
  failedEvents(): Promise<readonly FailedEventSeen[]>;
  /** Turns the plugin off, as an admin does. */
  disable(): Promise<void>;
  /** Turns the plugin on again, as an admin does. */
  enable(): Promise<void>;
  /** Saves the plugin's settings and secrets, as an admin does. */
  saveSettings(values: SettingsSave): Promise<void>;
  /**
   * Tries to save the plugin's settings and secrets, as an admin does: each message a refusal
   * gives, in order, none when they are saved.
   */
  refusalsOf(values: SettingsSave): Promise<readonly string[]>;
  /** Presses the plugin's command `key` as someone in the organization with `role`. */
  pressCommand(key: string, role: PersonRole): Promise<PressOutcome>;
  /**
   * Starts the plugin's list action `key` on `documentIds` as someone in the organization with
   * `role`, as the documents list's selection bar does (the refusal's `errors` given for a `400`).
   */
  startListAction(
    key: string,
    documentIds: readonly string[],
    role: PersonRole,
  ): Promise<PressOutcome & { readonly errors?: unknown }>;
  /** Job run `runId` of the plugin. */
  jobRun(runId: string): Promise<JobRunSeen>;
  /** Throws the organization away, when the side keeps one per check. */
  close?(): Promise<void>;
}

/**
 * Where the runtime checks run. A real api may hand every check the same organization and the same
 * running plugin, so a check reads only what is about its own documents and tags.
 */
export interface RuntimeSide {
  readonly name: 'test environment' | 'real api';
  start(): Promise<RunningPlugin>;
}

export interface RuntimeCheck {
  readonly name: string;
  run(running: RunningPlugin): Promise<void>;
}

const failedAbout = async (running: RunningPlugin, subjectId: string) =>
  (await running.failedEvents()).filter((failed) => failed.subjectId === subjectId);

/** The hooks the plugin ran, oldest first. */
const hooksRun = async (running: RunningPlugin) =>
  (await running.log()).filter((line) => line.startsWith('Hook '));

/** What the plugin logged about the settings it was handed while handling `documentId`. */
const settingsLines = async (running: RunningPlugin, documentId: string) =>
  (await running.log()).filter(
    (line) => line.startsWith(`Settings ${documentId} `) || line.startsWith(`Key ${documentId} `),
  );

/** Presses the runtime plugin's command as `role`, failing unless it started a run. */
async function pressed(running: RunningPlugin, role: PersonRole): Promise<string> {
  const outcome = await running.pressCommand('tidy-all', role);
  if (!('runId' in outcome)) throw new Error(`Pressing as ${role} answered ${outcome.code}`);
  return outcome.runId;
}

/** The lines the plugin logged trying the items of run `runId`. */
const triesIn = async (running: RunningPlugin, runId: string) =>
  (await running.log()).filter((line) => line.startsWith(`Tried ${runId} `));

/** What the plugin logged about its starts while handling `documentId`. */
const startLines = async (running: RunningPlugin, documentId: string) =>
  (await running.log()).filter((line) => line.startsWith(`Start ${documentId} `));

const { triesInAll } = jobRunLimits;

/** Starts the runtime plugin's list action as `role`, failing unless it started a run. */
async function startedOn(
  running: RunningPlugin,
  documentIds: readonly string[],
  role: PersonRole,
): Promise<string> {
  const outcome = await running.startListAction('tidy-these', documentIds, role);
  if (!('runId' in outcome)) throw new Error(`Starting as ${role} answered ${outcome.code}`);
  return outcome.runId;
}

/** Uploads one document per name as the Owner, answering their ids. */
async function documentsNamed(running: RunningPlugin, ...names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const name of names) ids.push((await upload(running.person, name)).id);
  return ids;
}

const listActionChecks: readonly RuntimeCheck[] = [
  {
    name: 'start a list action’s job on exactly the selected documents, input {}, as the Owner or Admin who started it',
    run: async (running) => {
      for (const role of ['owner', 'admin'] as const) {
        const [first = '', second = ''] = await documentsNamed(running, 'B list.txt', 'A list.txt');
        const runId = await startedOn(running, [first, second], role);
        await running.settle();

        const run = await running.jobRun(runId);
        expect(run).toEqual({
          state: 'finished',
          startedHow: 'list_action',
          startedBy: expect.any(String) as string,
          itemCount: 2,
          doneCount: 2,
          failedCount: 0,
          failedItems: [],
        });
        expect(await triesIn(running, runId)).toEqual([
          triedLine(runId, first, run.startedBy),
          triedLine(runId, second, run.startedBy),
        ]);
        const inputs = (await running.log()).filter((line) => line.startsWith(`Input ${runId} `));
        expect(inputs).toEqual([`Input ${runId} {}`, `Input ${runId} {}`]);
      }
    },
  },
  {
    name: 'refuse a list action on no documents, over 1,000 or one twice with 400 validation_failed',
    run: async (running) => {
      const [id = ''] = await documentsNamed(running, 'Twice.txt');
      const many = Array.from({ length: 1001 }, () => crypto.randomUUID());
      const refused = (documentIds: readonly string[]) =>
        running.startListAction('tidy-these', documentIds, 'owner');
      const field = (message: string) => [{ field: 'documentIds', message }];

      expect(await refused([])).toEqual({
        status: 400,
        code: 'validation_failed',
        errors: field('Must name at least one document.'),
      });
      expect(await refused(many)).toEqual({
        status: 400,
        code: 'validation_failed',
        errors: field('Must name at most 1,000 documents.'),
      });
      expect(await refused([id, id])).toEqual({
        status: 400,
        code: 'validation_failed',
        errors: field('Must name each document once.'),
      });
    },
  },
  {
    name: 'refuse an unknown list action, a role lacking its needs, and any start while the plugin is off',
    run: async (running) => {
      const [id = ''] = await documentsNamed(running, 'Refused list.txt');

      expect(await running.startListAction('no-such', [id], 'owner')).toEqual({
        status: 404,
        code: 'plugin_list_action_not_found',
      });
      expect(await running.startListAction('tidy-these', [id], 'viewer')).toEqual({
        status: 403,
        code: 'not_allowed',
      });
      await running.disable();
      try {
        expect(await running.startListAction('tidy-these', [id], 'owner')).toEqual({
          status: 409,
          code: 'plugin_off',
        });
      } finally {
        await running.enable();
      }
    },
  },
  {
    name: 'start nothing when any one document is limited, in the trash, unknown or not an id',
    run: async (running) => {
      const { person } = running;
      const [fine = '', limited = '', trashed = ''] = await documentsNamed(
        running,
        'Fine list.txt',
        'Limited list.txt',
        'Trashed list.txt',
      );
      await person.access.setDocumentLimited({ path: { id: limited }, body: { limited: true } });
      await person.documents.moveToTrash({ path: { id: trashed } });

      for (const other of [limited, trashed, crypto.randomUUID(), 'not-an-id']) {
        expect(await running.startListAction('tidy-these', [fine, other], 'owner')).toEqual({
          status: 404,
          code: 'document_not_found',
        });
      }
      await running.settle();
      expect((await running.log()).some((line) => line.includes(` ${fine} by `))).toBe(false);
    },
  },
];

const jobChecks: readonly RuntimeCheck[] = [
  {
    name: `start a command’s job as the Owner or Admin who pressed it, an item that keeps failing tried ${String(triesInAll)} times, ItemFailed once`,
    run: async (running) => {
      for (const role of ['owner', 'admin'] as const) {
        const runId = await pressed(running, role);
        await running.settle();

        const run = await running.jobRun(runId);
        expect(run).toEqual({
          state: 'finished_with_failures',
          startedHow: 'command',
          startedBy: expect.any(String) as string,
          itemCount: 3,
          doneCount: 1,
          failedCount: 2,
          failedItems: [
            { item: 'broken', error: 'Can’t tidy broken' },
            { item: 'gone', error: 'gone is gone' },
          ],
        });
        const tried = (item: string) => triedLine(runId, item, run.startedBy);
        expect(await triesIn(running, runId)).toEqual([
          tried('fine'),
          ...Array.from({ length: triesInAll }, () => tried('broken')),
          tried('gone'),
        ]);
      }
    },
  },
  {
    name: 'refuse a Member and a Viewer pressing a command with 403 not_allowed',
    run: async (running) => {
      expect(await running.pressCommand('tidy-all', 'member')).toEqual({
        status: 403,
        code: 'not_allowed',
      });
      expect(await running.pressCommand('tidy-all', 'viewer')).toEqual({
        status: 403,
        code: 'not_allowed',
      });
    },
  },
  {
    name: 'refuse a command the plugin doesn’t have, a second press while its run is live, and any press while the plugin is off',
    run: async (running) => {
      expect(await running.pressCommand('no-such', 'owner')).toEqual({
        status: 404,
        code: 'plugin_command_not_found',
      });
      await pressed(running, 'owner');
      expect(await running.pressCommand('tidy-all', 'owner')).toEqual({
        status: 409,
        code: 'plugin_command_running',
      });
      await running.settle();

      await running.disable();
      try {
        expect(await running.pressCommand('tidy-all', 'owner')).toEqual({
          status: 409,
          code: 'plugin_off',
        });
      } finally {
        await running.enable();
      }
    },
  },
  {
    name: 'run a job an event handler starts, as the plugin, after the event',
    run: async (running) => {
      const document = await upload(running.person, 'Job.txt');
      await running.settle();

      const started = (await running.log()).find((line) => line.endsWith(` for ${document.id}`));
      const runId = started?.split(' ')[1] ?? '';
      expect(await running.jobRun(runId)).toMatchObject({
        state: 'finished',
        startedHow: 'event',
        startedBy: null,
        itemCount: 1,
        doneCount: 1,
      });
      expect(await triesIn(running, runId)).toEqual([
        triedLine(runId, `fine ${document.id}`, null),
      ]);
    },
  },
  {
    name: 'refuse a start with a too-long key, too big an input or a job not listed, and answer the live run with the same key',
    run: async (running) => {
      const document = await upload(running.person, 'Start rules.txt');
      await running.settle();

      const { longestKey, mostInputBytes } = jobStartLimits;
      const line = (what: string) => `Start ${document.id} ${what}`;
      expect(await startLines(running, document.id)).toEqual([
        line(`The key of a job start must be text of 1 to ${String(longestKey)} characters.`),
        line(
          `The job’s input is over ${String(mostInputBytes / 1024)} KB; pass ids, not whole documents.`,
        ),
        line('The plugin’s manifest lists no job nope.'),
        line('same run'),
      ]);
    },
  },
];

const checks: readonly RuntimeCheck[] = [
  {
    name: 'run onInstall, then onEnable, as a plugin is installed and turned on',
    run: async (running) => {
      expect((await hooksRun(running)).slice(0, 2)).toEqual([
        hookLine('onInstall'),
        hookLine('onEnable'),
      ]);
    },
  },
  {
    name: 'run onDisable once as a plugin is turned off, and onEnable once as it is turned on again',
    run: async (running) => {
      const before = (await hooksRun(running)).length;

      await running.disable();
      await running.enable();

      await vi.waitFor(
        async () => {
          expect((await hooksRun(running)).slice(before)).toEqual([
            hookLine('onDisable'),
            hookLine('onEnable'),
          ]);
        },
        { timeout: 10_000, interval: 50 },
      );
    },
  },
  {
    name: 'hand each run the saved settings, defaults filling gaps, a secret as [secret] in its log',
    run: async (running) => {
      const apiKey = unique('sk-live');
      await running.saveSettings({ pages: 3, apiKey });
      const first = await upload(running.person, 'Settings first.txt');
      await running.settle();
      await running.saveSettings({ pages: 4, loud: true });
      const second = await upload(running.person, 'Settings second.txt');
      await running.settle();

      const key = `[secret] of length ${String(apiKey.length)}`;
      expect(await settingsLines(running, first.id)).toEqual([
        `Settings ${first.id} {"greeting":"Hello","pages":3,"loud":false,"languages":["eng"],"apiKey":"[secret]"}`,
        `Key ${first.id} ${key}`,
      ]);
      expect(await settingsLines(running, second.id)).toEqual([
        `Settings ${second.id} {"greeting":"Hello","pages":4,"loud":true,"languages":["eng"],"apiKey":"[secret]"}`,
        `Key ${second.id} ${key}`,
      ]);
    },
  },
  {
    name: 'save a choices list in the options’ order, refusing a bad one, and hand a run the list',
    run: async (running) => {
      const languagesIn = async (name: string) => {
        const document = await upload(running.person, name);
        await running.settle();
        const [line] = await settingsLines(running, document.id);
        const json = line?.slice(`Settings ${document.id} `.length) ?? '{}';
        return (JSON.parse(json) as { languages?: unknown }).languages;
      };

      expect(await running.refusalsOf({ languages: ['eng', 'pol'] })).toEqual([
        'Languages can’t hold "pol": pick from English, German, French',
      ]);
      expect(await running.refusalsOf({ languages: ['deu', 'deu'] })).toEqual([
        'Languages lists "deu" twice',
      ]);
      expect(await running.refusalsOf({ languages: ['eng', 'deu', 'fra'] })).toEqual([
        'Languages can have at most 2 ticked',
      ]);
      expect(await running.refusalsOf({ languages: ['fra', 'eng'] })).toEqual([]);
      expect(await languagesIn('Settings choices sent.txt')).toEqual(['eng', 'fra']);
      await running.saveSettings({ languages: [] });
      expect(await languagesIn('Settings choices none.txt')).toEqual([]);
      await running.saveSettings({ languages: null });
      expect(await languagesIn('Settings choices default.txt')).toEqual(['eng']);
    },
  },
  {
    name: 'hand a plugin each change a person makes that it lists, once',
    run: async (running) => {
      const { person } = running;
      const document = await upload(person, 'Heard.txt');
      const tag = await person.tags.create({ body: { name: unique('Heard') } });
      await running.settle();

      expect(await triesOf(running, 'document.created', document.id)).toBe(1);
      expect(await triesOf(running, 'tag.created', tag.id)).toBe(1);
    },
  },
  {
    name: 'never hand a plugin the event of a change it made itself',
    run: async (running) => {
      const document = await upload(running.person, 'Own change.txt');
      await running.settle();

      const name = `Seen ${document.id}`;
      const { items } = await running.person.tags.list({ query: { name } });
      const own = items.find((tag) => tag.name === name);
      expect(own).toBeDefined();
      expect(await triesOf(running, 'tag.created', own?.id ?? '')).toBe(0);
    },
  },
  ...versionChecks,
  {
    name: `try a handler that keeps failing ${String(eventRetries.triesInAll)} times in all, then fail the event`,
    run: async (running) => {
      const document = await upload(running.person, 'Fails.txt');
      await running.settle();

      expect(await triesOf(running, 'document.created', document.id)).toBe(eventRetries.triesInAll);
      expect(await failedAbout(running, document.id)).toEqual([
        {
          name: 'document.created',
          subjectId: document.id,
          tries: eventRetries.triesInAll,
          error: 'Can’t read Fails.txt',
        },
      ]);
    },
  },
  {
    name: 'fail the event at once when the handler gives up, with its reason',
    run: async (running) => {
      const document = await upload(running.person, 'Gives up.txt');
      await running.settle();

      expect(await triesOf(running, 'document.created', document.id)).toBe(1);
      expect(await failedAbout(running, document.id)).toEqual([
        {
          name: 'document.created',
          subjectId: document.id,
          tries: 1,
          error: 'Won’t read Gives up.txt',
        },
      ]);
    },
  },
  ...jobChecks,
  ...listActionChecks,
];

/** Registers every runtime check against `side` with the test runner (Vitest), one test each. */
export function runRuntimeChecks(side: RuntimeSide): void {
  describe(`the runtime checks, against the ${side.name}`, () => {
    for (const check of checks) {
      it(check.name, async () => {
        const running = await side.start();
        try {
          await check.run(running);
        } finally {
          await running.close?.();
        }
      });
    }
  });
}
