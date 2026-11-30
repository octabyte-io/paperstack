import { pluginCallLimits } from '@paperstack/limits';
import { z } from 'zod';
import { PluginKey, PluginParams } from './plugins.schemas.js';

/** The path of one of a plugin's calls: the plugin's fixed name and the call's key. */
export const PluginCallParams = z.strictObject({
  plugin: PluginParams.shape.name,
  call: PluginKey,
});
export type PluginCallParams = z.infer<typeof PluginCallParams>;

/**
 * What a plugin call runs on: a document for a document call, none for a settings call, and the
 * input from the plugin's own screen.
 */
export const RunPluginCallInput = z
  .strictObject({
    // No format check on purpose: a malformed id answers 404 like a hidden one (not 400), so
    // document ids can't be probed. The service checks the format, and that it is sent exactly
    // for a document call.
    documentId: z
      .string()
      .optional()
      .describe(
        'The id of the document a document call runs on; left out for a settings call, which runs on no document.',
      ),
    input: z
      .json()
      .optional()
      .refine(
        (input) =>
          Buffer.byteLength(JSON.stringify(input ?? null)) <= pluginCallLimits.mostInputBytes,
        `Must be at most ${String(pluginCallLimits.mostInputBytes / 1024)} KB as JSON.`,
      )
      .describe(
        'Plain JSON for the plugin’s call, from the plugin’s own screen, at most 64 KB as JSON text; null when left out.',
      ),
  })
  .meta({ id: 'RunPluginCallInput' });
export type RunPluginCallInput = z.infer<typeof RunPluginCallInput>;

/** One plugin fact line as its call's answer gives it (ADR 0107). */
const PluginFactLine = z
  .union([
    z.strictObject({
      value: z
        .string()
        .nullable()
        .describe(
          'The line’s text: one line of plain text, at most 200 characters; null hides the line.',
        ),
    }),
    z.strictObject({
      failed: z
        .literal(true)
        .describe(
          'The answer gave this line a value that is missing, not text or null, longer than 200 characters or more than one line: the line shows that the plugin couldn’t answer.',
        ),
    }),
  ])
  .meta({ id: 'PluginFactLine' });

/** The plugin fact lines a call answers, by line key. */
export const PluginFactLines = z.record(z.string(), PluginFactLine);
export type PluginFactLines = z.infer<typeof PluginFactLines>;

/** What a plugin call answered. */
export const PluginCallAnswer = z
  .object({
    answer: z.json().describe('The plugin’s answer, plain JSON for its own screen.'),
    facts: PluginFactLines.optional().describe(
      'Given only for a call that fact lines of the plugin name: each of those lines by its key, judged on its own from the answer, so one bad value never affects another line.',
    ),
  })
  .meta({ id: 'PluginCallAnswer' });
export type PluginCallAnswer = z.infer<typeof PluginCallAnswer>;
