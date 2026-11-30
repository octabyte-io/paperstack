import { readFile } from 'node:fs/promises';
import { realPdf } from '@paperstack/config/test-files';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), as the Owner on a freshly uploaded file
// of its own: restoring an older version from the Versions tab, then Undo, and once at phone size.
// The Viewer's browser test later finds this document's history with no Restore button.

signInOncePerFile();

/** Adds `buffer` as the document's next version through the panel's "Upload new version" pop-up. */
async function addVersion(page: Page, panel: Locator, name: string, buffer: Buffer) {
  const popUp = page.getByRole('dialog', { name: 'Upload new version' });
  await panel.getByRole('button', { name: 'Upload new version' }).click();
  await chooseFiles(popUp.getByRole('button', { name: /Choose a file/ }), [
    { name, mimeType: 'application/pdf', buffer },
  ]);
  await popUp.getByRole('button', { name: 'Upload' }).click();
  await expect(popUp).toHaveCount(0);
}

/** The bytes `link` downloads when clicked. */
async function downloaded(page: Page, link: Locator): Promise<Buffer> {
  const saving = page.waitForEvent('download');
  await link.click();
  return readFile(await (await saving).path());
}

test('restoring v1 adds v4 "Restored from v1" holding its bytes, older versions stay, Undo adds v5 "Restored from v3", and the toast stays clickable above the panel on a phone', async ({
  page,
}) => {
  const v1 = realPdf(5121);
  const v2 = realPdf(6143);
  const v3 = realPdf(7177);
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: 'Tenancy agreement.pdf', mimeType: 'application/pdf', buffer: v1 },
  ]);
  const row = page
    .locator('[data-document]')
    .filter({ has: page.getByTitle('Tenancy agreement', { exact: true }) });
  await expect(row).toHaveCount(1);
  await row.getByRole('cell').first().click();
  const panel = page.getByRole('dialog', { name: 'Details for Tenancy agreement' });
  await addVersion(page, panel, 'Tenancy agreement v2.pdf', v2);
  await addVersion(page, panel, 'Tenancy agreement v3.pdf', v3);
  await expect(row.getByText('v3', { exact: true })).toBeVisible();

  await panel.getByRole('tab', { name: 'Versions' }).click();
  const history = panel.getByRole('region', { name: 'Version history' });
  const versions = history.getByRole('listitem');
  await expect(versions).toHaveCount(3);
  // The newest has nothing to restore.
  await expect(history.getByRole('button', { name: 'Restore version 3' })).toHaveCount(0);

  await history.getByRole('button', { name: 'Restore version 1' }).click();
  const restored = page.getByRole('status').filter({ hasText: 'v1 restored as v4' });
  await expect(restored).toBeVisible();
  await expect(versions).toHaveCount(4);
  await expect(versions.first()).toContainText('Version 4');
  await expect(versions.first()).toContainText('Current');
  await expect(versions.first().getByRole('link', { name: 'Restored from v1' })).toBeVisible();
  // The row's download address, fetched rather than clicked (the panel floats over the row), so
  // Undo below is also pressed well before the toast closes by itself.
  const documentDownload = await row
    .getByRole('link', { name: 'Download Tenancy agreement' })
    .getAttribute('href');
  const documentBytes = async () => {
    const answer = await page.request.get(documentDownload ?? '');
    expect(answer.status()).toBe(200);
    return answer.body();
  };
  expect((await documentBytes()).equals(v1)).toBe(true);

  await restored.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'v3 restored as v5' })).toBeVisible();
  await expect(versions).toHaveCount(5);
  await expect(versions.first()).toContainText('Version 5');
  await expect(versions.first().getByRole('link', { name: 'Restored from v3' })).toBeVisible();

  // Nothing older was touched: v2 and v3 are still listed and v2 still downloads; v4 holds v1's bytes.
  await expect(versions.nth(2)).toContainText('Version 3');
  await expect(versions.nth(3)).toContainText('Version 2');
  const versionLink = (number: number) =>
    history.getByRole('link', { name: `Download version ${String(number)}` });
  expect((await downloaded(page, versionLink(2))).equals(v2)).toBe(true);
  expect((await downloaded(page, versionLink(4))).equals(v1)).toBe(true);
  expect((await documentBytes()).equals(v3)).toBe(true);

  // On a phone the panel nearly fills the screen: the toast shows above it and Undo can be pressed.
  await page.setViewportSize({ width: 390, height: 844 });
  await history.getByRole('button', { name: 'Restore version 2' }).click();
  const onPhone = page.getByRole('status').filter({ hasText: 'v2 restored as v6' });
  await expect(onPhone).toBeInViewport({ ratio: 1 });
  await onPhone.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'v5 restored as v7' })).toBeVisible();
  await expect(versions.first()).toContainText('Version 7');
});
