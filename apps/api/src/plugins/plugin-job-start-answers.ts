// What a plugin's `ctx.jobs.start` and `ctx.items.add` are answered (ADR 0075): kept apart from the
// starts and adds themselves, so the plugin's process can answer without loading the database and
// queues.

/** Why a start of a job was refused: told to the plugin as its `ctx.jobs.start` throwing. */
export class JobStartRefused extends Error {}

/** What a plugin's `ctx.jobs.start` asks for, as its runner sent it. */
export interface JobStartRequest {
  job: string;
  /** Plain JSON, null when left out. */
  input: unknown;
  /** The dedupe key, when given. */
  key?: string;
}

/**
 * Starts the job a call's `ctx.jobs.start` asks for and answers the run's id; throws why not (a
 * {@link JobStartRefused} says it to the plugin as it is).
 */
export type StartJob = (request: JobStartRequest) => Promise<string>;

/**
 * What the plugin's `ctx.jobs.start` answers for `request`, started with `startJob`: the run's id,
 * or why not. With no `startJob` (a call inside a job), always refused.
 */
export async function answerJobStart(
  startJob: StartJob | undefined,
  request: JobStartRequest,
): Promise<{ runId: string } | { error: string }> {
  try {
    if (!startJob) throw new JobStartRefused('A job can’t start a job.');
    return { runId: await startJob(request) };
  } catch (error) {
    return {
      error:
        error instanceof JobStartRefused
          ? error.message
          : `The job couldn’t be started: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** Why an add of items was refused: told to the plugin as its `ctx.items.add` throwing. */
export class JobItemsRefused extends Error {}

/**
 * Saves the items a job item's `ctx.items.add` adds to its run; throws why not (a
 * {@link JobItemsRefused} says it to the plugin as it is).
 */
export type AddItems = (items: readonly string[]) => Promise<void>;

/**
 * What the plugin's `ctx.items.add` answers for `items`, saved with `addItems`: nothing, or why
 * not. With no `addItems` (not a job item), always refused.
 */
export async function answerAddItems(
  addItems: AddItems | undefined,
  items: readonly string[],
): Promise<{ error?: string }> {
  try {
    if (!addItems) throw new JobItemsRefused('Only a job item can add items to its run.');
    await addItems(items);
    return {};
  } catch (error) {
    return {
      error:
        error instanceof JobItemsRefused
          ? error.message
          : `The items couldn’t be added: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
