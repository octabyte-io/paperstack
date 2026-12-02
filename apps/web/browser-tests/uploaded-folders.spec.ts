import { realPdf } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import { besideTitle } from './plugins';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order) and before the Viewer tests, which find
// the "Receipts" folder it leaves at the top. Walks the folders demo as the Owner: make "Invoices"
// and "2026" inside it, upload into "2026", move the document to the top and Undo, rename "2026",
// see Move to… refuse to put "Invoices" inside its own folder, then delete "Invoices" with
// everything in it, its document going to the trash.

signInOncePerFile();

const tree = (page: Page) => page.getByRole('navigation', { name: 'Folders' });

/** Names the folder in the New folder dialog already open, and makes it. */
async function nameNewFolder(page: Page, name: string, place: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'New folder' });
  await expect(dialog).toContainText(place);
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tree(page).getByRole('link', { name, exact: true })).toBeVisible();
}

/** Opens the ⋯ menu of `folder`'s branch in the sidebar tree and picks `item`. */
async function folderMenu(page: Page, folder: string, item: string): Promise<void> {
  await tree(page)
    .getByRole('button', { name: `More actions for ${folder}`, exact: true })
    .click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('the Owner makes "Invoices" and "2026" inside it, uploads into "2026", moves the document with Undo, renames "2026", can\'t move "Invoices" into it, and deletes "Invoices" to the trash', async ({
  page,
}) => {
  await clickUntil(
    page.getByRole('button', { name: 'New', exact: true }),
    page.getByRole('menuitem', { name: 'New folder' }),
  );
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  await nameNewFolder(page, 'Invoices', 'At the top of Documents');
  await page.getByRole('button', { name: 'New folder at the top' }).click();
  await nameNewFolder(page, 'Receipts', 'At the top of Documents');
  const table = page.getByRole('table', { name: 'Documents' });
  await expect(table.locator('[data-folder]').getByRole('link')).toHaveText([
    'Invoices',
    'Receipts',
  ]);

  await table.getByRole('link', { name: 'Invoices', exact: true }).click();
  await expect(page).toHaveURL(/\/folders\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { name: 'Invoices', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'New folder in Invoices' }).click();
  await nameNewFolder(page, '2026', 'In Invoices');
  await table.getByRole('link', { name: '2026', exact: true }).click();
  await expect(page.getByRole('heading', { name: '2026', level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Folder trail' })).toContainText('Invoices');
  await expect(page.getByText('Nothing here yet · uploads land in 2026')).toBeVisible();

  const file = { name: 'Gas bill.pdf', mimeType: 'application/pdf', buffer: realPdf(2048) };
  await chooseFiles(page.getByRole('button', { name: 'Upload to 2026', exact: true }), file);
  const row = page.locator('[data-document]').filter({ hasText: 'Gas bill' });
  await expect(row).toBeVisible();
  await expect(page.getByText('1 document · uploads land in 2026')).toBeVisible();

  // To the top from the details panel's Folder field, then back with Undo.
  await besideTitle(row).click();
  const panel = page.getByRole('dialog', { name: 'Details for Gas bill' });
  const folderField = panel.getByRole('region', { name: 'Folder' });
  // The › between the trail's steps is hidden from screen readers.
  const picker = folderField.getByRole('button', { name: 'Invoices 2026', exact: true });
  await expect(picker).toBeVisible();
  await picker.click();
  await folderField.getByRole('treeitem', { name: 'No folder', exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(folderField.getByRole('button', { name: 'No folder' })).toBeVisible();
  const moved = page.getByRole('status').filter({ hasText: 'Moved Gas bill to Documents' });
  await moved.getByRole('button', { name: 'Undo' }).click();
  await expect(row).toBeVisible();
  await expect(picker).toBeVisible();
  await panel.getByRole('button', { name: 'Close details' }).click();

  await folderMenu(page, '2026', 'Rename');
  const rename = page.getByRole('dialog', { name: 'Rename folder' });
  const nameBox = rename.getByRole('textbox', { name: 'Name' });
  await expect(nameBox).toHaveValue('2026');
  await nameBox.fill('Paid 2026');
  await rename.getByRole('button', { name: 'Rename' }).click();
  await expect(rename).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Paid 2026', level: 1 })).toBeVisible();
  await expect(tree(page).getByRole('link', { name: 'Paid 2026', exact: true })).toBeVisible();

  // "Invoices" can't go into its own subfolder: the row is greyed and Move here stays off.
  await folderMenu(page, 'Invoices', 'Move to…');
  const move = page.getByRole('dialog', { name: 'Move to…' });
  const search = move.getByRole('combobox', { name: 'Search folders' });
  await search.fill('2026');
  const inside = move.getByRole('treeitem', { name: /^Paid 2026/ });
  await expect(inside).toHaveAttribute('aria-disabled', 'true');
  await expect(inside).toContainText('Inside this folder');
  await search.press('ArrowDown');
  await expect(inside).toHaveAttribute('aria-selected', 'true');
  await expect(move.getByRole('button', { name: 'Move here' })).toBeDisabled();
  await expect(move).toContainText("Can't move here: inside this folder");
  await move.getByRole('button', { name: 'Cancel' }).click();
  await expect(move).toHaveCount(0);

  await folderMenu(page, 'Invoices', 'Delete');
  const confirm = page.getByRole('alertdialog', { name: "Delete folder 'Invoices'?" });
  await expect(confirm).toContainText(
    'Its 1 subfolder is deleted too, and its 1 document moves to the trash.',
  );
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(confirm).toHaveCount(0);
  // The page showed a folder inside "Invoices", so it goes up to the top.
  await expect(page).toHaveURL('/');
  await expect(tree(page).getByRole('link')).toHaveText(['Receipts']);

  await page.getByRole('complementary').getByRole('link', { name: 'Trash', exact: true }).click();
  await expect(page).toHaveURL('/trash');
  await expect(page.getByRole('button', { name: 'Restore Gas bill' })).toBeVisible();
});
