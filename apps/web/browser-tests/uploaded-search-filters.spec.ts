import { realPdf, wordFile } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { addTags, answer, type Named, tagNamed } from './api';
import { resultIds, searchFor } from './search';
import { signIn, signInOncePerFile, viewer } from './stack';

// Runs after the upload tests (files run in name order), on its own documents, uploaded by the
// Owner through the api: "Invoice A" (PDF, tagged Paid), "Invoice B" (PDF, no tag) and "Invoice C"
// (Word file, tagged Paid), with the tag "Paid" made (or found) first. The Owner searches "invoice"
// and clicks Tags › Paid, Type › PDF and Uploaded by › Me, each writing its word into the box; the
// buttons stay ticked once "invoice" is deleted from the box, and the Viewer, in a browser of its
// own, opens the copied link to the same box text and buttons. "Me" there is the Viewer, who
// uploaded nothing, so nothing shows until the Viewer unticks Me. The documents are trashed at the
// end, so the search words test after this one still finds only its own invoices.

signInOncePerFile();

/** Uploads `file` as the signed-in user through the api; the new document's id. */
async function upload(
  api: APIRequestContext,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<string> {
  const document = await answer<Named>(
    await api.post('/api/v1/documents', { multipart: { file } }),
  );
  return document.id;
}

const box = (page: Page) => page.getByRole('searchbox', { name: 'Search documents' });
const filters = (page: Page) => page.getByRole('group', { name: 'Filters' });
/** The filter button whose label starts with `name` ("Tags", "Tags: Paid"). */
const filterButton = (page: Page, name: string) =>
  filters(page).getByRole('button', { name: new RegExp(`^${name}`) });
/** The labels of the Tags, Type and Uploaded by buttons, in that order. */
const labelsOf = (page: Page) =>
  Promise.all(
    ['Tags', 'Type', 'Uploaded by'].map(async (name) => filterButton(page, name).textContent()),
  );

/** Opens the filter button `name`, clicks its choice `choice` and closes the menu with Esc. */
async function tick(page: Page, name: string, choice: string): Promise<void> {
  await filterButton(page, name).click();
  await page
    .getByRole('listbox', { name, exact: true })
    .getByRole('option', { name: choice, exact: true })
    .click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox', { name, exact: true })).toHaveCount(0);
}

test('the Owner clicks Tags, Type and Uploaded by into "invoice", the buttons stay ticked without "invoice", and the Viewer opens the copied link to the same words and buttons', async ({
  page,
  browser,
}) => {
  const api = page.request;
  const paid = await tagNamed(api, 'Paid');
  const a = await upload(api, {
    name: 'Invoice A.pdf',
    mimeType: 'application/pdf',
    buffer: realPdf(2048),
  });
  const b = await upload(api, {
    name: 'Invoice B.pdf',
    mimeType: 'application/pdf',
    buffer: realPdf(3072),
  });
  const c = await upload(api, {
    name: 'Invoice C.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: wordFile(),
  });
  await addTags(api, [a, c], [paid.id]);
  const ours = [a, b, c];

  /** Checks the box text, the three buttons' labels and which of our invoices show (any order). */
  const expectSearch = async (
    on: Page,
    words: string,
    labels: string[],
    shown: string[],
  ): Promise<void> => {
    await expect(on).toHaveURL(`/search?q=${encodeURIComponent(words)}`);
    await expect(box(on)).toHaveValue(words);
    await expect.poll(() => labelsOf(on)).toEqual(labels);
    await expect
      .poll(async () => (await resultIds(on)).filter((id) => ours.includes(id)).sort())
      .toEqual([...shown].sort());
  };

  await searchFor(page, 'invoice');
  await expectSearch(page, 'invoice', ['Tags', 'Type', 'Uploaded by'], [a, b, c]);

  await tick(page, 'Tags', 'Paid');
  await expectSearch(page, 'invoice tag:Paid', ['Tags: Paid', 'Type', 'Uploaded by'], [a, c]);

  await tick(page, 'Type', 'PDF');
  await expectSearch(
    page,
    'invoice tag:Paid type:pdf',
    ['Tags: Paid', 'Type: PDF', 'Uploaded by'],
    [a],
  );

  await tick(page, 'Uploaded by', 'Me');
  const ticked = ['Tags: Paid', 'Type: PDF', 'Uploaded by: Me'];
  await expectSearch(page, 'invoice tag:Paid type:pdf by:me', ticked, [a]);

  // "invoice" deleted from the box and Enter: the buttons stay ticked, Invoice A still shows.
  await box(page).fill('tag:Paid type:pdf by:me');
  await box(page).press('Enter');
  await expectSearch(page, 'tag:Paid type:pdf by:me', ticked, [a]);
  const link = page.url();

  // The Viewer, in a browser of its own, opens the copied link: the same words and buttons. "Me"
  // is whoever opens the link, and the Viewer uploaded nothing, so nothing shows until Me is unticked.
  const theirs = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const there = await theirs.newPage();
  await there.goto('/sign-in');
  await signIn(there, viewer);
  await expect(there).toHaveURL('/');
  await there.goto(link);
  await expectSearch(there, 'tag:Paid type:pdf by:me', ticked, []);
  await expect(there.getByText('No documents match these search words.')).toBeVisible();

  await tick(there, 'Uploaded by', 'Me');
  await expectSearch(there, 'tag:Paid type:pdf', ['Tags: Paid', 'Type: PDF', 'Uploaded by'], [a]);
  await theirs.close();

  for (const id of ours) {
    expect((await api.delete(`/api/v1/documents/${id}`)).status()).toBe(204);
  }
});
