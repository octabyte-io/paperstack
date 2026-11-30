import { readFile } from 'node:fs/promises';
import { realPdf } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import { deleteTopFolder, openNewTopFolder } from './folders';
import { signInOncePerFile } from './stack';
import { unzip } from './zip';

// Runs after the upload tests (files run in name order), so the organization is no longer empty,
// and before the Viewer tests, which find only "Receipts" at the top: it deletes the folder it
// makes. Walks the export demo as the Owner: "Invoices 2026" with two documents is exported from its ⋯ menu, built by the real worker job, downloaded from the
// tray and read back; the Exports page lists it, and its Delete removes it.

signInOncePerFile();

const folder = 'Invoices 2026';
const tree = (page: Page) => page.getByRole('navigation', { name: 'Folders' });

test(`the Owner exports "${folder}" from its ⋯ menu, watches it build in the tray, downloads the ZIP, finds it on the Exports page and deletes it`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openNewTopFolder(page, folder);
  const march = realPdf(2048);
  const april = realPdf(3072);
  await chooseFiles(page.getByRole('button', { name: `Upload to ${folder}`, exact: true }), [
    { name: 'March statement.pdf', mimeType: 'application/pdf', buffer: march },
    { name: 'April statement.pdf', mimeType: 'application/pdf', buffer: april },
  ]);
  await expect(page.getByText(`2 documents · uploads land in ${folder}`)).toBeVisible();

  // Export… from the folder's ⋯ menu in the tree: the counts, and All versions chosen.
  await clickUntil(
    tree(page).getByRole('button', { name: `More actions for ${folder}`, exact: true }),
    page.getByRole('menuitem', { name: 'Export…' }),
  );
  await page.getByRole('menuitem', { name: 'Export…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await expect(dialog).toContainText(folder);
  await expect(dialog.locator('[data-export-goes-in]')).toContainText(
    '2 documents go in, with the folders inside',
  );
  await expect(dialog.getByRole('radio', { name: /^All versions/ })).toBeChecked();
  await expect(dialog).toContainText('One ZIP, kept 7 days. Only you can download it.');
  await dialog.getByRole('button', { name: 'Start export' }).click();
  await expect(dialog).toHaveCount(0);

  // The tray follows it until the worker has built it.
  const tray = page.getByRole('region', { name: 'Export' });
  await expect(tray.locator('[data-export-heading]')).toHaveText(
    new RegExp(`^(Exporting|Export ready) · ${folder}$`),
  );
  await expect(tray.locator('[data-export-heading]')).toHaveText(`Export ready · ${folder}`, {
    timeout: 120_000,
  });
  await expect(tray.locator('[data-export-status]')).toContainText(/^Ready · .+ · kept until /);

  const saving = page.waitForEvent('download');
  await tray.getByRole('link', { name: `Download the export of ${folder}` }).click();
  const download = await saving;
  const zipName = download.suggestedFilename();
  expect(zipName).toMatch(
    new RegExp(`^PaperStack export - ${folder} - \\d{4}-\\d{2}-\\d{2}\\.zip$`),
  );

  // The ZIP holds the files by title in the folder, and documents.csv a row for each.
  const top = zipName.replace(/\.zip$/, '');
  const entries = await unzip(await readFile(await download.path()));
  expect(entries.get(`${top}/files/${folder}/March statement.pdf`)?.equals(march)).toBe(true);
  const csv = entries.get(`${top}/documents.csv`)?.toString('utf8') ?? '';
  const row = csv.split('\r\n').find((line) => line.includes('"March statement"'));
  expect(row).toMatch(
    new RegExp(
      `^"files/${folder}/March statement\\.pdf","March statement","March statement\\.pdf",`,
    ),
  );

  // "All your exports" opens the Exports page, which lists it ready with its marks.
  await tray.getByRole('link', { name: 'All your exports' }).click();
  await expect(page).toHaveURL('/exports');
  await expect(page.getByRole('heading', { name: 'Exports', level: 1 })).toBeVisible();
  const listed = page.locator('[data-export]').filter({ hasText: folder }).first();
  await expect(listed).toContainText(/Ready · .+ · kept until /);
  await expect(listed).toContainText('All versions');
  await expect(listed).toContainText(/Started (just now|Today)/);

  await listed.getByRole('button', { name: `Delete the export of ${folder}` }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Export deleted' })).toBeVisible();
  await expect(page.locator('[data-export]').filter({ hasText: folder })).toHaveCount(0);

  await page.goto('/profile');
  await page.getByRole('link', { name: 'Your exports' }).click();
  await expect(page).toHaveURL('/exports');

  await deleteTopFolder(page, folder);
});

test('the Owner finds "Export whole organization" in Settings › Organization', async ({ page }) => {
  await page.goto('/settings/organization');
  await expect(page.getByRole('heading', { name: 'Export whole organization' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export whole organization…' })).toBeVisible();
});
