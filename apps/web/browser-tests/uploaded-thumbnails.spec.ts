import { plainZip, solidPng, twoPagePdf } from '@paperstack/config/test-files';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { openDocumentPage } from './plugins';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), as the Owner on freshly uploaded files of
// its own: the worker makes each thumbnail in the background, and the list shows it without a
// reload. Pictures are told apart by the colour in their middle, never by a screenshot.

signInOncePerFile();

/** How long a thumbnail may take to show: the worker's first PDF starts Poppler, and the list checks again 5, 10, 20 and 40 s after an upload, then every minute. */
const pictureTimeout = 90_000;

/** The list's row titled `title`. */
const rowOf = (page: Page, title: string) =>
  page.locator('[data-document]').filter({ has: page.getByTitle(title, { exact: true }) });

/** A row's page tile: the type icon until the thumbnail is there. */
const tileOf = (row: Locator) => row.locator('[data-page-tile]');

/**
 * The main colour in the middle of the tile's thumbnail, read from its pixels once the picture has
 * loaded: "red", "green", "blue" or "other". None while there is no picture or it hasn't loaded.
 */
const pictureColour = (tile: Locator) =>
  tile.evaluate((element) => {
    const picture = element.querySelector('img');
    if (!picture?.complete || picture.naturalWidth === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const drawing = canvas.getContext('2d');
    if (!drawing) return null;
    drawing.drawImage(picture, 0, 0);
    const middle = drawing.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
    const [red = 0, green = 0, blue = 0] = middle;
    const only = (main: number, ...others: number[]) => main > 200 && others.every((o) => o < 60);
    if (only(red, green, blue)) return 'red';
    if (only(green, red, blue)) return 'green';
    if (only(blue, red, green)) return 'blue';
    return 'other';
  });

/** Waits until `tile` shows a loaded thumbnail of version `version`, in `colour`. */
async function expectPicture(tile: Locator, version: number, colour: string): Promise<void> {
  await expect.poll(() => pictureColour(tile), { timeout: pictureTimeout }).toBe(colour);
  await expect(tile.locator('img')).toHaveAttribute(
    'src',
    new RegExp(`/api/v1/documents/[^/]+/versions/${String(version)}/thumbnail$`),
  );
}

/** Expects `tile` to show only its type icon, no picture. */
async function expectIconOnly(tile: Locator): Promise<void> {
  await expect(tile.locator('img')).toHaveCount(0);
  await expect(tile.locator('svg')).toBeVisible();
}

test('a PNG and a 2-page PDF get their thumbnail without a reload, a new version swaps it for the new picture, and a ZIP keeps its icon', async ({
  page,
}) => {
  test.setTimeout(4 * pictureTimeout);
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    {
      name: 'Green square.png',
      mimeType: 'image/png',
      buffer: await solidPng(300, 300, '#00ff00'),
    },
    { name: 'Red cover.pdf', mimeType: 'application/pdf', buffer: twoPagePdf() },
    // ZIP is not on the default list of allowed types, but a Word file is: one is a zip inside, and
    // a plain zip named .docx is taken as one. It never gets a thumbnail either.
    {
      name: 'Old receipts.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: plainZip(),
    },
  ]);
  const png = rowOf(page, 'Green square');
  const pdf = rowOf(page, 'Red cover');
  const zip = rowOf(page, 'Old receipts');
  await expect(png).toHaveCount(1);
  await expect(pdf).toHaveCount(1);
  await expect(zip).toHaveCount(1);

  // Each row shows its icon first, then its picture: the PNG's own colour, and the PDF's page 1
  // (red, not page 2's blue).
  await expectIconOnly(tileOf(png));
  await expectIconOnly(tileOf(pdf));
  await expectPicture(tileOf(png), 1, 'green');
  await expectPicture(tileOf(pdf), 1, 'red');
  // The worker has had its turn: the ZIP still has only its icon.
  await expectIconOnly(tileOf(zip));

  // A new version in another colour, from the document page: back on the list, the row shows the
  // new picture.
  const panel = await openDocumentPage(page, 'Green square');
  const popUp = page.getByRole('dialog', { name: 'Upload new version' });
  await panel.getByRole('button', { name: 'Upload new version' }).click();
  await chooseFiles(popUp.getByRole('button', { name: /Choose a file/ }), [
    { name: 'Blue square.png', mimeType: 'image/png', buffer: await solidPng(300, 300, '#0000ff') },
  ]);
  await popUp.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 2 uploaded' })).toBeVisible();
  await expect(panel.locator('header').getByText('v2', { exact: true })).toBeVisible();
  await page.goto('/');
  await expect(png.getByText('v2', { exact: true })).toBeVisible();
  await expectPicture(tileOf(png), 2, 'blue');
  await expectIconOnly(tileOf(zip));
});
