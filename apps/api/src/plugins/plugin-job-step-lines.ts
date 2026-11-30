import type { Logger } from '@nestjs/common';
import { stopwatch } from '@paperstack/error-reports';
import type { ErrorReporter } from '../error-reports/error-reporter.js';
import type { WorkMetrics, WorkOutcome } from '../metrics/work-metrics.js';
import { pluginFailure } from '../error-reports/plugin-failure.js';
import { pluginQueueName } from './plugin-job-queues.js';
import type { NoCode } from './plugin-host.js';
import type { HandlerOutcome, ListingOutcome } from './plugin-process.js';

/** A failed item's error, and a failed run's problem, are cut to this many characters (ADR 0075). */
export const errorLength = 500;

/** Why a run of a job the plugin's code gives no code for failed. */
export const noCode = 'The plugin has no code for this job.';

/** How one job step (a listing step or an item) went. */
type StepOutcome = ListingOutcome | HandlerOutcome | NoCode;

/** The fields of a job step's ending line (ADR 0130); no item for a listing step. */
export interface StepLine {
  plugin: string;
  runId: string;
  item?: string;
  /** The try's number, from 1. */
  attempt: number;
}

/**
 * Writes the lines of each plugin job step (ADR 0130), as the core jobs' are: "started" at
 * `debug`; once it ends, done at `info`, a failed try that runs again at `warn`, failing for good
 * (its last try, the SDK's `ItemFailed`, no code) at `error`, each with its ids, `attempt` and
 * `durationMs`. A step cut off by the shutdown writes no ending line: it runs again. Each item's
 * ending is counted in the work metrics under its plugin as it is written (ADR 0144); a listing
 * step's is not. The first step of a run failing on its last try is reported to the admin's
 * tracker, tagged with its plugin and version (ADR 0127): one report per run, however many of its
 * items fail. `ItemFailed` and no code were explained, and are not.
 */
export class StepLines {
  /** The runs this worker reported, oldest first. */
  private readonly reportedRuns = new Set<string>();

  constructor(
    private readonly logger: Logger,
    private readonly metrics: WorkMetrics,
    private readonly triesInAll: number,
    private readonly cutOffByShutdown: (outcome: StepOutcome) => boolean,
    private readonly reports: ErrorReporter,
    /** The version of plugin `name` this worker runs, when it has it. */
    private readonly versionOf: (name: string) => string | undefined,
  ) {}

  /** Works one step with `work`, writing its lines with `line`. */
  async timed<Outcome extends StepOutcome>(
    line: StepLine,
    work: () => Promise<Outcome>,
  ): Promise<Outcome> {
    this.logger.debug(`${whatOf(line)} started`, line);
    const took = stopwatch();
    const outcome = await work();
    if (!this.cutOffByShutdown(outcome)) {
      this.ended(line, outcome, took());
    }
    return outcome;
  }

  private ended(line: StepLine, outcome: StepOutcome, durationMs: number): void {
    const fields = { ...line, durationMs };
    const what = whatOf(line);
    const counted = (ending: WorkOutcome) => {
      if (line.item !== undefined) this.metrics.itemEnded(line.plugin, ending, durationMs);
      return fields;
    };
    if (outcome.ok) {
      this.logger.log(`${what} done`, counted('done'));
      return;
    }
    // Its reason as the run keeps it, cut short (ADR 0075).
    const reason = outcome.why === 'no_code' ? noCode : outcome.reason.slice(0, errorLength);
    if (outcome.why === 'no_code' || outcome.why === 'gave_up') {
      this.logger.error(`${what} failed for good: ${reason}`, counted('gave_up'));
      return;
    }
    const failed = `${what} failed. Try ${String(line.attempt)} of ${String(this.triesInAll)} failed: ${reason}`;
    if (line.attempt < this.triesInAll) {
      this.logger.warn(failed, counted('retrying'));
      return;
    }
    this.logger.error(failed, counted('gave_up'));
    this.reportOnce(line);
  }

  /** Reports the run of `line` the first time one of its steps fails its last try, never again. */
  private reportOnce(line: StepLine): void {
    if (this.reportedRuns.has(line.runId)) return;
    this.reportedRuns.add(line.runId);
    const [oldest] = this.reportedRuns;
    if (this.reportedRuns.size > mostRememberedRuns && oldest !== undefined) {
      this.reportedRuns.delete(oldest);
    }
    this.reports.report(pluginFailure(line.item === undefined ? 'job listing' : 'job item'), {
      job: { queue: pluginQueueName(line.plugin), jobId: line.runId },
      plugin: { name: line.plugin, version: this.versionOf(line.plugin) ?? 'unknown' },
    });
  }
}

/** How many runs a worker remembers having reported, so each is reported once (the newest kept). */
const mostRememberedRuns = 1000;

/** What a step is, in its lines. */
const whatOf = (line: StepLine) => (line.item === undefined ? 'Job listing' : 'Job item');
