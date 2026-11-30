import { realPdf, solidPng } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { answer, type Named } from './api';
import {
  deleteLeftovers,
  installAndTurnOn,
  expectTags,
  openPluginMenu,
  openPlugins,
  pluginRow,
  rowOf,
  stepTimeout,
  takePluginStep,
  workerTimeout,
} from './plugins';
import { sidebarLink, signInOncePerFile } from './stack';

// The plugin data demo, on a stack whose plugins folder holds the built "Auto-tag by file type", as
// `pnpm smoke`'s does (scripts/smoke-plugins.ts; there the older one, whose data upgrade is
// smoke's own step, never the browser's). Sara, the Owner, installs Auto-tag and turns it on, and
// a PDF and a PNG uploaded through the api get "PDF" and "Image". Its details say "Data it keeps:
// 2 records", and "What’s counted" opens the "Tagged documents" line. She uninstalls it keeping
// its data: the Kept data box shows its Kept row with the 2 records. "Install again" picks the
// data up (2 records again), then she uninstalls it deleting its data, typing its name: the Kept
// row is gone, and her documents and their tags are all still there. Runs before the upload tests
// (files run in name order), which start from an organization with no documents, so at the end it
// deletes its documents and tags for good, through the api.

signInOncePerFile();

const autoTag = { name: 'auto-tag', displayName: 'Auto-tag by file type' };

const documents = [
  { title: 'Data demo invoice', tag: 'PDF' },
  { title: 'Data demo photo', tag: 'Image' },
] as const;

/**
 * Uploads the PDF and the PNG through the api (the upload panel of the documents list would stay
 * open over the plugins page's buttons).
 */
async function uploadDocuments(api: APIRequestContext): Promise<void> {
  const [invoice, photo] = documents;
  const files = [
    { name: `${invoice.title}.pdf`, mimeType: 'application/pdf', buffer: realPdf(3072) },
    {
      name: `${photo.title}.png`,
      mimeType: 'image/png',
      buffer: await solidPng(120, 120, '#ff9900'),
    },
  ];
  for (const file of files)
    await answer(await api.post('/api/v1/documents', { multipart: { file } }));
}

/** Opens Auto-tag's details and checks they say it keeps 2 records, then closes them. */
async function expectTwoRecords(page: Page): Promise<void> {
  await (await openPluginMenu(page, autoTag)).getByRole('menuitem', { name: 'Details' }).click();
  const details = page.getByRole('dialog', { name: `Details for ${autoTag.displayName}` });
  const kept = details.getByTestId('plugin-data');
  await expect(kept).toHaveText(/^2 records/);
  await details.getByRole('button', { name: 'What’s counted' }).click();
  await expect(details.getByRole('listitem').filter({ hasText: 'Tagged documents' })).toHaveText(
    /^Tagged documents2/,
  );
  await details.getByRole('button', { name: 'Close details' }).click();
  await expect(details).toHaveCount(0);
}

/** The tags the api lists named one of the demo's. */
async function demoTags(api: APIRequestContext): Promise<string[]> {
  const names: string[] = [];
  for (const { tag } of documents) {
    const { items } = await answer<{ items: Named[] }>(
      await api.get(`/api/v1/tags?name=${encodeURIComponent(tag)}`),
    );
    names.push(...items.map(({ name }) => name));
  }
  return names;
}

test('Sara’s Auto-tag keeps 2 records; uninstalled keeping them they show as Kept, "Install again" picks them up, and uninstalling deleting them by typing its name leaves her documents and tags as they were', async ({
  page,
}) => {
  test.setTimeout(5 * workerTimeout);
  await openPlugins(page);
  const row = pluginRow(page, autoTag.name);
  const keptBox = page.getByRole('region', { name: 'Kept data' });
  await expect(row).toContainText('Not installed');
  await expect(keptBox).toHaveCount(0);

  await installAndTurnOn(page, autoTag);

  // A PDF and a PNG, each tagged by Auto-tag, which keeps a record of each.
  await uploadDocuments(page.request);
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  for (const { title, tag } of documents) await expectTags(page, rowOf(page, title), [tag]);
  await openPlugins(page);
  await expectTwoRecords(page);

  // Off, then uninstalled keeping its data, picked first: its Kept row shows the 2 records.
  await takePluginStep(page, autoTag, {
    step: 'Turn off…',
    title: `Turn off ${autoTag.displayName}?`,
    action: 'Turn off',
  });
  await (await openPluginMenu(page, autoTag)).getByRole('menuitem', { name: 'Uninstall…' }).click();
  const uninstall = page.getByRole('dialog', { name: `Uninstall ${autoTag.displayName}?` });
  await expect(uninstall).toContainText('Its data: 2 records');
  await expect(uninstall.getByRole('radio', { name: /^Keep its data/ })).toBeChecked();
  await uninstall.getByRole('button', { name: 'Uninstall', exact: true }).click();
  await expect(uninstall).toHaveCount(0, { timeout: stepTimeout });
  await expect(row).toContainText('Not installed');
  const keptRow = keptBox.getByRole('listitem', { name: autoTag.displayName });
  await expect(keptRow).toContainText('Kept');
  await expect(keptRow).toContainText('2 records');

  // Installed again from its Kept row: the data is picked up, and the Kept row goes.
  await keptRow.getByRole('button', { name: 'Install again' }).click();
  const install = page.getByRole('dialog', { name: `Install ${autoTag.displayName}?` });
  await install.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(install).toHaveCount(0, { timeout: stepTimeout });
  await expect(row).toContainText('Installed');
  await expect(keptBox).toHaveCount(0);
  await expectTwoRecords(page);

  // Uninstalled deleting its data: only once its exact name is typed.
  await (await openPluginMenu(page, autoTag)).getByRole('menuitem', { name: 'Uninstall…' }).click();
  await expect(uninstall).toContainText('Its data: 2 records');
  await uninstall.getByRole('radio', { name: /^Delete its data/ }).check();
  const deleteButton = uninstall.getByRole('button', { name: 'Uninstall and delete data' });
  await expect(deleteButton).toBeDisabled();
  await uninstall
    .getByRole('textbox', { name: `Type ${autoTag.name} to confirm` })
    .fill(autoTag.name);
  await deleteButton.click();
  await expect(uninstall).toHaveCount(0, { timeout: stepTimeout });
  await expect(row).toContainText('Not installed');
  await expect(keptBox).toHaveCount(0);

  // Her documents and their tags are all still there.
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  for (const { title, tag } of documents) await expectTags(page, rowOf(page, title), [tag]);
  expect((await demoTags(page.request)).toSorted()).toEqual(['Image', 'PDF']);

  await deleteLeftovers(page.request, {
    titles: documents.map(({ title }) => title),
    tags: documents.map(({ tag }) => tag),
  });
});
