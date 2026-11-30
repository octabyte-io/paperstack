import { germanLetterJpg, receiptPicture } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';
import { answer } from './api';
import { chooseFiles } from './choose-files';
import {
  deleteLeftovers,
  installAndTurnOn,
  openDetails,
  openPluginMenu,
  openPlugins,
  rowOf,
  stepTimeout,
  workerTimeout,
} from './plugins';
import { findsAfterReading, leavesOut } from './search';
import { sidebarLink, signInOncePerFile } from './stack';

// The OCR settings demo, on a stack whose api image carries OCR built in, as `pnpm smoke`'s does
// (scripts/smoke-ocr.ts). Sara, the Owner, installs OCR, turns it on and opens its settings: Provider
// (Tesseract), Languages (English) and Auto OCR (on), in that order, each "Default", and below them
// the five built-in languages in the "Languages on this server" box. She ticks German and saves,
// uploads a German letter, and search finds it by "Größe". She turns Auto OCR off and uploads a
// scanned receipt: its OCR section says "Skipped" because Auto OCR was off, and search misses it;
// she presses "Run OCR" and search finds it. Runs before the other OCR demo and
// the upload tests (files run in name order), which start with OCR not installed and no
// documents, so at the end it deletes its documents for good and uninstalls OCR deleting its data,
// through the api.

signInOncePerFile();

const ocr = { name: 'ocr', displayName: 'OCR' };

const titles = { letter: 'OCR settings letter', receipt: 'OCR settings receipt' };

/** Opens OCR's details from its ⋯ menu, answering its settings form. */
async function openSettings(page: Page): Promise<Locator> {
  await openPlugins(page);
  await (await openPluginMenu(page, ocr)).getByRole('menuitem', { name: 'Details' }).click();
  const panel = page.getByRole('dialog', { name: `Details for ${ocr.displayName}` });
  const form = panel.getByRole('form', { name: `${ocr.displayName} settings` });
  await expect(form).toBeVisible();
  return form;
}

/** Saves the form, waiting for its toast, and closes the details. */
async function saveAndClose(page: Page, form: Locator): Promise<void> {
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: `${ocr.displayName} settings saved` }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close details' }).click();
  await expect(page.getByRole('dialog', { name: /^Details for / })).toHaveCount(0);
}

/** Uploads the JPG or PNG `buffer` titled `title` from Documents; answers its id once listed. */
async function upload(
  page: Page,
  title: string,
  file: { extension: 'jpg' | 'png'; mimeType: string; buffer: Buffer },
): Promise<string> {
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: `${title}.${file.extension}`, mimeType: file.mimeType, buffer: file.buffer },
  ]);
  const row = rowOf(page, title);
  await expect(row).toHaveCount(1);
  return (await row.getAttribute('data-document')) ?? '';
}

/** Deletes the demo's documents for good, puts OCR's settings back and uninstalls it with its data. */
async function tidyUp(api: APIRequestContext): Promise<void> {
  await deleteLeftovers(api, { titles: Object.values(titles), tags: [] });
  await answer(
    await api.patch(`/api/v1/plugins/${ocr.name}/settings`, {
      data: { settings: { provider: null, languages: null, autoOcr: null } },
    }),
  );
  expect((await api.post(`/api/v1/plugins/${ocr.name}/disable`)).status()).toBe(200);
  expect((await api.delete(`/api/v1/plugins/${ocr.name}?data=delete`)).status()).toBe(204);
}

test('Sara sees OCR’s Provider, Languages and Auto OCR on their defaults and five built-in languages, ticks German to find a German letter, and with Auto OCR off a new scan is read only once she presses Run OCR', async ({
  page,
}) => {
  test.setTimeout(5 * workerTimeout);
  await openPlugins(page);
  await installAndTurnOn(page, ocr);

  // Provider, Languages and Auto OCR, in that order, each on its default.
  let form = await openSettings(page);
  await expect(form.locator('[data-testid^="setting-field-"]')).toHaveCount(3);
  expect(
    await form
      .locator('[data-testid^="setting-field-"]')
      .evaluateAll((fields) => fields.map((field) => field.getAttribute('data-testid'))),
  ).toEqual(['setting-field-provider', 'setting-field-languages', 'setting-field-autoOcr']);
  for (const label of ['Provider', 'Languages', 'Auto OCR']) {
    await expect(form.getByTestId(`setting-tag-${label}`)).toHaveText('Default');
  }
  await expect(form.getByLabel('Provider', { exact: true }).locator('option:checked')).toHaveText(
    'Tesseract',
  );
  const languages = form.getByTestId('setting-field-languages');
  await expect(
    languages.getByRole('list', { name: 'Languages ticked' }).getByRole('listitem'),
  ).toHaveText(['English']);
  const autoOcr = form.getByRole('switch', { name: 'Auto OCR' });
  await expect(autoOcr).toBeChecked();

  // Below the form, the five languages built into the image, and no warning: English is installed.
  const box = page
    .getByRole('dialog', { name: `Details for ${ocr.displayName}` })
    .getByRole('region', { name: 'Languages on this server' });
  await expect(
    box
      .getByRole('list', { name: 'Installed languages' })
      .getByRole('listitem')
      .filter({ hasText: '· Built in' }),
  ).toHaveText([
    'English · Built in',
    'French · Built in',
    'German · Built in',
    'Italian · Built in',
    'Spanish · Built in',
  ]);
  await expect(box.getByRole('alert')).toHaveCount(0);

  // German ticked and saved: the German letter is found by a German word.
  await languages.getByRole('searchbox').fill('German');
  await languages.getByRole('checkbox', { name: 'German', exact: true }).check();
  await expect(
    languages.getByRole('list', { name: 'Languages ticked' }).getByRole('listitem'),
  ).toHaveText(['English', 'German']);
  await saveAndClose(page, form);
  const letter = await upload(page, titles.letter, {
    extension: 'jpg',
    mimeType: 'image/jpeg',
    buffer: await germanLetterJpg(),
  });
  await findsAfterReading(page, 'Größe', letter, workerTimeout);

  // Auto OCR off: a new scan is left Skipped, and search misses it.
  form = await openSettings(page);
  await form.getByRole('switch', { name: 'Auto OCR' }).click();
  await expect(form.getByRole('switch', { name: 'Auto OCR' })).not.toBeChecked();
  await saveAndClose(page, form);
  const receipt = await upload(page, titles.receipt, {
    extension: 'png',
    mimeType: 'image/png',
    buffer: await receiptPicture('png'),
  });
  const section = (await openDetails(page, titles.receipt)).getByRole('region', {
    name: ocr.displayName,
    exact: true,
  });
  await expect(section.getByText('Skipped', { exact: true })).toBeVisible({
    timeout: workerTimeout,
  });
  await expect(section).toContainText('Auto OCR was off.');
  await leavesOut(page, 'Starbucks', receipt);

  // Run OCR still reads it, Auto OCR off or not.
  const again = (await openDetails(page, titles.receipt)).getByRole('region', {
    name: ocr.displayName,
    exact: true,
  });
  await again.getByRole('button', { name: 'Run OCR', exact: true }).click();
  await expect(again.getByText('Done', { exact: true })).toBeVisible({ timeout: workerTimeout });
  await findsAfterReading(page, 'Starbucks', receipt, stepTimeout);

  await tidyUp(page.request);
});
