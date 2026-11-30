import { readFile } from 'node:fs/promises';
import { realPdf, transparentPng } from '@paperstack/config/test-files';
import { expect, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), as the Owner on a freshly uploaded file
// of its own: adding versions from the details panel, and seeing and downloading them.

signInOncePerFile();

test('a new version from the details panel: its toast opens the history, the row follows the new file, v1 still downloads, a cut upload is retried, and one closed mid-upload carries on in the upload panel', async ({
  page,
}) => {
  const original = realPdf(3072);
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: 'Lease.pdf', mimeType: 'application/pdf', buffer: original },
  ]);
  const row = page
    .locator('[data-document]')
    .filter({ has: page.getByTitle('Lease', { exact: true }) });
  await expect(row).toHaveCount(1);
  await row.getByRole('cell').first().click();
  const panel = page.getByRole('dialog', { name: 'Details for Lease' });
  const popUp = page.getByRole('dialog', { name: 'Upload new version' });
  const scan = { name: 'Lease scan.png', mimeType: 'image/png', buffer: await transparentPng() };

  await panel.getByRole('button', { name: 'Upload new version' }).click();
  await popUp.getByLabel('What changed? (optional)').fill('Signed copy');
  await chooseFiles(popUp.getByRole('button', { name: /Choose a file/ }), [scan]);
  await popUp.getByRole('button', { name: 'Upload' }).click();

  const toast = page.getByRole('status').filter({ hasText: 'Version 2 uploaded' });
  await expect(toast).toBeVisible();
  await expect(popUp).toHaveCount(0);
  await expect(row.getByText('v2', { exact: true })).toBeVisible();
  await expect(row.getByRole('cell').nth(1)).toHaveText('PNG image');
  await expect(panel.getByText('Lease.png', { exact: true })).toBeVisible();

  await toast.getByRole('button', { name: 'History' }).click();
  const history = panel.getByRole('region', { name: 'Version history' });
  const versions = history.getByRole('listitem');
  await expect(versions).toHaveCount(2);
  await expect(versions.first()).toContainText('Version 2');
  await expect(versions.first()).toContainText('Current');
  await expect(versions.first()).toContainText('Signed copy');
  await expect(versions.last()).toContainText('Version 1');

  const saving = page.waitForEvent('download');
  await history.getByRole('link', { name: 'Download version 1' }).click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe('Lease.pdf');
  expect((await readFile(await download.path())).equals(original)).toBe(true);

  // The connection is cut once, mid-upload: Retry sends the same file and note again. (A file of
  // its own: the scan again would be stopped as the same file as the current version.)
  await page.route('**/api/v1/documents/*/versions', (route) => route.abort('connectionreset'), {
    times: 1,
  });
  await panel.getByRole('button', { name: 'Upload new version' }).click();
  await chooseFiles(popUp.getByRole('button', { name: /Choose a file/ }), [
    { name: 'Lease final.pdf', mimeType: 'application/pdf', buffer: realPdf(3072) },
  ]);
  await popUp.getByRole('button', { name: 'Upload' }).click();
  await expect(popUp).toContainText('the connection dropped');
  await popUp.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 3 uploaded' })).toBeVisible();
  await expect(row.getByText('v3', { exact: true })).toBeVisible();

  // Closing the pop-up mid-upload hands the upload to the upload panel, which carries it on.
  const uploads = page.getByRole('region', { name: 'Uploads' });
  // The panel holding the first upload closes by itself a few seconds after it finished.
  await expect(uploads).toHaveCount(0, { timeout: 10_000 });
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route('**/api/v1/documents/*/versions', async (route) => {
    await held;
    await route.continue();
  });
  await panel.getByRole('button', { name: 'Upload new version' }).click();
  await chooseFiles(popUp.getByRole('button', { name: /Choose a file/ }), [
    { name: 'Lease signed.pdf', mimeType: 'application/pdf', buffer: realPdf(3072) },
  ]);
  await popUp.getByRole('button', { name: 'Upload' }).click();
  await expect(popUp.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popUp).toHaveCount(0);
  await expect(uploads).toContainText('0 of 1 uploaded');
  letGo();
  await expect(page.getByRole('status').filter({ hasText: 'Version 4 uploaded' })).toBeVisible();
  await expect(row.getByText('v4', { exact: true })).toBeVisible();
});
