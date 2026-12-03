import type { Locator } from '@playwright/test';

/**
 * Where a click on a document's row opens its details panel: its Type cell (shown from `md` up),
 * away from its title, a link to its document page that a long title stretches under the middle of
 * the first cell, its tile's select box and its icon buttons. Kept apart from `plugins.ts`, which
 * reads the browser tests' sign-in settings, so the guide's picture run can use it without them.
 */
export const besideTitle = (row: Locator) => row.getByRole('cell').nth(1);
