import { z } from 'zod';
import { defaultLevels } from '../database/schema/index.js';
import { changesOf, eventShape, Id } from './event-shape-parts.js';

// The shapes of organization events, oldest version first per name: one for setting the
// organization up, and one event for every change to its settings.

export const organizationEventShapes = {
  'organization.created': [
    eventShape({
      subject: 'organization',
      meaning: 'The organization was set up, with its first Owner as the doer.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'organization.updated': [
    eventShape({
      subject: 'organization',
      meaning:
        "The organization's settings changed: its name, slug, Default level or logo (logoId empty once the logo is removed).",
      data: z.strictObject({
        changes: changesOf({
          name: z.string(),
          slug: z.string(),
          defaultLevel: z.enum(defaultLevels),
          logoId: Id.nullable(),
        }),
      }),
      example: { changes: { name: { from: 'Acme', to: 'Acme Ltd' } } },
    }),
  ],
} as const;
