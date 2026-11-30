import { expect, test } from '@playwright/test';
import {
  documentTitle,
  fieldNames,
  lineOf,
  newField,
  openFieldsCard,
  openFieldsPage,
} from './fields';
import { sidebarLink, signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order) on their "Water bill", and before the
// Viewer tests, which find its values. Walks the fields demo as the Owner: make "Invoice Number"
// (Text) and "Amount" (Number) in Settings › Fields, fill both in the details panel, see them kept
// after a reload, have a bad number refused, rename Amount to "Total", move it up, and delete an
// unused field.

signInOncePerFile();

test('the Owner makes "Invoice Number" and "Amount", fills them on "Water bill", has "12abc" refused, renames and moves a field, and deletes an unused one', async ({
  page,
}) => {
  await openFieldsPage(page);
  await newField(page, 'Invoice Number', 'Text');
  await newField(page, 'Amount', 'Number');
  await expect(fieldNames(page)).toHaveText(['Invoice Number', 'Amount']);

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  let card = await openFieldsCard(page);
  await expect(lineOf(card, 'Invoice Number')).toContainText('Add');
  await expect(lineOf(card, 'Amount')).toContainText('Add');

  await card.getByRole('button', { name: 'Edit invoice number' }).click();
  await card.getByRole('textbox', { name: 'Invoice Number' }).fill('INV-0042');
  await card.getByRole('textbox', { name: 'Invoice Number' }).press('Enter');
  await expect(lineOf(card, 'Invoice Number')).toContainText('INV-0042');

  await card.getByRole('button', { name: 'Edit amount' }).click();
  const amountBox = card.getByRole('textbox', { name: 'Amount' });
  await amountBox.fill('1,234.50');
  await expect(card).toContainText('Shows as 1,234.50');
  await amountBox.press('Enter');
  await expect(amountBox).toHaveCount(0);
  await expect(lineOf(card, 'Amount')).toContainText('1,234.50');

  // Both values come back from the api after a reload.
  await page.reload();
  card = await openFieldsCard(page);
  await expect(lineOf(card, 'Invoice Number').getByRole('definition')).toHaveText('INV-0042');
  await expect(lineOf(card, 'Amount').getByRole('definition')).toHaveText('1,234.50');

  // A bad number keeps the box open with the reason; Esc closes it and keeps the saved value.
  await card.getByRole('button', { name: 'Edit amount' }).click();
  await expect(amountBox).toHaveValue('1,234.50');
  await amountBox.fill('12abc');
  await amountBox.press('Enter');
  await expect(card.getByRole('alert')).toHaveText('Must be a number.');
  await expect(amountBox).toHaveValue('12abc');
  await amountBox.press('Escape');
  await expect(amountBox).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: `Details for ${documentTitle}` })).toBeVisible();
  await expect(lineOf(card, 'Amount').getByRole('definition')).toHaveText('1,234.50');
  await page.keyboard.press('Escape');

  await openFieldsPage(page);
  await page.getByRole('button', { name: 'Rename Amount', exact: true }).click();
  const nameBox = page.getByRole('textbox', { name: 'Field name' });
  await expect(nameBox).toHaveValue('Amount');
  await nameBox.fill('Total');
  await nameBox.press('Enter');
  await expect(nameBox).toHaveCount(0);
  await expect(fieldNames(page)).toHaveText(['Invoice Number', 'Total']);

  await sidebarLink(page, 'Documents').click();
  card = await openFieldsCard(page);
  await expect(lineOf(card, 'Total').getByRole('definition')).toHaveText('1,234.50');
  await expect(card.locator('dt')).toHaveText(['Invoice Number', 'Total']);
  await page.keyboard.press('Escape');

  await openFieldsPage(page);
  await page.getByRole('button', { name: 'More for Total' }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await expect(fieldNames(page)).toHaveText(['Total', 'Invoice Number']);
  // The new order was saved, not only shown.
  await page.reload();
  await expect(fieldNames(page)).toHaveText(['Total', 'Invoice Number']);

  await newField(page, 'Notes', 'Text');
  await expect(fieldNames(page)).toHaveText(['Total', 'Invoice Number', 'Notes']);
  await page.getByRole('button', { name: 'More for Notes' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('alertdialog', { name: "Delete the field 'Notes'?" });
  await expect(confirm).toContainText('No documents have a value for it.');
  await confirm.getByRole('button', { name: 'Delete field' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(fieldNames(page)).toHaveText(['Total', 'Invoice Number']);

  await sidebarLink(page, 'Documents').click();
  card = await openFieldsCard(page);
  await expect(card.locator('dt')).toHaveText(['Total', 'Invoice Number']);
});
