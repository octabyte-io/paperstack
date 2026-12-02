import { invoiceFullAnswer as full, invoiceScanPdf } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import {
  ai,
  aiAndOcrUninstalled,
  aiIsOn,
  aiSectionIn,
  fakeAnswers,
  ocr,
  ocrIsOn,
  suggestionRow,
} from './ai';
import { answer, type Named } from './api';
import { chooseFiles } from './choose-files';
import { lineOf } from './fields';
import {
  deleteLeftovers,
  openDocumentPage,
  openPluginSettings,
  rowOf,
  workerTimeout,
} from './plugins';
import { sidebarLink, signInOncePerFile } from './stack';

// The AI settings demo, on the same stack as the AI demo (plugin-ai.spec.ts): 20 older tiny text
// documents uploaded and read before AI is on, then OCR on with Auto OCR on, AI on and pointed at
// the fake AI server, the tags "invoice" and "acme" and the invoice's five fields made, all through
// the api. Sara, the Owner, opens Settings → Plugins → AI and sets Title, Tags and Fields to Fill
// in automatically, leaving Description on Suggest. Ali uploads the scanned invoice.pdf: once OCR
// has read it, the document carries the AI's title, the tags "invoice" and "acme" and all five
// field values, its "AI suggestions" section lists them under "Filled in automatically", and the
// description and the new tag "Q3-2026" wait. Ali presses "Undo Total" and the Total is empty
// again. Sara ticks the 20 older documents, picks "Suggest with AI", confirms, and sees it start
// on 20 documents and end done on all 20. Failures and errors stay in the plugin's own tests.
// Runs before the upload and fields tests (files run in name order), which start from an
// organization with no documents, no plugins on and no fields, so at the end it deletes its
// documents, tags and fields for good and puts AI's and OCR's settings back and uninstalls them
// deleting their data, through the api.

signInOncePerFile();

test.use({ locale: 'en-US' });

/** The scanned invoice's title before the AI fills it in: its file name's. */
const uploadedTitle = 'invoice';

/** The 20 older documents' titles. */
const olderTitles = Array.from(
  { length: 20 },
  (_, n) => `Older note ${String(n + 1).padStart(2, '0')}`,
);

/** The tags the demo makes, and the new one the AI suggests. */
const tagNames = ['invoice', 'acme', 'Q3-2026'];

/** The invoice's five fields, each with its type and how its filled value shows. */
const fields = [
  { name: 'Customer', type: 'text', shown: 'Acme Corporation' },
  { name: 'Invoice Number', type: 'text', shown: 'INV-2041' },
  { name: 'Invoice Date', type: 'date', shown: 'Sep 20, 2026' },
  { name: 'Due Date', type: 'date', shown: 'Oct 20, 2026' },
  { name: 'Total', type: 'number', shown: '4,250.00' },
] as const;

/** How long OCR may take to read the scan, then AI to fill it in. */
const readingTimeout = 2 * workerTimeout;

/** The feature settings Sara sets, and what she leaves. */
const features = {
  Title: 'Fill in automatically',
  Tags: 'Fill in automatically',
  Fields: 'Fill in automatically',
};

/**
 * Deletes for good the demo's documents (`ids`, and any titled as the demo's ones), its tags and
 * the fields named as the demo's ones.
 */
async function tidyUp(api: APIRequestContext, ids: readonly string[] = []): Promise<void> {
  for (const id of ids) {
    expect((await api.delete(`/api/v1/documents/${id}`)).status()).toBe(204);
    expect((await api.delete(`/api/v1/trash/${id}`)).status()).toBe(204);
  }
  await deleteLeftovers(api, {
    titles: [uploadedTitle, full.title, ...olderTitles],
    tags: tagNames,
  });
  const { items } = await answer<{ items: Named[] }>(await api.get('/api/v1/fields'));
  const names = new Set<string>(fields.map(({ name }) => name));
  for (const { id } of items.filter(({ name }) => names.has(name))) {
    expect((await api.delete(`/api/v1/fields/${id}`)).status()).toBe(204);
  }
}

/** Uploads the 20 older documents through the api and waits until their words are read; their ids. */
async function olderDocuments(api: APIRequestContext): Promise<string[]> {
  const ids: string[] = [];
  for (const title of olderTitles) {
    const file = {
      name: `${title}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from(`${title}\n`),
    };
    ids.push(
      (await answer<Named>(await api.post('/api/v1/documents', { multipart: { file } }))).id,
    );
  }
  for (const id of ids) {
    await expect
      .poll(
        async () =>
          (await answer<{ state: string }>(await api.get(`/api/v1/documents/${id}/text`))).state,
        {
          timeout: workerTimeout,
        },
      )
      .toBe('read');
  }
  return ids;
}

/** Ticks the row of each of `titles` in the documents list. */
async function tick(page: Page, titles: readonly string[]): Promise<void> {
  for (const title of titles) await page.getByRole('checkbox', { name: `Select ${title}` }).check();
}

test('Sara sets Title, Tags and Fields to Fill in automatically: Ali’s scanned invoice gets them filled in, the description and the new tag waiting, and “Undo Total” empties the Total; Sara runs “Suggest with AI” on 20 older documents', async ({
  page,
}) => {
  test.setTimeout(8 * workerTimeout);
  const api = page.request;
  await tidyUp(api);
  const older = await olderDocuments(api);
  for (const [name, color] of [
    ['invoice', 'red'],
    ['acme', 'green'],
  ] as const) {
    await answer(await api.post('/api/v1/tags', { data: { name, color } }));
  }
  const fieldIds: Record<string, string> = {};
  for (const { name, type } of fields) {
    fieldIds[name] = (
      await answer<Named>(await api.post('/api/v1/fields', { data: { name, type } }))
    ).id;
  }
  await fakeAnswers({ answer: full });
  await ocrIsOn(api);
  await answer(
    await api.patch(`/api/v1/plugins/${ocr.name}/settings`, {
      data: { settings: { autoOcr: true } },
    }),
  );
  await aiIsOn(api, 'sk-demo-settings-2f7a90');

  // Sara sets Title, Tags and Fields to Fill in automatically; Description stays on Suggest.
  const form = await openPluginSettings(page, ai);
  for (const [label, option] of Object.entries(features)) {
    await form.getByLabel(label, { exact: true }).selectOption({ label: option });
  }
  await expect(form.getByLabel('Description', { exact: true })).toHaveValue('suggest');
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: `${ai.displayName} settings saved` }),
  ).toBeVisible();

  // Ali uploads the scanned invoice.pdf; once OCR has read it, the AI fills it in itself.
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: `${uploadedTitle}.pdf`, mimeType: 'application/pdf', buffer: await invoiceScanPdf() },
  ]);
  await expect(rowOf(page, uploadedTitle)).toHaveCount(1);
  const invoice = (await rowOf(page, uploadedTitle).getAttribute('data-document')) ?? '';
  await openDocumentPage(page, uploadedTitle);
  const filled = page.getByRole('list', { name: 'Filled in automatically' });
  await expect(filled.getByRole('listitem')).toHaveCount(8, { timeout: readingTimeout });

  // Its document page opened afresh, named by the AI's title: the tags, the five values and the
  // card.
  const panel = await openDocumentPage(page, full.title);
  const tags = panel.getByRole('region', { name: 'Tags', exact: true });
  await expect(tags).toContainText('invoice');
  await expect(tags).toContainText('acme');
  await expect(tags).not.toContainText('Q3-2026');
  const card = panel.getByRole('region', { name: 'Fields', exact: true });
  for (const { name, shown } of fields) {
    await expect(lineOf(card, name).getByRole('definition')).toHaveText(shown);
  }
  const section = aiSectionIn(panel);
  const lines = section
    .getByRole('list', { name: 'Filled in automatically' })
    .getByRole('listitem');
  await expect(lines).toHaveText([
    new RegExp(`^Title${full.title}Was: ${uploadedTitle}Undo$`, 'u'),
    /^Taginvoice/u,
    /^Tagacme/u,
    ...fields.map(({ name, shown }) => new RegExp(`^${name}${shown}Undo$`, 'u')),
  ]);

  // The description and the new tag wait.
  await expect(suggestionRow(section, 'Description')).toContainText(full.description);
  await expect(
    suggestionRow(section, 'Tags')
      .getByRole('list', { name: 'Suggested tags' })
      .getByRole('listitem'),
  ).toHaveText([/^Q3-2026new/u]);

  // "Undo Total" empties the Total.
  await section.getByRole('button', { name: 'Undo Total' }).click();
  await expect(lines.filter({ hasText: 'Total' })).toContainText('Undone by you');
  await expect(lineOf(card, 'Total').getByRole('definition')).not.toContainText('4,250.00');
  const { values } = await answer<{ values: { fieldId: string }[] }>(
    await api.get(`/api/v1/documents/${invoice}`),
  );
  expect(values.map(({ fieldId }) => fieldId)).not.toContain(fieldIds['Total']);

  // Sara ticks the 20 older documents and runs "Suggest with AI" on them.
  await page.goto('/');
  await tick(page, olderTitles);
  const bar = page.getByRole('toolbar', { name: 'Selected documents' });
  await expect(bar).toContainText('20 selected');
  await bar.getByRole('button', { name: 'Suggest with AI' }).click();
  const confirm = page.getByRole('alertdialog', {
    name: 'Send the words of the selected documents to your AI provider? Each document is one request, which your provider may charge for.',
  });
  await confirm.getByRole('button', { name: 'Suggest with AI' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Started Suggest with AI on 20 documents' }),
  ).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Suggest with AI done on 20 documents' }),
  ).toBeVisible({ timeout: workerTimeout });

  await tidyUp(api, [invoice, ...older]);
  await aiAndOcrUninstalled(api);
});
