import { type APIRequestContext, expect, test } from '@playwright/test';
import { aiAndOcrUninstalled, aiIsOn, aiSectionIn, fakeAnswers, ocrIsOn } from './ai';
import { answer, type Named } from './api';
import { chooseFiles } from './choose-files';
import { lineOf } from './fields';
import { deleteLeftovers, openDocumentPage, rowOf, workerTimeout } from './plugins';
import { sidebarLink, signInOncePerFile } from './stack';

// The AI fields demo, on the same stack as the AI demo (plugin-ai.spec.ts): with OCR on and Auto
// OCR off, AI on and pointed at the fake AI server, and the fields "Invoice Number" (text),
// "Invoice Date" and "Due Date" (date), "Customer" (text) and "Total" (number) made, all through
// the api, Ali uploads a text invoice. Its "AI suggestions" section shows Invoice Number 1042, the
// two dates as dates, Customer Acme Corporation and Total 4,250.00. He takes them all with Accept
// all; the Fields card shows them, and the documents list filtered by Due Date finds the invoice.
// Edit, Reject and a value struck through stay in the plugin's own tests. Runs before the upload
// and fields tests (files run in name order), which start from an organization with no documents,
// no plugins on and no fields, so at the end it deletes its document and fields for good and
// uninstalls AI and OCR deleting their data, through the api.

signInOncePerFile();

test.use({ locale: 'en-US' });

const titles = {
  uploaded: 'Acme invoice 1042',
  accepted: 'Invoice 1042 from Northwind Supplies',
};

/** The text invoice Ali uploads. */
const invoiceText = [
  'Northwind Supplies',
  'Invoice 1042',
  'Customer: Acme Corporation',
  'Invoice date: 2026-09-20',
  'Due date: 2026-10-20',
  'Total: 4,250.00',
  '',
].join('\n');

/** The demo's fields, each with its type, what the fake answers for it and how it then shows. */
const fields = [
  { name: 'Invoice Number', type: 'text', value: '1042', shown: '1042' },
  { name: 'Invoice Date', type: 'date', value: '2026-09-20', shown: 'Sep 20, 2026' },
  { name: 'Due Date', type: 'date', value: '2026-10-20', shown: 'Oct 20, 2026' },
  { name: 'Customer', type: 'text', value: 'Acme Corporation', shown: 'Acme Corporation' },
  { name: 'Total', type: 'number', value: '4250.00', shown: '4,250.00' },
] as const;

/** What the fake answers for the invoice, as a real model would. */
const invoiceFieldsAnswer = {
  title: titles.accepted,
  description: 'Northwind Supplies invoice 1042 to Acme Corporation for 4,250.00, due 2026-10-20.',
  tags: [],
  fields: fields.map(({ name, value }) => ({ field: name, values: [value] })),
};

/** Deletes for good the demo's documents and the fields named as the demo's ones. */
async function tidyUp(api: APIRequestContext): Promise<void> {
  await deleteLeftovers(api, { titles: Object.values(titles), tags: [] });
  const { items } = await answer<{ items: Named[] }>(await api.get('/api/v1/fields'));
  const names = new Set<string>(fields.map(({ name }) => name));
  for (const { id } of items.filter(({ name }) => names.has(name))) {
    expect((await api.delete(`/api/v1/fields/${id}`)).status()).toBe(204);
  }
}

test('Ali’s new invoice gets Invoice Number, Invoice Date, Due Date, Customer and Total suggested; he takes them with Accept all, the Fields card shows them and filtering by Due Date finds it', async ({
  page,
}) => {
  test.setTimeout(4 * workerTimeout);
  const api = page.request;
  await tidyUp(api);
  const ids: Record<string, string> = {};
  for (const { name, type } of fields) {
    ids[name] = (
      await answer<Named>(await api.post('/api/v1/fields', { data: { name, type } }))
    ).id;
  }
  await ocrIsOn(api);
  await aiIsOn(api, 'sk-demo-fields-4c8e20');
  await fakeAnswers({ answer: invoiceFieldsAnswer });

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: `${titles.uploaded}.txt`, mimeType: 'text/plain', buffer: Buffer.from(invoiceText) },
  ]);
  await expect(rowOf(page, titles.uploaded)).toHaveCount(1);
  const main = await openDocumentPage(page, titles.uploaded);
  const section = aiSectionIn(main);

  // One row per field, in field order, each value shown as the field shows it.
  const rows = section.getByRole('list', { name: 'Suggested field values' }).getByRole('listitem');
  await expect(rows).toHaveCount(fields.length, { timeout: workerTimeout });
  await expect(rows).toHaveText(
    fields.map(({ name, shown }) => new RegExp(`^${name}${shown}Accept`, 'u')),
  );

  // Accept all takes the title, the description and every field, all still empty, and sums it up
  // in one note: the page's heading then shows the accepted title.
  await section.getByRole('button', { name: 'Accept all' }).click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Accepted the title and the description. Saved 5 fields.' }),
  ).toBeVisible({ timeout: workerTimeout });
  await expect(main.getByRole('heading', { level: 1, name: titles.accepted })).toBeVisible();
  for (const { name } of fields) {
    await expect(
      section.getByRole('listitem', { name, exact: true }).getByRole('img', { name: 'Accepted' }),
    ).toBeVisible();
  }

  // The Fields card shows them at once.
  const card = main.getByRole('region', { name: 'Fields', exact: true });
  for (const { name, shown } of fields) {
    await expect(lineOf(card, name).getByRole('definition')).toHaveText(shown);
  }

  // The list filtered by Due Date on 20 Oct 2026 finds the invoice.
  await page.goto(`/?field=${ids['Due Date'] ?? ''}:on:2026-10-20`);
  await expect(rowOf(page, titles.accepted)).toHaveCount(1);

  await tidyUp(api);
  await aiAndOcrUninstalled(api);
});
