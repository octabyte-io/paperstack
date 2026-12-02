import { textPdf } from '@paperstack/config/test-files';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { pickTab } from './frames';
import { findsAfterReading as findsAfter, leavesOut } from './search';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), as the Owner on a freshly uploaded file of
// its own: the worker reads a file's text in the background, and search finds the document by a
// word only inside it, the current version's words only. Each search is tried again until the
// worker has read the text.

signInOncePerFile();

/** How long reading a file's text may take: the worker's first PDF starts Poppler. */
const readingTimeout = 90_000;

/** The word only on page 2 of the PDF (version 1), and the word only in the TXT (version 2). */
const pdfWord = 'harbourmaster';
const txtWord = 'quartermaster';

/** Opens the results for `words` until document `id` is among them, once the worker read its text. */
const findsAfterReading = (page: Page, words: string, id: string) =>
  findsAfter(page, words, id, readingTimeout);

/** Opens document `id`'s document page from its result's title for `words`; answers its main part. */
async function openPage(page: Page, words: string, id: string): Promise<Locator> {
  const result = await findsAfterReading(page, words, id);
  await result.getByRole('link', { name: 'Port inspection', exact: true }).click();
  await expect(page).toHaveURL(`/documents/${id}`);
  const main = page.getByRole('main');
  await expect(main.getByRole('tablist', { name: 'Show' })).toBeVisible();
  return main;
}

test('a word only inside a PDF finds it with the word bold in a quote; a TXT new version swaps the words that find it, and restoring v1 brings the old word back', async ({
  page,
}) => {
  test.setTimeout(4 * readingTimeout);
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: 'Port inspection.pdf', mimeType: 'application/pdf', buffer: textPdf() },
  ]);
  const row = page
    .locator('[data-document]')
    .filter({ has: page.getByTitle('Port inspection', { exact: true }) });
  await expect(row).toHaveCount(1);
  const id = (await row.getAttribute('data-document')) ?? '';

  const found = await findsAfterReading(page, pdfWord, id);
  await expect(found.getByRole('blockquote').first().locator('strong')).toHaveText([pdfWord]);

  // Version 2, a TXT with another word, uploaded from the result's document page.
  const panel = await openPage(page, pdfWord, id);
  const popUp = page.getByRole('dialog', { name: 'Upload new version' });
  await panel.getByRole('button', { name: 'Upload new version' }).click();
  await chooseFiles(popUp.getByRole('button', { name: /Choose a file/ }), [
    {
      name: 'Port inspection notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(`Inspection checked by the ${txtWord} on Friday\n`, 'utf8'),
    },
  ]);
  await popUp.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 2 uploaded' })).toBeVisible();

  await leavesOut(page, pdfWord, id);
  await findsAfterReading(page, txtWord, id);

  // Restoring version 1 adds version 3 with its bytes, read again: the PDF's word finds it again.
  const restoring = await openPage(page, txtWord, id);
  await (
    await pickTab(page, restoring, 'Versions')
  )
    .getByRole('region', { name: 'Version history' })
    .getByRole('button', { name: 'Restore version 1' })
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'v1 restored as v3' })).toBeVisible();

  await leavesOut(page, txtWord, id);
  const restored = await findsAfterReading(page, pdfWord, id);
  await expect(restored.getByRole('blockquote').first().locator('strong')).toHaveText([pdfWord]);
});
