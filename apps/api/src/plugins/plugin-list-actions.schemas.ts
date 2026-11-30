import { listActionLimits } from '@paperstack/limits';
import { z } from 'zod';
import { PluginJobRun, PluginJobRunParams } from './plugin-jobs.schemas.js';
import { PluginKey, PluginParams } from './plugins.schemas.js';

/** The path of one of a plugin's list actions: the plugin's fixed name and the action's key. */
export const PluginListActionParams = z.strictObject({
  plugin: PluginParams.shape.name,
  action: PluginKey,
});
export type PluginListActionParams = z.infer<typeof PluginListActionParams>;

/**
 * The path of a run a person started: the plugin's fixed name and the run's id, as for
 * `PluginJobRunParams` but under `plugin` (beside `PluginListActionParams`).
 */
export const StartedRunParams = z.strictObject({
  plugin: PluginParams.shape.name,
  run: PluginJobRunParams.shape.run,
});
export type StartedRunParams = z.infer<typeof StartedRunParams>;

/** The most documents one start may name, as "1,000". */
const mostDocumentsText = listActionLimits.mostDocuments.toLocaleString('en-US');

/** The documents a list action runs on: the person's selection. */
export const StartPluginListActionInput = z
  .strictObject({
    documentIds: z
      // No format check on purpose: a malformed id answers 404 like a hidden one (not 400), so
      // document ids can't be probed. The service checks the format.
      .array(z.string())
      .min(1, 'Must name at least one document.')
      .max(listActionLimits.mostDocuments, `Must name at most ${mostDocumentsText} documents.`)
      .refine((ids) => new Set(ids).size === ids.length, 'Must name each document once.')
      .describe(
        `The ids of the selected documents, each once, at most ${mostDocumentsText}: the run’s job items, in this order.`,
      ),
  })
  .meta({ id: 'StartPluginListActionInput' });
export type StartPluginListActionInput = z.infer<typeof StartPluginListActionInput>;

/** A job run as the person who started it follows it (ADR 0110). */
export const StartedPluginJobRun = z
  .object({
    id: z.uuid(),
    /** The job's key. */
    job: z.string(),
    /** What the plugin calls the job: its manifest's label, else its key. */
    jobLabel: z.string(),
    state: PluginJobRun.shape.state,
    /**
     * How many documents it was started on, and how many of them are done and failed: a document
     * is done once its item and every item its item added (`ctx.items.add`) are, and failed once
     * any of them failed.
     */
    itemCount: z.number().int(),
    doneCount: z.number().int(),
    failedCount: z.number().int(),
    /** The ids of the documents whose items failed, in the order they ran. */
    failedDocumentIds: z.array(z.string()),
    createdAt: z.iso.datetime(),
    /** When it ended; empty until then. */
    endedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'StartedPluginJobRun' });
export type StartedPluginJobRun = z.infer<typeof StartedPluginJobRun>;
