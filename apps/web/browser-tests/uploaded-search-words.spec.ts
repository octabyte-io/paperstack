import { realPdf } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { addTags, fieldNamed, setValue, tagNamed } from './api';
import { chooseFiles } from './choose-files';
import { resultIds, searchFor } from './search';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), on its own freshly uploaded files, and
// before the Viewer tests, which search "tag:paid" too. The Owner makes the text field "Customer"
// and the tag "Paid" through the api (or finds them), and leaves "Invoice A" (Customer "Acme
// Industries", tagged Paid), "Invoice B" (Acme Industries, no tag) and "Invoice C" (Customer "Zeta
// Ltd", tagged Paid). The HTTP smoke, later, finds this "Customer" field for its own guess check.

signInOncePerFile();

const titles = ['Invoice A', 'Invoice B', 'Invoice C'];

/** The Documents list's row titled `title`. */
const rowOf = (page: Page, title: string) =>
  page.locator('[data-document]').filter({ hasText: title });

/** Uploads the three invoices and fills in their Customer values and Paid tags; their ids. */
async function uploadInvoices(page: Page): Promise<string[]> {
  await chooseFiles(
    page.getByRole('button', { name: 'Upload to Documents' }),
    titles.map((title) => ({
      name: `${title}.pdf`,
      mimeType: 'application/pdf',
      buffer: realPdf(2048),
    })),
  );
  const ids = await Promise.all(
    titles.map(async (title) => {
      await expect(rowOf(page, title)).toBeVisible();
      return (await rowOf(page, title).getAttribute('data-document')) ?? '';
    }),
  );
  const [a = '', b = '', c = ''] = ids;
  const api = page.request;
  const customer = await fieldNamed(api, 'Customer', 'text');
  const paid = await tagNamed(api, 'Paid');
  await setValue(api, a, customer.id, 'Acme Industries');
  await setValue(api, b, customer.id, 'Acme Industries');
  await setValue(api, c, customer.id, 'Zeta Ltd');
  await addTags(api, [a, c], [paid.id]);
  return ids;
}

test('the Owner narrows "invoice" by Customer and tag, then fixes a misspelled key with one click from the mistake card', async ({
  page,
}) => {
  const [invoiceA] = await uploadInvoices(page);

  await searchFor(page, 'invoice customer:acme tag:paid');
  const results = page.getByRole('list', { name: 'Results' });
  await expect(results.locator(`[data-document="${invoiceA ?? ''}"]`)).toBeVisible();
  expect(await resultIds(page)).toEqual([invoiceA]);

  await searchFor(page, 'custmer:acme tag:paid');
  const card = page.getByRole('alert', { name: 'Search words not understood' });
  await expect(card).toContainText('There’s no search key or field called');
  await expect(results).toHaveCount(0);

  await card.getByRole('button', { name: 'customer:acme', exact: true }).click();
  await expect(page).toHaveURL(`/search?q=${encodeURIComponent('customer:acme tag:paid')}`);
  await expect(page.getByRole('searchbox', { name: 'Search documents' })).toHaveValue(
    'customer:acme tag:paid',
  );
  await expect(card).toHaveCount(0);
  await expect(results.locator(`[data-document="${invoiceA ?? ''}"]`)).toBeVisible();
  expect(await resultIds(page)).toEqual([invoiceA]);
});
