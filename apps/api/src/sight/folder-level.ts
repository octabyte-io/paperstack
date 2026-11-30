import { z } from 'zod';
import { defaultLevels, folderLevels } from '../database/schema/index.js';

// Apart from the level refusal: problems carry folders, whose schema needs this, so the refusal's
// module (which needs problems) would load in a circle.

/**
 * What one person may do inside one folder, each level including every level before it: `view`,
 * `download`, `upload`, `edit`, `delete` or `manage` (Manage access).
 */
export const FolderLevel = z.enum(folderLevels).meta({ id: 'FolderLevel' });

/**
 * What everyone gets in a folder that doesn't name them, and at the top: `view`, `download`,
 * `upload`, `edit` or `delete`. Never `manage`: nobody changes access just by being in the
 * organization.
 */
export const DefaultLevel = z.enum(defaultLevels).meta({ id: 'DefaultLevel' });
