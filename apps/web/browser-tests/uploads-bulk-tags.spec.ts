import { realPdf } from '@paperstack/config/test-files';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import { signInOncePerFile } from './stack';

// Runs after the tags test (files run in name order), which leaves "Invoice" on "Water bill" and
// renames "Acme" to "Acme Corp", and before the Viewer tests. Walks bulk tagging and the tag filter
// as the Owner, in a folder of its own so "select all" picks only this walk's documents: tag two
// documents at once, create a tag inline, finish a half-on tag, filter by a row's chip and by the
// filter field, take a tag off in bulk until nothing matches, and clear the filter. It deletes the
// folder at the end, so the Viewer tests find the folders as the folders test left them.

signInOncePerFile();

const folder = 'Bulk tagging';
const titles = ['Bill A', 'Bill B', 'Bill C'];

const tree = (page: Page) => page.getByRole('navigation', { name: 'Folders' });
const rowOf = (page: Page, title: string) =>
  page.locator('[data-document]').filter({ hasText: title });
const rows = (page: Page) => page.locator('[data-document]');
/** The tag chips the row shows (each chip carries its name as its hover text). */
const chipsOf = (row: Locator) => row.locator('span[title]:visible');
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Selected documents' });
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** Opens Tags ▾ in the selection bar and gives back the grid of tag chips. */
async function openPicker(page: Page): Promise<Locator> {
  const grid = page.getByRole('group', { name: 'Tags' });
  await clickUntil(bar(page).getByRole('button', { name: 'Tags' }), grid);
  return grid;
}

/** The picker's chip for `name`, a checkbox that is on all, some (mixed) or none of the picks. */
const chip = (grid: Locator, name: string) =>
  grid.getByRole('checkbox', { name: new RegExp(`^${name}( ?\\d+/\\d+)?$`) });

test('the Owner tags documents in bulk, creates a tag inline, filters by tags through a row chip and the field, and takes a tag off until nothing matches', async ({
  page,
}) => {
  await clickUntil(
    page.getByRole('button', { name: 'New', exact: true }),
    page.getByRole('menuitem', { name: 'New folder' }),
  );
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  const dialog = page.getByRole('dialog', { name: 'New folder' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill(folder);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  await tree(page).getByRole('link', { name: folder, exact: true }).click();
  await expect(page.getByRole('heading', { name: folder, level: 1 })).toBeVisible();

  const files = titles.map((title) => ({
    name: `${title}.pdf`,
    mimeType: 'application/pdf',
    buffer: realPdf(1024),
  }));
  await chooseFiles(page.getByRole('button', { name: `Upload to ${folder}`, exact: true }), files);
  for (const title of titles) await expect(rowOf(page, title)).toBeVisible();
  await expect(rows(page)).toHaveCount(3);

  // Two selected: add "Invoice", then create "Acme" and add it in the same step.
  await page.getByRole('checkbox', { name: 'Select Bill A' }).check();
  await page.getByRole('checkbox', { name: 'Select Bill B' }).check();
  await expect(bar(page)).toContainText('2 selected');
  let grid = await openPicker(page);
  await expect(page.getByText('Click a tag to put it on all 2.')).toBeVisible();
  await chip(grid, 'Invoice').click();
  await expect(toast(page, 'Added Invoice to 2 documents')).toBeVisible();
  await expect(chip(grid, 'Invoice')).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('searchbox', { name: 'Find or create a tag' }).fill('Acme');
  await grid.getByRole('button', { name: 'Create "Acme" and add' }).click();
  await expect(toast(page, 'Created Acme and added it to 2 documents')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chipsOf(rowOf(page, 'Bill A'))).toHaveText(['Acme', 'Invoice']);
  await expect(chipsOf(rowOf(page, 'Bill B'))).toHaveText(['Acme', 'Invoice']);
  await expect(chipsOf(rowOf(page, 'Bill C'))).toHaveCount(0);

  // All three selected: "Invoice" is on 2 of 3; one click puts it on all of them.
  await bar(page).getByRole('checkbox', { name: 'Select all loaded' }).check();
  await expect(bar(page)).toContainText('3 selected');
  grid = await openPicker(page);
  await expect(chip(grid, 'Invoice')).toHaveAttribute('aria-checked', 'mixed');
  await expect(chip(grid, 'Invoice')).toContainText('2/3');
  await chip(grid, 'Invoice').click();
  await expect(toast(page, 'Added Invoice to 3 documents')).toBeVisible();
  await expect(chip(grid, 'Invoice')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(chipsOf(rowOf(page, 'Bill C'))).toHaveText(['Invoice']);

  // A row's chip filters the list by its tag, in the address, and drops the selection.
  await rowOf(page, 'Bill C').getByRole('button', { name: 'Filter by Invoice' }).click();
  await expect(page).toHaveURL(/\/folders\/[0-9a-f-]+\?tag=[0-9a-f-]+$/);
  await expect(bar(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(3);
  await page.reload();
  await expect(page).toHaveURL(/\?tag=[0-9a-f-]+$/);
  const chosen = page.getByRole('list', { name: 'Filtered by' });
  await expect(chosen.getByRole('listitem')).toHaveText(['Invoice']);
  await expect(rows(page)).toHaveCount(3);

  // "Acme" from the filter field narrows the list to the two documents with both tags.
  const field = page.getByRole('combobox', { name: 'Filter by tag or field' });
  await field.fill('Acme');
  await page.getByRole('option', { name: 'Acme', exact: true }).click();
  // The drop-down stays open for more (tags and fields); Esc puts it away.
  await field.press('Escape');
  await expect(page).toHaveURL(/\?tag=[0-9a-f-]+&tag=[0-9a-f-]+$/);
  await expect(chosen.getByRole('listitem')).toHaveText(['Invoice', 'Acme']);
  await expect(rows(page)).toHaveCount(2);

  // Taking "Acme" off both keeps them, dimmed, until the selection is cleared; then none match.
  await page.getByRole('checkbox', { name: 'Select Bill A' }).check();
  await bar(page).getByRole('checkbox', { name: 'Select all loaded' }).check();
  await expect(bar(page)).toContainText('2 selected');
  grid = await openPicker(page);
  await expect(chip(grid, 'Acme')).toHaveAttribute('aria-checked', 'true');
  await chip(grid, 'Acme').click();
  await expect(toast(page, 'Removed Acme from 2 documents')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).getByText('no longer matches')).toHaveCount(2);
  await bar(page).getByRole('button', { name: 'Clear' }).click();
  await expect(rows(page)).toHaveCount(0);
  // The note under the list, apart from the filter field's own chips above it.
  const note = page.getByRole('main').getByText('No documents have all these tags');
  await expect(note).toBeVisible();
  const empty = note.locator('..');
  await expect(empty.getByRole('list', { name: 'Filtered by' })).toContainText('Acme');

  await empty.getByRole('button', { name: 'Clear the filter' }).click();
  await expect(page).toHaveURL(/\/folders\/[0-9a-f-]+$/);
  await expect(rows(page)).toHaveCount(3);
  await expect(chipsOf(rowOf(page, 'Bill A'))).toHaveText(['Invoice']);

  await tree(page)
    .getByRole('button', { name: `More actions for ${folder}`, exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('alertdialog', { name: `Delete folder '${folder}'?` });
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL('/');
  await expect(tree(page).getByRole('link', { name: folder, exact: true })).toHaveCount(0);
});
