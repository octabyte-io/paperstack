import { receiptPicture, receiptSheetJpg } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';
import { answer } from './api';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import { joinedMember } from './join';
import {
  deleteLeftovers,
  openDocumentPage,
  openPluginMenu,
  openPlugins,
  pluginRow,
  rowOf,
  stepTimeout,
  takePluginStep,
  workerTimeout,
} from './plugins';
import { findsAfterReading, leavesOut } from './search';
import { sidebarLink, signIn, signInOncePerFile, viewer } from './stack';

// The OCR demo, on a stack whose api image carries OCR built in, as `pnpm smoke`'s does
// (scripts/smoke-ocr.ts). Sara, the Owner, finds OCR on Settings → Plugins as an official plugin,
// installs it and turns it on, approving the scope it asks for. She uploads a photo of a till
// receipt, and search finds it by "Starbucks", a word only in the picture, quoted with the word in
// bold. She turns OCR off and uploads a second receipt: once its thumbnail is in (so its event was
// delivered), "Starbucks" doesn't find it, but still finds the first. She uninstalls OCR, deleting
// its data, and the first receipt is still found: its words belong to PaperStack.
// Then the OCR section in the details panel: Omar, a Member, uploads a sheet of receipts and
// watches it go Waiting, Reading… and Done there, copies its words (the real clipboard holds
// "Starbucks") and reads it again with "Run OCR again", back to Done; Vera, a Viewer, opens it and
// sees the status, the words and "Copy text", but no button.
// Runs before the upload tests (files run in name order), which start from an organization with
// no documents, so at the end of each test it deletes its documents for good through the api.

signInOncePerFile();

const ocr = { name: 'ocr', displayName: 'OCR' };

const titles = {
  first: 'OCR receipt',
  second: 'OCR second receipt',
  sheet: 'OCR receipts',
  busy: 'OCR busy',
};

/** The word printed on the receipt, and only there. */
const word = 'Starbucks';

/** Uploads `file` to Documents from the sidebar; answers the new document's id once listed. */
async function upload(
  page: Page,
  title: string,
  file: { extension: 'jpg' | 'png'; mimeType: string; buffer: Buffer },
): Promise<string> {
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    {
      name: `${title}.${file.extension}`,
      mimeType: file.mimeType,
      buffer: file.buffer,
    },
  ]);
  const row = rowOf(page, title);
  await expect(row).toHaveCount(1);
  return (await row.getAttribute('data-document')) ?? '';
}

test('Sara turns OCR on, and search finds a receipt by a word in its picture; once OCR is off a new receipt isn’t read, and uninstalling it keeps the words already read', async ({
  page,
}) => {
  test.setTimeout(5 * workerTimeout);
  await openPlugins(page);
  const row = pluginRow(page, ocr.name);
  await expect(row).toContainText('Not installed');
  await expect(row).toContainText('Official');
  await takePluginStep(page, ocr, {
    step: 'Install…',
    title: `Install ${ocr.displayName}?`,
    action: 'Install',
  });
  await expect(row).toContainText('Installed');

  // The pop-up asks for its one scope, which lets it change documents.
  await clickUntil(
    row.getByRole('button', { name: `More for ${ocr.displayName}` }),
    page.getByRole('menu'),
  );
  await page.getByRole('menuitem', { name: 'Turn on…' }).click();
  const approval = page.getByRole('dialog', { name: `Turn on ${ocr.displayName}?` });
  await expect(
    approval.getByRole('region', { name: 'It can change' }).getByRole('listitem'),
  ).toHaveText(['Upload, change and delete documentsdocuments:write']);
  await approval.getByRole('button', { name: 'Approve and turn on' }).click();
  await expect(approval).toHaveCount(0, { timeout: stepTimeout });
  await expect(row).toContainText('Enabled');

  // A photo of a receipt is read in the background: its pictured word finds it, in bold.
  const first = await upload(page, titles.first, {
    extension: 'jpg',
    mimeType: 'image/jpeg',
    buffer: await receiptPicture('jpg'),
  });
  const found = await findsAfterReading(page, word, first, workerTimeout);
  await expect(found.getByRole('blockquote').first().locator('strong')).toHaveText([
    new RegExp(`^${word}$`, 'i'),
  ]);

  // Off: a second receipt is not read, even once its thumbnail is in; the first is still found.
  await openPlugins(page);
  await takePluginStep(page, ocr, {
    step: 'Turn off…',
    title: `Turn off ${ocr.displayName}?`,
    action: 'Turn off',
  });
  await expect(row).toContainText('Installed');
  const second = await upload(page, titles.second, {
    extension: 'png',
    mimeType: 'image/png',
    buffer: await receiptPicture('png'),
  });
  await expect(rowOf(page, titles.second).locator('[data-page-tile] img')).toHaveCount(1, {
    timeout: workerTimeout,
  });
  await leavesOut(page, word, second);
  await findsAfterReading(page, word, first, stepTimeout);

  // Uninstalled, its own data (each receipt's OCR status) deleted: the words it read stay with the
  // receipt.
  await openPlugins(page);
  await (await openPluginMenu(page, ocr)).getByRole('menuitem', { name: 'Uninstall…' }).click();
  const uninstall = page.getByRole('dialog', { name: `Uninstall ${ocr.displayName}?` });
  await uninstall.getByRole('radio', { name: /^Delete its data/ }).check();
  await uninstall.getByRole('textbox', { name: `Type ${ocr.name} to confirm` }).fill(ocr.name);
  await uninstall.getByRole('button', { name: 'Uninstall and delete data' }).click();
  await expect(uninstall).toHaveCount(0, { timeout: stepTimeout });
  await expect(row).toContainText('Not installed');
  await findsAfterReading(page, word, first, stepTimeout);
  await leavesOut(page, word, second);

  await deleteLeftovers(page.request, { titles: Object.values(titles), tags: [] });
});

/** The OCR status the `status` call answers for document `id`. */
async function ocrStatusOf(api: APIRequestContext, id: string): Promise<string> {
  const { answer: status } = await answer<{ answer: { status: string } }>(
    await api.post(`/api/v1/plugin-calls/${ocr.name}/status`, { data: { documentId: id } }),
  );
  return status.status;
}

/** Uploads a sheet of receipts `rows` high titled `title` through the api, answering its id. */
async function uploadSheet(api: APIRequestContext, title: string, rows: number): Promise<string> {
  const file = {
    name: `${title}.jpg`,
    mimeType: 'image/jpeg',
    buffer: await receiptSheetJpg(rows),
  };
  return (
    await answer<{ id: string }>(await api.post('/api/v1/documents', { multipart: { file } }))
  ).id;
}

/** The panel's "OCR" section. */
const sectionIn = (panel: Locator) =>
  panel.getByRole('region', { name: ocr.displayName, exact: true });

/** The section's status pill, by the one word it shows. */
const pill = (section: Locator, shown: string) => section.getByText(shown, { exact: true });

/** The titles of the sheets that keep OCR busy while Omar's waits. */
const busyTitles = [1, 2, 3, 4].map((at) => `${titles.busy} ${String(at)}`);

test('Omar, a Member, watches a receipt go Waiting, Reading… and Done in its OCR section, copies its words and reads it again; Vera, a Viewer, sees the status and words but no button', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(5 * workerTimeout);
  await answer(await page.request.post(`/api/v1/plugins/${ocr.name}/install`));
  await answer(
    await page.request.post(`/api/v1/plugins/${ocr.name}/enable`, {
      data: { approvedScopes: ['documents:write'] },
    }),
  );

  // OCR reads two items at a time (the stack's default): four busy sheets fill both places twice
  // over, so Omar's waits its turn. A sheet of receipts takes seconds to read, longer than the
  // section's 3 seconds between checks, so each step shows; one receipt alone takes a moment.
  const busy: string[] = [];
  for (const title of busyTitles) busy.push(await uploadSheet(page.request, title, 8));
  await expect(async () => {
    const statuses = await Promise.all(busy.map((id) => ocrStatusOf(page.request, id)));
    expect(statuses.filter((status) => status === 'reading')).toHaveLength(2);
  }).toPass({ timeout: workerTimeout });

  const omar = await joinedMember(page.request, browser, baseURL ?? '', {
    name: 'Omar OCR',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  await upload(omar.page, titles.sheet, {
    extension: 'jpg',
    mimeType: 'image/jpeg',
    buffer: await receiptSheetJpg(9),
  });

  // He opens it at once: even before OCR has its upload, the section checks every 3 seconds by
  // itself, so it moves on to Waiting with no reopening.
  const section = sectionIn(await openDocumentPage(omar.page, titles.sheet));
  await expect(pill(section, 'Waiting')).toBeVisible({ timeout: workerTimeout });
  await expect(pill(section, 'Reading…')).toBeVisible({ timeout: workerTimeout });
  await expect(pill(section, 'Done')).toBeVisible({ timeout: workerTimeout });
  const words = section.getByRole('region', { name: 'Words OCR read' });
  await expect(words).toContainText(word);

  // Copy text: the real clipboard holds the words, and the page says so.
  await section.getByRole('button', { name: 'Copy text' }).click();
  await expect(omar.page.getByText('Copied', { exact: true })).toBeVisible();
  expect(await omar.page.evaluate(() => navigator.clipboard.readText())).toContain(word);

  // Run OCR again: Waiting at once, then back to Done, the words still there.
  await section.getByRole('button', { name: 'Run OCR again' }).click();
  await expect(pill(section, 'Done')).toHaveCount(0);
  await expect(pill(section, 'Done')).toBeVisible({ timeout: workerTimeout });
  await expect(words).toContainText(word);

  // Vera, a Viewer, in a browser of her own: the status, the words and Copy text, but no button.
  const hersContext = await browser.newContext();
  const vera = await hersContext.newPage();
  await vera.goto('/sign-in');
  await signIn(vera, viewer);
  await expect(vera).toHaveURL('/');
  const hers = sectionIn(await openDocumentPage(vera, titles.sheet));
  await expect(pill(hers, 'Done')).toBeVisible({ timeout: workerTimeout });
  await expect(hers.getByRole('region', { name: 'Words OCR read' })).toContainText(word);
  await expect(hers.getByRole('button', { name: 'Copy text' })).toBeVisible();
  await expect(hers.getByRole('button', { name: /Run OCR/ })).toHaveCount(0);

  // Tidied away through the api.
  await hersContext.close();
  await omar.context.close();
  await deleteLeftovers(page.request, { titles: [titles.sheet, ...busyTitles], tags: [] });
  expect((await page.request.post(`/api/v1/plugins/${ocr.name}/disable`)).status()).toBe(200);
  expect((await page.request.delete(`/api/v1/plugins/${ocr.name}?data=delete`)).status()).toBe(204);
  await answer(await page.request.post(`/api/v1/memberships/${omar.membershipId}/deactivate`));
});
