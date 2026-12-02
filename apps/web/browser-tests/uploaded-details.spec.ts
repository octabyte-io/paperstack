import { realPdf } from '@paperstack/config/test-files';
import { expect, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import { besideTitle } from './plugins';
import { owner, signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), on its own freshly uploaded file, so the
// documents the upload and Viewer tests look at stay as they are.

signInOncePerFile();

test('the Owner edits the title in place in the details panel, then renames the file name on the document page and downloads it under the new name', async ({
  page,
}) => {
  const file = { name: 'scan_0042.pdf', mimeType: 'application/pdf', buffer: realPdf(2048) };
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), file);
  const row = page.locator('[data-document]').filter({ hasText: 'scan_0042' });
  await expect(row).toBeVisible();
  const documentId = await row.getAttribute('data-document');
  const rows = page.locator('[data-document]');
  const order = await rows.evaluateAll((all) => all.map((each) => each.dataset['document']));

  await besideTitle(row).click();
  const panel = page.getByRole('dialog', { name: /^Details for / });
  await panel.getByRole('button', { name: 'Edit title' }).click();
  const titleBox = panel.getByRole('textbox', { name: 'Title' });
  await expect(titleBox).toHaveValue('scan_0042');
  await titleBox.fill('   ');
  await titleBox.press('Enter');
  await expect(panel.getByRole('alert')).toHaveText("The title can't be empty");
  await titleBox.press('Escape');
  await expect(titleBox).toHaveCount(0);
  await expect(panel).toBeVisible();

  await panel.getByRole('button', { name: 'Edit title' }).click();
  await titleBox.fill('March electricity bill');
  await titleBox.press('Enter');
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('March electricity bill');
  await expect(panel).toContainText(`Edited just now by ${owner.name}`);
  const edited = page.locator(`[data-document="${documentId ?? ''}"]`);
  // The row's title line (its first cell also holds the phone-only type, size and uploader line).
  await expect(edited.getByTitle('March electricity bill', { exact: true })).toHaveText(
    'March electricity bill',
  );
  await expect(edited).toHaveClass(/animate-fresh/);
  expect(await rows.evaluateAll((all) => all.map((each) => each.dataset['document']))).toEqual(
    order,
  );

  // The file name is on the document page, which Open details opens.
  await panel.getByRole('link', { name: 'Open details' }).click();
  await expect(page).toHaveURL(`/documents/${documentId ?? ''}`);
  const main = page.getByRole('main');
  const details = main.getByRole('tabpanel', { name: 'Details' });
  const fileNameBox = details.getByRole('textbox', { name: 'File name' });
  await clickUntil(details.getByRole('button', { name: 'Edit file name' }), fileNameBox);
  await expect(fileNameBox).toHaveValue('scan_0042');
  await expect(fileNameBox.locator('..')).toContainText('.pdf');
  await fileNameBox.fill('Electricity March');
  // Clicking away saves, as Enter does (the header's version pill, which does nothing).
  await main.locator('header').getByText('v1', { exact: true }).click();
  await expect(fileNameBox).toHaveCount(0);
  await expect(details.getByText('Electricity March.pdf', { exact: true })).toBeVisible();

  const saving = page.waitForEvent('download');
  await main
    .locator('header')
    .getByRole('link', { name: 'Download March electricity bill' })
    .click();
  expect((await saving).suggestedFilename()).toBe('Electricity March.pdf');
});
