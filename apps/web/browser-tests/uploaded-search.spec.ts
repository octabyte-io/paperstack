import { realPdf } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { resultIds, searchFor } from './search';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), on its own freshly uploaded files, and
// before the Viewer tests, which search for "contract" too: "Signed Contract 2024" (the word in its
// title) and "Lease papers" (the word only in its description, "contract renewal") are found, the
// first above the second, and "Old supplier contract", in the trash, is not.

signInOncePerFile();

const pdf = (title: string) => ({
  name: `${title}.pdf`,
  mimeType: 'application/pdf',
  buffer: realPdf(2048),
});

/** The Documents list's row titled `title`. */
const rowOf = (page: Page, title: string) =>
  page.locator('[data-document]').filter({ hasText: title });

test('the Owner searches "contract" from the top bar: the title match comes above the description match, the matched word is bold, the trashed one is left out, and a result opens in the details panel', async ({
  page,
}) => {
  const titles = ['Signed Contract 2024', 'Lease papers', 'Old supplier contract'];
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), titles.map(pdf));
  const [signed = '', lease = '', old = ''] = await Promise.all(
    titles.map(async (title) => {
      await expect(rowOf(page, title)).toBeVisible();
      return (await rowOf(page, title).getAttribute('data-document')) ?? '';
    }),
  );
  const api = page.request;
  expect(
    (
      await api.patch(`/api/v1/documents/${lease}`, { data: { description: 'contract renewal' } })
    ).status(),
  ).toBe(200);
  expect((await api.delete(`/api/v1/documents/${old}`)).status()).toBe(204);

  await searchFor(page, 'contract');

  const results = page.getByRole('list', { name: 'Results' });
  const signedResult = results.locator(`[data-document="${signed}"]`);
  await expect(signedResult).toBeVisible();
  await expect(results.locator(`[data-document="${lease}"]`)).toBeVisible();
  const ids = await resultIds(page);
  expect(ids.indexOf(signed)).toBeLessThan(ids.indexOf(lease));
  expect(ids).not.toContain(old);
  await expect(signedResult.locator('strong')).toHaveText(['Contract']);

  // Its title links to its document page; a click anywhere else on it (here its line of facts,
  // type first) opens the details panel.
  await expect(
    signedResult.getByRole('link', { name: 'Signed Contract 2024', exact: true }),
  ).toHaveAttribute('href', `/documents/${signed}`);
  await signedResult.getByText(/^PDF · /).click();
  await expect(
    page.getByRole('dialog', { name: 'Details for Signed Contract 2024' }),
  ).toBeVisible();
  await expect(page).toHaveURL(`/search?q=contract&document=${signed}`);
});
