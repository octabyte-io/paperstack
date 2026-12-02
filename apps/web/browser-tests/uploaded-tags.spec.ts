import { expect, type Locator, type Page, test } from '@playwright/test';
import { clickUntil } from './click-until';
import { besideTitle } from './plugins';
import { sidebarLink, signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order) on their "Water bill", and before the
// Viewer tests, which find its tags. Walks the tags demo as the Owner: make a tag on the Tags page,
// add it and create another in the details panel, rename, remove with Undo, and delete an unused tag.

signInOncePerFile();

const documentTitle = 'Water bill';

/** The tag chips the row shows (each chip carries its name as its hover text). */
const chipsOf = (row: Locator) => row.locator('span[title]:visible');

async function openTagsPage(page: Page): Promise<void> {
  await sidebarLink(page, 'Tags').click();
  await expect(page).toHaveURL('/tags');
  await expect(page.getByRole('heading', { name: 'Tags', level: 1 })).toBeVisible();
}

/** Makes a tag from "New tag" on the Tags page, in `color`. */
async function newTag(page: Page, name: string, color: string): Promise<void> {
  const nameBox = page.getByRole('textbox', { name: 'Tag name' });
  await clickUntil(page.getByRole('button', { name: 'New tag', exact: true }), nameBox);
  await nameBox.fill(name);
  await page.getByRole('radiogroup', { name: 'Color' }).getByRole('radio', { name: color }).click();
  await nameBox.press('Enter');
  await expect(nameBox).toHaveCount(0);
}

const tagRow = (page: Page, name: string) =>
  page
    .getByRole('table', { name: 'Tags' })
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: `Rename ${name}`, exact: true }) });

test('the Owner makes "Invoice", adds it and a new "Acme" in the panel, renames, removes with Undo, and deletes an unused tag', async ({
  page,
}) => {
  await openTagsPage(page);
  await newTag(page, 'Invoice', 'green');
  await expect(tagRow(page, 'Invoice')).toContainText('No documents');

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  const row = page.locator('[data-document]').filter({ hasText: documentTitle });
  await besideTitle(row).click();
  const panel = page.getByRole('dialog', { name: `Details for ${documentTitle}` });
  const tags = panel.getByRole('region', { name: 'Tags' });
  const box = tags.getByRole('combobox', { name: 'Add a tag' });
  await expect(tags).toContainText('Tags · 0');

  await box.fill('inv');
  await tags.getByRole('option', { name: 'Invoice', exact: true }).click();
  await expect(tags.getByRole('button', { name: 'Remove Invoice' })).toBeVisible();

  await box.fill('Acme');
  await tags.getByRole('option', { name: "Create 'Acme'" }).click();
  const making = tags.getByRole('group', { name: 'New tag' });
  await expect(making.getByRole('textbox', { name: 'Name' })).toHaveValue('Acme');
  await making.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(making).toHaveCount(0);
  await expect(tags).toContainText('Tags · 2');
  await expect(chipsOf(row)).toHaveText(['Acme', 'Invoice']);

  await panel.getByRole('button', { name: 'Close details' }).click();
  await openTagsPage(page);
  await expect(tagRow(page, 'Acme')).toContainText('1 document');
  await page.getByRole('button', { name: 'Rename Acme', exact: true }).click();
  const nameBox = page.getByRole('textbox', { name: 'Tag name' });
  await expect(nameBox).toHaveValue('Acme');
  await nameBox.fill('Acme Corp');
  await nameBox.press('Enter');
  await expect(tagRow(page, 'Acme Corp')).toContainText('1 document');

  await sidebarLink(page, 'Documents').click();
  await expect(chipsOf(row)).toHaveText(['Acme Corp', 'Invoice']);

  // One Backspace in the empty box removes the last tag; Undo puts it back.
  await besideTitle(row).click();
  await box.focus();
  await box.press('Backspace');
  await expect(chipsOf(row)).toHaveText(['Acme Corp']);
  const removed = page.getByRole('status').filter({ hasText: "Removed 'Invoice'" });
  await removed.getByRole('button', { name: 'Undo' }).click();
  await expect(tags.getByRole('button', { name: 'Remove Invoice' })).toBeVisible();
  await expect(chipsOf(row)).toHaveText(['Acme Corp', 'Invoice']);
  await panel.getByRole('button', { name: 'Close details' }).click();

  await openTagsPage(page);
  await newTag(page, 'Draft', 'gray');
  await page.getByRole('button', { name: 'More for Draft' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('alertdialog', { name: "Delete the tag 'Draft'?" });
  await expect(confirm).toContainText("It isn't on any documents. This can't be undone.");
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(tagRow(page, 'Draft')).toHaveCount(0);
  await expect(tagRow(page, 'Invoice')).toContainText('1 document');
});
