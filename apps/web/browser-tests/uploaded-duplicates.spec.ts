import { realPdf } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), each on its own freshly uploaded files:
// the browser works out a dropped file's fingerprint and asks the api before sending it, and a
// Duplicate waits in the upload panel for Skip or Upload anyway, or the "Upload new version" pop-up
// warns about it.

signInOncePerFile();

const pdf = (name: string, buffer = realPdf(2048)) => ({
  name: `${name}.pdf`,
  mimeType: 'application/pdf',
  buffer,
});

const pick = (page: Page, files: ReturnType<typeof pdf>[]) =>
  chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), files);

/** The Documents list's rows titled `title`. */
const rowsOf = (page: Page, title: string) =>
  page.locator('[data-document]').filter({ hasText: title });

test('the same file dropped again waits as a Duplicate: Skip keeps the list as it is, Upload anyway adds a second copy', async ({
  page,
}) => {
  const lease = pdf('Office lease');
  await pick(page, [lease]);
  const panel = page.getByRole('region', { name: 'Uploads' });
  await expect(panel).toContainText('All done');

  // Dropped again while the first drop still shows: only the api knows it is kept already.
  await pick(page, [lease, pdf('Parking permit')]);

  await expect(rowsOf(page, 'Office lease')).toHaveCount(1);
  const keptId = await rowsOf(page, 'Office lease').getAttribute('data-document');
  const duplicate = panel.locator('[data-upload="duplicate"]');
  await expect(duplicate).toContainText('Office lease.pdf');
  await expect(duplicate).toContainText('This file already exists. Already kept as Office lease.');
  await expect(panel.getByRole('listitem').first()).toHaveAttribute('data-upload', 'duplicate');
  await expect(duplicate.getByRole('link', { name: 'Office lease' })).toHaveAttribute(
    'href',
    `/?document=${keptId ?? ''}`,
  );
  await expect(rowsOf(page, 'Parking permit')).toHaveCount(1);

  await duplicate.getByRole('button', { name: 'Skip Office lease.pdf' }).click();
  const skipped = panel.locator('[data-upload="skipped"]');
  await expect(skipped).toContainText('Skipped');
  await expect(skipped.getByText('Office lease.pdf')).toHaveCSS(
    'text-decoration-line',
    'line-through',
  );
  await expect(panel).toContainText('2 uploaded · 1 skipped');
  await expect(panel).toContainText('1 already existed');
  await page.reload();
  await expect(rowsOf(page, 'Parking permit')).toHaveCount(1);
  await expect(rowsOf(page, 'Office lease')).toHaveCount(1);

  await pick(page, [lease]);
  await duplicate.getByRole('link', { name: 'Office lease' }).click();
  await expect(page).toHaveURL(`/?document=${keptId ?? ''}`);
  const details = page.getByRole('dialog', { name: 'Details for Office lease' });
  await expect(details).toBeVisible();
  await details.getByRole('button', { name: 'Close details' }).click();
  await duplicate.getByRole('button', { name: 'Upload Office lease.pdf anyway' }).click();
  await expect(rowsOf(page, 'Office lease')).toHaveCount(2);
});

test("when the check can't run the file uploads, and its new copy can be moved to the trash", async ({
  page,
}) => {
  const receipt = pdf('Hotel receipt');
  await pick(page, [receipt]);
  await expect(rowsOf(page, 'Hotel receipt')).toHaveCount(1);
  const rows = page.locator('[data-document]');
  const before = await rows.count();
  await page.route('**/api/v1/uploads/duplicates?**', (route) => route.abort());

  await pick(page, [receipt]);

  const existed = page.getByRole('region', { name: 'Uploads' }).locator('[data-upload="done"]', {
    hasText: 'This file already existed. Already kept as Hotel receipt.',
  });
  await expect(existed).toBeVisible();
  await expect(rows).toHaveCount(before + 1);
  await existed.getByRole('button', { name: 'Move the new copy to the trash' }).click();
  await expect(rows).toHaveCount(before);
  const trashed = page.locator('[data-upload="trashed"]');
  await expect(trashed).toContainText('New copy moved to the trash');
  await expect(trashed.getByRole('button', { name: /after all/ })).toHaveCount(0);
  await page.reload();
  await expect(rowsOf(page, 'Hotel receipt')).toHaveCount(1);
});

test('a file whose document is in the trash says so, and its link goes to the Trash page', async ({
  page,
}) => {
  const contract = pdf('Old contract');
  await pick(page, [contract]);
  const row = rowsOf(page, 'Old contract');
  await expect(row).toHaveCount(1);
  await row.getByRole('cell').first().click();
  const details = page.getByRole('dialog', { name: 'Details for Old contract' });
  await details.getByRole('button', { name: 'Move to trash' }).click();
  await details
    .getByRole('group', { name: 'Move this document to the trash?' })
    .getByRole('button', { name: 'Move to trash' })
    .click();
  await expect(row).toHaveCount(0);

  await pick(page, [contract]);

  const duplicate = page
    .getByRole('region', { name: 'Uploads' })
    .locator('[data-upload="duplicate"]');
  await expect(duplicate).toContainText(
    'This file already exists. Already kept as Old contract, in the trash: restore it from the trash instead.',
  );
  await duplicate.getByRole('link', { name: 'trash', exact: true }).click();
  await expect(page).toHaveURL('/trash');
  await expect(page.locator('[data-trashed]').filter({ hasText: 'Old contract' })).toBeVisible();
});

test('Review walks the Duplicates one at a time, and "Do the same for the other 2" skips the rest', async ({
  page,
}) => {
  const titles = ['Dentist bill', 'Gym contract', 'School letter'];
  const files = titles.map((title) => pdf(title));
  await pick(page, files);
  for (const title of titles) await expect(rowsOf(page, title)).toHaveCount(1);

  await pick(page, files);

  const panel = page.getByRole('region', { name: 'Uploads' });
  await expect(panel.locator('[data-upload="duplicate"]')).toHaveCount(3);
  await panel.getByRole('button', { name: 'Review', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review Dentist bill.pdf' });
  await expect(review).toContainText('1 of 3');
  await expect(review.getByRole('region', { name: 'Kept document' })).toContainText('Dentist bill');
  await review.getByRole('checkbox', { name: 'Do the same for the other 2' }).check();
  await review.getByRole('button', { name: 'Skip', exact: true }).click();

  await expect(review).toBeHidden();
  await expect(panel.locator('[data-upload="skipped"]')).toHaveCount(3);
  await expect(panel.locator('[data-upload-summary]')).toContainText('3 skipped');
  await expect(panel.locator('[data-upload-detail]')).toHaveText('3 already existed');
  for (const title of titles) await expect(rowsOf(page, title)).toHaveCount(1);
});

test('a new version the same as the current one is stopped, and one the same as v1 offers Restore v1', async ({
  page,
}) => {
  const first = pdf('Boat licence');
  const second = pdf('Renewal');
  await pick(page, [first]);
  const row = rowsOf(page, 'Boat licence');
  await expect(row).toHaveCount(1);
  await row.getByRole('cell').first().click();
  const details = page.getByRole('dialog', { name: 'Details for Boat licence' });
  const popUp = page.getByRole('dialog', { name: 'Upload new version' });
  await details.getByRole('button', { name: 'Upload new version' }).click();
  await chooseFiles(popUp.getByRole('button', { name: /Choose a file/ }), [second]);
  await popUp.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 2 uploaded' })).toBeVisible();

  // v2's own bytes: nothing would change, so the only way on is another file.
  await details.getByRole('button', { name: 'Upload new version' }).click();
  await chooseFiles(popUp.getByRole('button', { name: /Choose a file/ }), [second]);
  const warning = popUp.getByRole('alert');
  await expect(warning).toContainText(
    'This file is the same as the current version (v2), so nothing would change.',
  );
  await expect(warning.getByRole('button')).toHaveText(['Choose another file', 'Cancel']);

  // v1's bytes: Restore v1 comes first, and restores it rather than adding a plain version.
  await chooseFiles(warning.getByRole('button', { name: 'Choose another file' }), [first]);
  await expect(warning).toContainText('This file is the same as v1 of this document.');
  await expect(warning.getByRole('button')).toHaveText(['Restore v1', 'Upload anyway', 'Cancel']);
  await warning.getByRole('button', { name: 'Restore v1' }).click();

  await expect(popUp).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'v1 restored as v3' })).toBeVisible();
  await expect(row.getByText('v3', { exact: true })).toBeVisible();
  await details.getByRole('tab', { name: 'Versions' }).click();
  const versions = details.getByRole('region', { name: 'Version history' }).getByRole('listitem');
  await expect(versions.first()).toContainText('Restored from v1');
});
