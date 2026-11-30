import { accentedText, solidPng, twoPagePdf } from '@paperstack/config/test-files';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), as the Owner, each test on its own freshly
// uploaded file. The viewer fetches the file from the api's `/preview`, which sends it with the
// same safety headers as a download (`attachment`, and a CSP `sandbox`): these tests prove the
// browser still draws it. Runs before the Viewer's tests, which preview "Red and blue pages".

signInOncePerFile();

/** Uploads `file` to Documents and returns its row once it is in the list. */
async function upload(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<Locator> {
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), file);
  const title = file.name.replace(/\.[^.]+$/, '');
  const row = page
    .locator('[data-document]')
    .filter({ has: page.getByTitle(title, { exact: true }) });
  await expect(row).toHaveCount(1);
  return row;
}

/** The floating viewer on the document titled `title`. */
const viewerOf = (page: Page, title: string) =>
  page.getByRole('dialog', { name: `Preview of ${title}` });

/**
 * The main colour in the middle of a drawn PDF page's canvas: "red", "blue" or "other"; none while
 * the canvas is missing or blank (pdf.js hasn't drawn it yet).
 */
const pageColour = (page: Locator) =>
  page.evaluate((box) => {
    const canvas = box.querySelector('canvas');
    if (!canvas || canvas.width === 0) return null;
    const drawing = canvas.getContext('2d');
    if (!drawing) return null;
    const [red = 0, green = 0, blue = 0, alpha = 0] = drawing.getImageData(
      canvas.width >> 1,
      canvas.height >> 1,
      1,
      1,
    ).data;
    if (alpha === 0) return null;
    const only = (main: number, ...others: number[]) => main > 200 && others.every((o) => o < 60);
    if (only(red, green, blue)) return 'red';
    if (only(blue, red, green)) return 'blue';
    return 'other';
  });

test("the Owner opens a real 2-page PDF with the row's eye: both pages are drawn from /preview, sent as an attachment under a sandbox CSP, and Esc closes back to its details", async ({
  page,
}) => {
  const row = await upload(page, {
    name: 'Red and blue pages.pdf',
    mimeType: 'application/pdf',
    // A comment after its end, so the thumbnail test's upload of the same PDF warns of no duplicate.
    buffer: Buffer.concat([twoPagePdf(), Buffer.from('% preview\n')]),
  });
  const id = await row.getAttribute('data-document');

  const fetched = page.waitForResponse((response) => response.url().endsWith('/preview'));
  await row.getByRole('button', { name: 'Preview Red and blue pages' }).click();
  const viewer = viewerOf(page, 'Red and blue pages');
  await expect(viewer).toBeVisible();
  await expect(page).toHaveURL(`/?document=${id ?? ''}&preview`);

  // The bytes came from /preview with the download's safety headers still on them.
  const response = await fetched;
  expect(response.url()).toMatch(new RegExp(`/api/v1/documents/${id ?? ''}/preview$`));
  expect(response.status()).toBe(200);
  const headers = response.headers();
  expect(headers['content-type']).toBe('application/pdf');
  expect(headers['content-disposition']).toMatch(/^attachment;/);
  expect(headers['content-security-policy']).toContain('sandbox');

  // Both pages are drawn, each in its own colour: page 1 red, page 2 blue.
  const pages = viewer.locator('[data-page]');
  await expect(pages).toHaveCount(2);
  await expect.poll(() => pageColour(pages.nth(0))).toBe('red');
  await expect.poll(() => pageColour(pages.nth(1))).toBe('blue');
  await expect(viewer.getByText('Page 1 of 2', { exact: true })).toBeVisible();

  // Esc closes it back to the document's details, and the address follows.
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(page).toHaveURL(`/?document=${id ?? ''}`);
  await expect(page.getByRole('dialog', { name: 'Details for Red and blue pages' })).toBeVisible();
});

test('the Owner previews an uploaded PNG: the picture shows', async ({ page }) => {
  const row = await upload(page, {
    name: 'Green tile.png',
    mimeType: 'image/png',
    buffer: await solidPng(300, 200, '#00ff00'),
  });

  await row.getByRole('button', { name: 'Preview Green tile' }).click();
  const picture = viewerOf(page, 'Green tile').getByRole('img', { name: 'Green tile' });
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(300);
});

test('the Owner previews an uploaded TXT: its accented letters show as written', async ({
  page,
}) => {
  const row = await upload(page, {
    name: 'Café notes.txt',
    mimeType: 'text/plain',
    buffer: accentedText(),
  });

  await row.getByRole('button', { name: 'Preview Café notes' }).click();
  const viewer = viewerOf(page, 'Café notes');
  await expect(viewer.getByText('Café crème for Zoë and José')).toBeVisible();
  await expect(viewer.getByText('Über façade, señor')).toBeVisible();
});

test('the Owner previews a CSV: "No preview yet", and its Download saves the file', async ({
  page,
}) => {
  const row = await upload(page, {
    name: 'Rent table.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Month,Rent\nMarch,950\nApril,950\n', 'utf8'),
  });

  await row.getByRole('button', { name: 'Preview Rent table' }).click();
  const viewer = viewerOf(page, 'Rent table');
  await expect(viewer.getByText('No preview yet')).toBeVisible();

  // The message's own Download, under the top bar's.
  const saving = page.waitForEvent('download');
  await viewer.getByRole('link', { name: 'Download Rent table' }).last().click();
  expect((await saving).suggestedFilename()).toBe('Rent table.csv');
});
