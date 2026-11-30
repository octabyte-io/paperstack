import { z } from 'zod';
import { scopes } from '../roles/scopes.js';
import { changesOf, eventShape } from './event-shape-parts.js';

// The shapes of plugin events (ADR 0077), oldest version first per name. Their subject is the
// plugin, by its fixed name. No scope covers them, so plugins never hear them.

export const pluginEventShapes = {
  'plugin.installed': [
    eventShape({
      subject: 'plugin',
      meaning:
        'A plugin was installed in the organization (off until it is turned on), at version, picking up the data it kept there from an earlier install or not.',
      data: z.strictObject({ version: z.string(), keptData: z.boolean() }),
      example: { version: '1.0.0', keptData: false },
    }),
  ],
  'plugin.enabled': [
    eventShape({
      subject: 'plugin',
      meaning:
        'A plugin was turned on in the organization, with every scope approved for it by then.',
      data: z.strictObject({ approvedScopes: z.array(z.enum(scopes)) }),
      example: { approvedScopes: ['documents:read'] },
    }),
  ],
  'plugin.disabled': [
    eventShape({
      subject: 'plugin',
      meaning:
        'A plugin was turned off in the organization, holding off the running plugins that needed it, directly or down a chain, if any.',
      data: z.strictObject({
        /** Each running plugin it held off, nearest first; empty when none needed it. */
        heldOffDependents: z.array(z.strictObject({ name: z.string(), displayName: z.string() })),
      }),
      example: { heldOffDependents: [{ name: 'summaries', displayName: 'Summaries' }] },
    }),
    // Version 2 drops each dependent's display name, as event data never holds names of things.
    eventShape({
      subject: 'plugin',
      meaning:
        'A plugin was turned off in the organization, holding off the running plugins that needed it, directly or down a chain, if any, each by its fixed name.',
      data: z.strictObject({
        /** The fixed name of each running plugin it held off, nearest first; empty when none needed it. */
        heldOffDependents: z.array(z.string()),
      }),
      example: { heldOffDependents: ['summaries'] },
    }),
  ],
  'plugin.uninstalled': [
    eventShape({
      subject: 'plugin',
      meaning:
        'A plugin was uninstalled from the organization, with its approval, and its own data was kept, deleted for good, or none, as it kept no data.',
      data: z.strictObject({ data: z.enum(['kept', 'deleted', 'none']) }),
      example: { data: 'kept' },
    }),
  ],
  'plugin.data_deleted': [
    eventShape({
      subject: 'plugin',
      meaning:
        'The data an uninstalled plugin kept in the organization was deleted for good, after it was uninstalled keeping it.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'plugin.updated': [
    eventShape({
      subject: 'plugin',
      meaning:
        'An installed plugin changed: PaperStack took in the new version (newer or older) found in its folder at start-up, dropping the scopes that version no longer asks for; or an Owner or Admin approved the new scopes a version asks for.',
      data: z.strictObject({
        changes: changesOf({ version: z.string(), approvedScopes: z.array(z.enum(scopes)) }),
      }),
      example: { changes: { version: { from: '1.0.0', to: '1.1.0' } } },
    }),
  ],
} as const;
