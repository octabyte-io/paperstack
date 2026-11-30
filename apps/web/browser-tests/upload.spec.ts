import { createHash } from 'node:crypto';
import { readFile, truncate, writeFile } from 'node:fs/promises';
import { realPdf, realProgram } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { owner, signInOncePerFile } from './stack';

// These run after the sign-in tests, on an organization with no documents yet, and in order:
// the first sees the empty Documents page, the second uploads the first five documents, a later one
// downloads a file it uploads, and the last uses the details panel on those documents (here, not
// in files of their own, so they run after the empty-page test).
test.describe.configure({ mode: 'serial' });

signInOncePerFile();

const program = realProgram(4096);

/** The page's title block: the title (in a row with its ⋯ menu) and the line under it. */
const heading = (page: Page) =>
  page.getByRole('heading', { name: 'Documents', level: 1 }).locator('../..');

/** Counts the uploads the page sends from now on. */
function countUploads(page: Page): { sent: number } {
  const uploads = { sent: 0 };
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/documents') {
      uploads.sent += 1;
    }
  });
  return uploads;
}

test('a new organization sees the "Upload your first documents" box instead of a table', async ({
  page,
}) => {
  await expect(
    page.getByRole('button', {
      name: /^Upload your first documents\s*Drop files here, or click to choose · PDF, JPG, PNG, GIF, WEBP and 15 more · up to 100 MB$/,
    }),
  ).toBeVisible();
  await expect(heading(page)).toContainText('Nothing here yet');
  await expect(page.getByRole('table', { name: 'Documents' })).toHaveCount(0);
});

test('five picked files go 3 at a time through the upload panel, land in the list, and the panel closes by itself', async ({
  page,
}) => {
  const files = ['Smoke survey', 'Lease 2026', 'Water bill', 'Car insurance', 'Tax return'].map(
    (title) => ({ name: `${title}.pdf`, mimeType: 'application/pdf', buffer: realPdf(3072) }),
  );
  // Hold every upload until the panel has been seen, so a fast stack can't skip past it.
  let letUploadsGo = () => {};
  const held = new Promise<void>((resolve) => (letUploadsGo = resolve));
  await page.route('**/api/v1/documents', async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  });

  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), files);

  const panel = page.getByRole('region', { name: 'Uploads' });
  await expect(panel).toContainText('0 of 5 uploaded');
  await expect(panel).toContainText('3 sending · 2 waiting');
  await expect(panel.locator('[data-upload="sending"]')).toHaveCount(3);
  await expect(panel.locator('[data-upload="sending"]').getByRole('progressbar')).toHaveCount(3);
  await expect(panel.locator('[data-upload="waiting"]')).toHaveText([
    /Car insurance\.pdf\s*Waiting · 3 KB/,
    /Tax return\.pdf\s*Waiting · 3 KB/,
  ]);
  await expect(page.getByRole('button', { name: 'Upload to Documents' })).toBeEnabled();
  letUploadsGo();

  for (const { name } of files) {
    await expect(
      page.locator('[data-document]').filter({ hasText: name.replace('.pdf', '') }),
    ).toBeVisible();
  }
  await expect(heading(page)).toContainText('5 documents');
  await expect(page.getByRole('status').filter({ hasText: 'uploaded' })).toHaveCount(0);
  await expect(panel).toHaveCount(0, { timeout: 10_000 });

  await page.reload();
  const row = page.locator('[data-document]').filter({ hasText: 'Smoke survey' });
  // Title, Type, Size, Uploaded by (the initials circle, then the name), Uploaded, and the
  // download icon (no text).
  await expect(row.getByRole('cell')).toHaveText(
    ['Smoke survey', 'PDF', '3 KB', new RegExp(`\\s${owner.name}$`), /^(Just now|Today, .+)$/, ''],
    { useInnerText: true },
  );
});

test('a file over 100 MB is refused with the red message and nothing is sent', async ({
  page,
}, testInfo) => {
  // A real PDF start made sparse, just over the default limit: 100.5 MB on paper, almost nothing on disk.
  const path = testInfo.outputPath('Site survey scans.pdf');
  await writeFile(path, realPdf(1024));
  await truncate(path, 100.5 * 1024 * 1024);
  const uploads = countUploads(page);

  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), path);

  const failed = page.locator('[data-upload="failed"]');
  await expect(failed.getByRole('alert')).toHaveText(
    'Site survey scans.pdf is 100.5 MB. The largest file you can upload is 100 MB.',
  );
  await expect(failed.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await expect(heading(page)).toContainText('5 documents');
  expect(uploads.sent).toBe(0);
});

/** The default allowed types, as the red row lists them. */
const allowedTypes =
  'Allowed types: PDF, JPG, PNG, GIF, WEBP, TIFF, HEIC, BMP, DOCX, XLSX, PPTX, DOC, XLS, PPT, ODT, ODS, ODP, TXT, CSV, MD';

test('a 2 GB video is refused at once for its type, not its size, and nothing is sent', async ({
  page,
}, testInfo) => {
  // Sparse: 2 GB on paper, nothing on disk.
  const path = testInfo.outputPath('holiday.mp4');
  await writeFile(path, '');
  await truncate(path, 2 * 1024 * 1024 * 1024);
  const uploads = countUploads(page);

  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), path);

  const failed = page.locator('[data-upload="failed"]');
  await expect(failed.getByRole('alert')).toHaveText(
    `holiday.mp4 can't be uploaded: .mp4 files aren't allowed. ${allowedTypes}`,
  );
  await expect(failed.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  expect(uploads.sent).toBe(0);
});

test('a program is refused early by its extension, and nothing is sent', async ({ page }) => {
  const uploads = countUploads(page);

  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), {
    name: 'setup.exe',
    mimeType: 'application/x-msdownload',
    buffer: program,
  });

  const failed = page.locator('[data-upload="failed"]');
  await expect(failed.getByRole('alert')).toHaveText(
    `setup.exe can't be uploaded: .exe files aren't allowed. ${allowedTypes}`,
  );
  await expect(failed.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  expect(uploads.sent).toBe(0);
});

test('a program renamed invoice.pdf is sent, refused by the api for what is inside, and the list does not grow', async ({
  page,
}) => {
  const uploads = countUploads(page);

  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), {
    name: 'invoice.pdf',
    mimeType: 'application/pdf',
    buffer: program,
  });

  const failed = page.locator('[data-upload="failed"]');
  await expect(failed.getByRole('alert')).toHaveText(
    `invoice.pdf can't be uploaded: what's inside isn't an allowed type of file, whatever its name says. ${allowedTypes}`,
  );
  await expect(failed.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Close uploads' })).toBeVisible();
  expect(uploads.sent).toBe(1);
  await page.reload();
  await expect(heading(page)).toContainText('5 documents');
});

test('three files dropped on the Documents page open the dashed slot while dragged, then land in the list', async ({
  page,
}) => {
  const names = ['Dropped lease.pdf', 'Dropped invoice.pdf', 'Dropped receipt.pdf'];
  // Bytes of their own for each file, so none is a Duplicate of another.
  const files = names.map((name) => ({ name, pdf: realPdf(2048).toString('base64') }));
  // The files a drag from the computer carries, built in the page (Playwright can't drag real files).
  const drag = await page.evaluateHandle((files) => {
    const transfer = new DataTransfer();
    for (const { name, pdf } of files) {
      const bytes = Uint8Array.from(atob(pdf), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], name, { type: 'application/pdf' }));
    }
    return transfer;
  }, files);
  const firstRow = page.locator('[data-document]').first();

  // A drag before the page has hydrated opens no slot yet (likely on a busy machine): drag again.
  await expect(async () => {
    await firstRow.dispatchEvent('dragenter', { dataTransfer: drag });
    await firstRow.dispatchEvent('dragover', { dataTransfer: drag });
    await expect(page.locator('[data-drop-slot]')).toHaveText(
      /Drop files here to add them to Documents\s*· up to 100 at once, 100 MB each/,
      { timeout: 1000 },
    );
  }).toPass();
  await firstRow.dispatchEvent('drop', { dataTransfer: drag });

  await expect(page.locator('[data-drop-slot]')).toHaveCount(0);
  for (const name of names) {
    await expect(
      page.locator('[data-document]').filter({ hasText: name.replace('.pdf', '') }),
    ).toBeVisible();
  }
  await expect(heading(page)).toContainText('8 documents');
});

test('the row icon saves the file under its file name, and a row click opens the panel without downloading', async ({
  page,
}) => {
  const file = {
    name: 'Résumé – 東京.pdf',
    mimeType: 'application/pdf',
    buffer: realPdf(64 * 1024),
  };
  const title = 'Résumé – 東京';
  const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const downloads: string[] = [];
  page.on('download', (download) => downloads.push(download.suggestedFilename()));

  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), file);
  const row = page.locator('[data-document]').filter({ hasText: title });
  await expect(row).toBeVisible();
  const documentId = await row.getAttribute('data-document');
  const address = `/api/v1/documents/${documentId ?? ''}/download`;

  const saving = page.waitForEvent('download');
  await row.getByRole('link', { name: `Download ${title}` }).click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe(file.name);
  expect(new URL(download.url()).pathname).toBe(address);
  expect(sha256(await readFile(await download.path()))).toBe(sha256(file.buffer));
  // The icon's click never reaches the row, so no panel opens.
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await row.getByRole('cell').first().click();
  const panel = page.getByRole('dialog', { name: `Details for ${title}` });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText(title);
  await expect(panel.getByRole('definition').first()).toHaveText(file.name);
  await expect(panel.getByRole('term').first()).toHaveText('File name');
  await expect(panel.getByRole('region', { name: 'Folder' })).toContainText('No folder');
  await expect(panel.getByRole('region', { name: 'Tags' })).toContainText('Tags · 0');
  await expect(panel.getByRole('combobox', { name: 'Add a tag' })).toBeVisible();
  const panelLink = panel.getByRole('link', { name: `Download ${title}` });
  await expect(panelLink).toHaveText('Download · 64 KB');
  await expect(panelLink).toHaveAttribute('href', address);
  // Give a late download from the row click a second to start before counting.
  await expect(page.waitForEvent('download', { timeout: 1000 })).rejects.toThrow();
  expect(downloads).toEqual([file.name]);
});

// Runs after the uploads above, so the list holds their documents.
test('the details panel opens with Enter, closes with Escape and its close button, and follows the clicked row', async ({
  page,
}) => {
  const [newer, older] = ['Résumé – 東京', 'Smoke survey'];
  const row = (name: string) => page.locator('[data-document]').filter({ hasText: name });
  const panelFor = (name: string) => page.getByRole('dialog', { name: `Details for ${name}` });
  const panels = page.getByRole('dialog');

  await row(newer).focus();
  await page.keyboard.press('Enter');
  await expect(panelFor(newer)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panels).toHaveCount(0);

  await row(newer).getByRole('cell').first().click();
  await panelFor(newer).getByRole('button', { name: 'Close details' }).click();
  await expect(panels).toHaveCount(0);

  await row(newer).getByRole('cell').first().click();
  await expect(panelFor(newer)).toBeVisible();
  await row(older).getByRole('cell').first().click();
  await expect(panelFor(older)).toBeVisible();
  await expect(panels).toHaveCount(1);
});

test('the owner moves a fresh document to the trash from its panel, takes it back with Undo, restores it from the Trash page, then deletes it for good', async ({
  page,
}) => {
  const title = 'Trash me';
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), {
    name: `${title}.pdf`,
    mimeType: 'application/pdf',
    buffer: realPdf(1024),
  });
  const rows = page.locator('[data-document]');
  const row = rows.filter({ hasText: title });
  await expect(row).toBeVisible();
  const ids = () => rows.evaluateAll((all) => all.map((one) => one.getAttribute('data-document')));
  const order = await ids();

  await row.getByRole('cell').first().click();
  const panel = page.getByRole('dialog', { name: `Details for ${title}` });
  await panel.getByRole('button', { name: 'Move to trash' }).click();
  const asking = panel.getByRole('group', { name: 'Move this document to the trash?' });
  await asking.getByRole('button', { name: 'Keep it' }).click();
  await expect(asking).toHaveCount(0);
  await panel.getByRole('button', { name: 'Move to trash' }).click();
  await asking.getByRole('button', { name: 'Move to trash' }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row).toHaveCount(0);
  const toast = page.getByRole('status').filter({ hasText: 'Moved to trash' });
  await toast.getByRole('button', { name: 'Undo' }).click();

  await expect(row).toBeVisible();
  await expect(toast).toHaveCount(0);
  expect(await ids()).toEqual(order);
  await page.reload();
  await expect(row).toBeVisible();

  await row.getByRole('cell').first().click();
  await panel.getByRole('button', { name: 'Move to trash' }).click();
  await asking.getByRole('button', { name: 'Move to trash' }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('link', { name: 'Trash', exact: true }).click();
  await expect(page).toHaveURL('/trash');
  const trashed = page.locator('[data-trashed]').filter({ hasText: title });
  await expect(trashed).toContainText('days left');
  await trashed.getByRole('button', { name: `Restore ${title}` }).click();

  await expect(trashed).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: `${title} restored` })).toBeVisible();
  await page.getByRole('link', { name: 'Documents', exact: true }).click();
  await expect(row).toBeVisible();
  expect(await ids()).toEqual(order);

  await row.getByRole('cell').first().click();
  await panel.getByRole('button', { name: 'Move to trash' }).click();
  await asking.getByRole('button', { name: 'Move to trash' }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('link', { name: 'Trash', exact: true }).click();
  await trashed.getByRole('button', { name: `Delete ${title} for good` }).click();
  const confirm = page.getByRole('alertdialog', { name: `Delete “${title}” for good?` });
  await confirm.getByRole('button', { name: 'Delete for good' }).click();

  await expect(confirm).toHaveCount(0);
  await expect(trashed).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: `${title} deleted for good` }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText('The trash is empty.')).toBeVisible();
  await page.getByRole('link', { name: 'Documents', exact: true }).click();
  await expect(page).toHaveURL('/');
  await expect(row).toHaveCount(0);
});

test('in a batch, one cut upload fails with Retry while the others land, a file over 100 MB fails at once, and Retry uploads the cut one', async ({
  page,
}, testInfo) => {
  const names = ['Flaky scan.pdf', 'Gas bill.pdf', 'Phone bill.pdf'];
  const paths = [];
  for (const name of names) {
    paths.push(testInfo.outputPath(name));
    await writeFile(testInfo.outputPath(name), realPdf(2048));
  }
  // A real PDF start made sparse, just over the default limit.
  const huge = testInfo.outputPath('Huge scans.pdf');
  await writeFile(huge, realPdf(1024));
  await truncate(huge, 100.5 * 1024 * 1024);
  const uploads = countUploads(page);
  // Cut the connection of the first upload of the flaky scan only.
  let cut = false;
  await page.route('**/api/v1/documents', async (route) => {
    const body = route.request().postDataBuffer();
    if (!cut && route.request().method() === 'POST' && body?.includes('Flaky scan.pdf')) {
      cut = true;
      await route.abort('connectionreset');
      return;
    }
    await route.continue();
  });

  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [...paths, huge]);

  const panel = page.getByRole('region', { name: 'Uploads' });
  for (const title of ['Gas bill', 'Phone bill']) {
    await expect(page.locator('[data-document]').filter({ hasText: title })).toBeVisible();
  }
  const failed = panel.locator('[data-upload="failed"]');
  await expect(failed).toHaveCount(2);
  const flaky = failed.filter({ hasText: 'Flaky scan.pdf' });
  await expect(flaky.getByRole('alert')).toHaveText(
    'The upload stopped because the connection dropped. Nothing was saved.',
  );
  const tooBig = failed.filter({ hasText: 'Huge scans.pdf' });
  await expect(tooBig.getByRole('alert')).toHaveText(
    'Huge scans.pdf is 100.5 MB. The largest file you can upload is 100 MB.',
  );
  await expect(tooBig.getByRole('button', { name: /Retry/ })).toHaveCount(0);
  // Only one failed file could work, so there is no Retry all failed.
  await expect(panel.getByRole('button', { name: 'Retry all failed' })).toHaveCount(0);
  expect(uploads.sent).toBe(3);

  await flaky.getByRole('button', { name: 'Retry Flaky scan.pdf' }).click();

  await expect(page.locator('[data-document]').filter({ hasText: 'Flaky scan' })).toBeVisible();
  await expect(failed).toHaveCount(1);
  expect(uploads.sent).toBe(4);
  await panel.getByRole('button', { name: 'Clear finished' }).click();
  await expect(panel.locator('[data-upload="done"]')).toHaveCount(0);
  // Nothing runs any more, so × just closes.
  await panel.getByRole('button', { name: 'Close uploads' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('with uploads held, × on a waiting file and then Cancel all send nothing more, and the list gains nothing', async ({
  page,
}) => {
  const files = [1, 2, 3, 4, 5].map((at) => ({
    name: `Cancelled ${String(at)}.pdf`,
    mimeType: 'application/pdf',
    buffer: realPdf(1024),
  }));
  const before = await heading(page).textContent();
  const uploads = countUploads(page);
  let letUploadsGo = () => {};
  const held = new Promise<void>((resolve) => (letUploadsGo = resolve));
  await page.route('**/api/v1/documents', async (route) => {
    if (route.request().method() === 'POST') await held;
    // A cancelled upload's request is gone by now.
    await route.continue().catch(() => undefined);
  });

  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), files);

  const panel = page.getByRole('region', { name: 'Uploads' });
  await expect(panel).toContainText('3 sending · 2 waiting');
  await panel.getByRole('button', { name: 'Cancel Cancelled 4.pdf' }).click();
  await expect(panel).toContainText('3 sending · 1 waiting');
  await expect(panel.locator('[data-upload]')).toHaveCount(4);

  await panel.getByRole('button', { name: 'Close uploads' }).click();
  const asking = page.getByRole('alertdialog', {
    name: "Stop the 4 uploads that haven't finished?",
  });
  await asking.getByRole('button', { name: 'Keep going' }).click();
  await expect(asking).toHaveCount(0);
  await expect(panel).toContainText('3 sending · 1 waiting');

  // The 3 held requests end in the browser; only then are they let go, or one could still reach the
  // api on a busy machine.
  let ended = 0;
  page.on('requestfailed', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/documents') {
      ended += 1;
    }
  });
  await panel.getByRole('button', { name: 'Cancel all' }).click();
  await expect(panel).toHaveCount(0);
  await expect.poll(() => ended).toBe(3);
  letUploadsGo();

  await page.reload();
  await expect(heading(page)).toHaveText(before ?? '');
  await expect(page.locator('[data-document]').filter({ hasText: 'Cancelled' })).toHaveCount(0);
  expect(uploads.sent).toBe(3);
});
