// The plugin's job runs in the test environment, kept and worked as PaperStack keeps and works them
// (ADR 0075, ADR 0080): a start saves a run waiting (a live run with the same dedupe key answers
// instead, and past the cap of live runs it is refused), and `settle()` works each waiting run while
// the plugin is on: its listing step, then each item on its own, a failed try tried again the real
// number of times with the waits skipped, `ItemFailed` failing the item at once. A failure is kept
// as plain data, never thrown into the test.
import { jobRunLimits, jobStartLimits } from '@paperstack/limits';

import type { JobItems, JsonValue } from '../plugin.js';
import type { UserRef } from './in-memory/world.js';

/**
 * Where a job run stands: `waiting` and `running` while live; then `finished` (every item done),
 * `finished_with_failures` (any item failed), `failed` (see its `problem`) or `stopped` (the plugin
 * was turned off).
 */
export type JobRunStatus =
  'waiting' | 'running' | 'finished' | 'finished_with_failures' | 'failed' | 'stopped';

/**
 * How a run started: a person pressed a command or started a list action on their selection, an
 * event handler, or `onEnable`.
 */
export type JobRunStartedHow = 'command' | 'list_action' | 'event' | 'turn_on';

/** One failed item of a job run: its id and why it failed. */
export interface FailedJobItem {
  readonly item: string;
  readonly error: string;
}

/** One job run, as `ps.jobRuns()` lists it. */
export interface TestJobRun {
  readonly id: string;
  /** The job's key. */
  readonly job: string;
  readonly status: JobRunStatus;
  readonly startedHow: JobRunStartedHow;
  /** The input its steps are handed. */
  readonly input: JsonValue;
  /** The key of the command that started it; null when no command did. */
  readonly command: string | null;
  /** The person who pressed the command or started the list action; null when the plugin did. */
  readonly startedBy: { readonly id: string; readonly name: string } | null;
  /**
   * Its job items, in the order they run: what its listing step gave, or a list action's selected
   * document ids; empty until listed.
   */
  readonly items: readonly string[];
  /** How many items it has, and how many of them are done and failed. */
  readonly itemCount: number;
  readonly doneCount: number;
  readonly failedCount: number;
  /** Why a failed run failed, one sentence; null otherwise. */
  readonly problem: string | null;
  /** Each failed item with its error, in the order they ran. */
  readonly failedItems: readonly FailedJobItem[];
}

/** What a new run is. */
export interface NewJobRun {
  readonly job: string;
  readonly input: JsonValue;
  readonly key: string | null;
  readonly startedHow: JobRunStartedHow;
  readonly command?: string;
  readonly startedBy?: UserRef;
  /** Its job items given at the start, so its listing step never runs (a list action's). */
  readonly items?: readonly string[];
}

/** A run as kept. */
interface KeptRun {
  readonly id: string;
  readonly job: string;
  readonly input: JsonValue;
  readonly key: string | null;
  readonly startedHow: JobRunStartedHow;
  readonly command: string | null;
  readonly startedBy: { readonly id: string; readonly name: string } | null;
  status: JobRunStatus;
  items: string[] | null;
  itemCount: number;
  doneCount: number;
  problem: string | null;
  readonly failedItems: FailedJobItem[];
}

/** The run a job's steps work for, as `ctx.run` names it, with the job's input. */
export interface RunToWork {
  readonly id: string;
  readonly job: string;
  readonly input: JsonValue;
  readonly startedBy: { readonly id: string; readonly name: string } | null;
}

/** How one try of a step went. */
export type StepTry<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly noCode: boolean;
      readonly gaveUp: boolean;
      readonly error: string;
    };

/** The plugin, as the job runs see it. */
export interface JobWorker {
  /** Calls the job's listing step once: its item ids, or null when it has none. */
  listOnce(run: RunToWork): Promise<StepTry<readonly string[] | null>>;
  /** Hands item `item` to the job's item step once, its `ctx.items` being `items`. */
  workOnce(run: RunToWork, item: string, items: JobItems): Promise<StepTry<undefined>>;
}

/** A failed run's problem and a failed item's error are cut to this many characters. */
const errorLength = 500;

const live = (run: KeptRun) => run.status === 'waiting' || run.status === 'running';

/** The plugin's job runs in its one organization. */
export class JobRuns {
  readonly #runs: KeptRun[] = [];

  /** The live run with dedupe key `key`, if any. */
  liveWithKey(key: string): string | undefined {
    return this.#runs.find((run) => live(run) && run.key === key)?.id;
  }

  /**
   * Saves `run` waiting and answers its id, or the id of the live run with its key; throws what
   * `tooMany` makes once the plugin has as many live runs as it may, and what `alongside` throws
   * (run once the cap is passed, as the api's last check before it saves the run).
   */
  start(run: NewJobRun, tooMany: () => Error, alongside?: () => void): string {
    if (run.key !== null) {
      const found = this.liveWithKey(run.key);
      if (found !== undefined) return found;
    }
    if (this.#runs.filter(live).length >= jobStartLimits.mostLiveRuns) throw tooMany();
    alongside?.();
    const id = crypto.randomUUID();
    this.#runs.push({
      id,
      job: run.job,
      input: run.input,
      key: run.key,
      startedHow: run.startedHow,
      command: run.command ?? null,
      startedBy: run.startedBy ? { id: run.startedBy.id, name: run.startedBy.name } : null,
      status: 'waiting',
      items: run.items ? [...run.items] : null,
      itemCount: run.items?.length ?? 0,
      doneCount: 0,
      problem: null,
      failedItems: [],
    });
    return id;
  }

  /** Stops every live run, as turning the plugin off does: its failed items are kept. */
  stopLive(): void {
    for (const run of this.#runs.filter(live)) run.status = 'stopped';
  }

  /** Drops the runs `onEnable` started that still wait, as turning on didn't go through. */
  dropTurnOn(): void {
    for (const run of this.#runs.filter((each) => each.startedHow === 'turn_on' && live(each))) {
      this.#runs.splice(this.#runs.indexOf(run), 1);
    }
  }

  /** Whether a run is waiting to be worked. */
  get waiting(): boolean {
    return this.#runs.some((run) => run.status === 'waiting');
  }

  /** Works the oldest waiting run to its end with `worker`. */
  async workNext(worker: JobWorker): Promise<void> {
    const run = this.#runs.find((each) => each.status === 'waiting');
    if (!run) return;
    run.status = 'running';
    const facts: RunToWork = {
      id: run.id,
      job: run.job,
      input: run.input,
      startedBy: run.startedBy,
    };
    const items = run.items ?? (await listed(run, worker, facts));
    if (items === undefined) return;
    run.items = items;
    run.itemCount = items.length;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index] ?? '';
      const worked = await tried(() => worker.workOnce(facts, item, adder(run, items, index)));
      // Stopped meanwhile: the plugin was turned off.
      if (!live(run)) return;
      if (worked.ok) {
        run.doneCount += 1;
      } else if (worked.noCode) {
        fail(run, worked.error);
        return;
      } else {
        run.failedItems.push({ item, error: worked.error.slice(0, errorLength) });
      }
    }
    run.status = run.failedItems.length > 0 ? 'finished_with_failures' : 'finished';
  }

  /** Every run, oldest first, as plain data. */
  list(): TestJobRun[] {
    return this.#runs.map((run) => ({
      id: run.id,
      job: run.job,
      status: run.status,
      startedHow: run.startedHow,
      input: run.input,
      command: run.command,
      startedBy: run.startedBy,
      items: [...(run.items ?? [])],
      itemCount: run.itemCount,
      doneCount: run.doneCount,
      failedCount: run.failedItems.length,
      problem: run.problem,
      failedItems: run.failedItems.map((failed) => ({ ...failed })),
    }));
  }
}

/**
 * `ctx.items` of one try of item `index` of `run`, whose items are `items`: each add goes right
 * after the item and the items that try added before, dropping ids the run already has.
 */
function adder(run: KeptRun, items: string[], index: number): JobItems {
  let after = index;
  return {
    add(given) {
      // Plain JavaScript plugins can hand anything.
      const added: unknown = given;
      if (!Array.isArray(added) || added.some((item) => typeof item !== 'string')) {
        return Promise.reject(new Error('ctx.items.add needs a list of item ids, each a string.'));
      }
      const had = new Set(items);
      const fresh = [...new Set(added as string[])].filter((item) => !had.has(item));
      if (items.length + fresh.length > jobRunLimits.mostItems) {
        return Promise.reject(new Error(tooManyItems));
      }
      items.splice(after + 1, 0, ...fresh);
      after += fresh.length;
      run.itemCount = items.length;
      return Promise.resolve();
    },
  };
}

/** `ctx.items` of a listing step, which returns its items instead. */
export const listingAddsRefused: JobItems = {
  add: () => Promise.reject(new Error('A listing step can’t add items: it returns them.')),
};

/** Why a run would hold too many items. */
const tooManyItems = `Too many items (most is ${jobRunLimits.mostItems.toLocaleString('en-US')})`;

/** The items `run`'s listing step gives, or undefined once that failed the run. */
async function listed(
  run: KeptRun,
  worker: JobWorker,
  facts: RunToWork,
): Promise<string[] | undefined> {
  const outcome = await tried(() => worker.listOnce(facts));
  if (!outcome.ok) {
    fail(run, outcome.noCode ? outcome.error : `The listing step failed: ${outcome.error}`);
    return undefined;
  }
  const items = [...new Set(outcome.value ?? [run.job])];
  if (items.length > jobRunLimits.mostItems) {
    fail(run, tooManyItems);
    return undefined;
  }
  return items;
}

/** Tries `step` until it works, gives up, has no code, or has no tries left. */
async function tried<T>(step: () => Promise<StepTry<T>>): Promise<StepTry<T>> {
  for (let tries = 1; ; tries += 1) {
    const outcome = await step();
    if (outcome.ok || outcome.noCode || outcome.gaveUp || tries >= jobRunLimits.triesInAll) {
      return outcome;
    }
  }
}

/** Ends `run` failed with `problem`, no item kept (only the counts). */
function fail(run: KeptRun, problem: string): void {
  if (run.status !== 'running') return;
  run.status = 'failed';
  run.problem = problem.slice(0, errorLength);
  run.failedItems.length = 0;
}
