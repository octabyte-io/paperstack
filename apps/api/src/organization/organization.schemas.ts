import { z } from 'zod';
import { Name } from '../setup/setup.schemas.js';
import { DefaultLevel } from '../sight/folder-level.js';
import { Slug } from './slug.js';

/** The organization as its settings page shows it. */
export const OrganizationSettings = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    /** Where the organization's logo is fetched from; `null` when it has none. */
    logoUrl: z.string().nullable(),
    /** What everyone gets in a folder that doesn't name them, and at the top; starts at `delete`. */
    defaultLevel: DefaultLevel,
  })
  .meta({ id: 'OrganizationSettings' });

export type OrganizationSettings = z.infer<typeof OrganizationSettings>;

/** A change to the organization's settings: only the fields sent change. */
export const ChangeOrganizationInput = z.strictObject({
  /** Trimmed; 1 to 100 characters, as at setup. Renaming never changes the slug. */
  name: Name.optional(),
  /** Lowercase letters, digits and single dashes; 3 to 50 characters; not a reserved word. */
  slug: Slug.optional(),
  /**
   * `view` to `delete`; `manage` is refused. Applies at once wherever the Default level is used,
   * leaving limited folders and the people named on folders as they are.
   */
  defaultLevel: DefaultLevel.optional(),
});

export type ChangeOrganizationInput = z.infer<typeof ChangeOrganizationInput>;
