import { contractScanPdf, orderTiff, textPdf } from '@paperstack/config/test-files';
import { expect, test } from '@playwright/test';
import { answer } from './api';
import { chooseFiles } from './choose-files';
import { deleteLeftovers, openDocumentPage, rowOf, workerTimeout } from './plugins';
import { findsAfterReading, leavesOut } from './search';
import { sidebarLink, signInOncePerFile } from './stack';

// The OCR on scans demo, on a stack whose api image carries OCR built in, as `pnpm smoke`'s does
// (scripts/smoke-ocr.ts). With OCR on, Ali uploads the scanned Contract-scan.pdf, the fax Order.tiff
// and a typed PDF. Search finds the contract by "Harrowgate", a word only in the picture of its page
// 4, quoted with the word in bold; the order by "4471", on page 2 of the fax; and the typed PDF by
// its own words. Ali uploads version 2 of the contract from its document page: "Glasgow" now finds
// it and "Bristol", only in version 1, no longer does. Restores and limits stay in the plugin's own
// tests. Runs before the other OCR demos and the upload tests (files run in name order), which start
// with OCR not installed and no documents, so at the end it deletes its documents for good and
// uninstalls OCR deleting its data, through the api.

signInOncePerFile();

const ocr = { name: 'ocr', displayName: 'OCR' };

const titles = { contract: 'Contract-scan', order: 'Order', typed: 'Typed invoice' };

/** How long reading a scan of several pages may take: one Tesseract run per page. */
const scanTimeout = 2 * workerTimeout;

test('Ali’s scanned contract is found by "Harrowgate" in bold, the fax by "4471" and a typed PDF by its own words; after version 2 of the contract "Glasgow" finds it and "Bristol" no longer does', async ({
  page,
}) => {
  test.setTimeout(6 * workerTimeout);
  await answer(await page.request.post(`/api/v1/plugins/${ocr.name}/install`));
  await answer(
    await page.request.post(`/api/v1/plugins/${ocr.name}/enable`, {
      data: { approvedScopes: ['documents:write'] },
    }),
  );

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    {
      name: `${titles.contract}.pdf`,
      mimeType: 'application/pdf',
      buffer: await contractScanPdf(1),
    },
    { name: `${titles.order}.tiff`, mimeType: 'image/tiff', buffer: await orderTiff() },
    { name: `${titles.typed}.pdf`, mimeType: 'application/pdf', buffer: textPdf() },
  ]);
  const ids: Record<keyof typeof titles, string> = { contract: '', order: '', typed: '' };
  for (const key of Object.keys(titles) as (keyof typeof titles)[]) {
    const row = rowOf(page, titles[key]);
    await expect(row).toHaveCount(1);
    ids[key] = (await row.getAttribute('data-document')) ?? '';
  }

  // The scanned contract: a word only in the picture of page 4 finds it, quoted in bold.
  const contract = await findsAfterReading(page, 'Harrowgate', ids.contract, scanTimeout);
  await expect(contract.getByRole('blockquote').first().locator('strong')).toHaveText([
    /^Harrowgate$/i,
  ]);
  await findsAfterReading(page, '4471', ids.order, scanTimeout);
  await findsAfterReading(page, 'harbourmaster', ids.typed, workerTimeout);
  await findsAfterReading(page, 'Bristol', ids.contract, workerTimeout);

  // Version 2 of the contract, from its document page: Glasgow instead of Bristol on page 2.
  const panel = await openDocumentPage(page, titles.contract);
  const popUp = page.getByRole('dialog', { name: 'Upload new version' });
  await panel.getByRole('button', { name: 'Upload new version' }).click();
  await chooseFiles(popUp.getByRole('button', { name: /Choose a file/ }), [
    {
      name: `${titles.contract}.pdf`,
      mimeType: 'application/pdf',
      buffer: await contractScanPdf(2),
    },
  ]);
  await popUp.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 2 uploaded' })).toBeVisible();
  await expect(popUp).toHaveCount(0);

  await findsAfterReading(page, 'Glasgow', ids.contract, scanTimeout);
  await leavesOut(page, 'Bristol', ids.contract);

  // Tidied away through the api.
  await deleteLeftovers(page.request, { titles: Object.values(titles), tags: [] });
  expect((await page.request.post(`/api/v1/plugins/${ocr.name}/disable`)).status()).toBe(200);
  expect((await page.request.delete(`/api/v1/plugins/${ocr.name}?data=delete`)).status()).toBe(204);
});
