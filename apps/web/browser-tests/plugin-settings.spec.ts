import { realPdf, twoPagePdf } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Page, type Response, test } from '@playwright/test';
import { answer } from './api';
import { chooseFiles } from './choose-files';
import {
  chipsOf,
  deleteLeftovers,
  expectTags,
  openPluginMenu,
  openPlugins,
  pluginRow,
  rowOf,
  stepTimeout,
  takePluginStep,
  workerTimeout,
  type ShownPlugin,
} from './plugins';
import { owner, sidebarLink, signInOncePerFile } from './stack';

// The plugin settings demo, on a stack whose plugins folder holds the built "Auto-tag by file type"
// and the test-only "Settings check" (one setting of every kind), as `pnpm smoke`'s does
// (scripts/smoke-plugins.ts). Sara, the Owner, turns Auto-tag on and opens its details: all six
// settings say "Default". A PDF tag name that is too long is refused, at the top of the form and
// under the field; she sets "Scans", saves and sees "Changed", and a PDF she uploads is tagged
// "Scans". She switches tagging off, and the next PDF gets no tag. She installs Settings check and
// fills in its signature; turning it on lists "Fill in API key first", and trying anyway opens its
// form with the API key marked. She enters the key, saves, turns it on, and sees "Set <today> by
// Sara" with Replace. After a reload the key is in no page's HTML and no response body, and the
// audit log shows "Changed a plugin's settings" with "API key: set" and no value. Runs before the
// upload tests (files run in name order), which start from an organization with no documents, so
// at the end it deletes its documents and tag for good and uninstalls both plugins
// deleting their data (so no Kept row is left), through the api.

signInOncePerFile();

const autoTag = { name: 'auto-tag', displayName: 'Auto-tag by file type' };
const settingsCheck = { name: 'settings-check', displayName: 'Settings check' };

const titles = { scans: 'Settings demo scan', untagged: 'Settings demo untagged' };

/** The API key Sara enters: fresh each run, so nothing could hold it before. */
const apiKey = `demo-key-${String(Date.now())}-${Math.random().toString(36).slice(2)}`;

const autoTagLabels = [
  'Tag new documents by file type',
  'PDF tag',
  'Image tag',
  'Word tag',
  'Spreadsheet tag',
  'Text tag',
];

/** Opens `plugin`'s details from its ⋯ menu, answering its settings form. */
async function openSettings(page: Page, plugin: ShownPlugin) {
  await (await openPluginMenu(page, plugin)).getByRole('menuitem', { name: 'Details' }).click();
  const panel = page.getByRole('dialog', { name: `Details for ${plugin.displayName}` });
  const form = panel.getByRole('form', { name: `${plugin.displayName} settings` });
  await expect(form).toBeVisible();
  return { panel, form };
}

/** Saves the form, waiting for its toast. */
async function saveSettings(page: Page, plugin: ShownPlugin, form: ReturnType<Page['locator']>) {
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: `${plugin.displayName} settings saved` }),
  ).toBeVisible();
}

async function closeDetails(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Close details' }).click();
  await expect(page.getByRole('dialog', { name: /^Details for / })).toHaveCount(0);
}

/**
 * Uploads the PDF `bytes` titled `title` from the documents list, answering its row once it is
 * listed.
 */
async function uploadPdf(page: Page, title: string, bytes: Buffer) {
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: `${title}.pdf`, mimeType: 'application/pdf', buffer: bytes },
  ]);
  const row = rowOf(page, title);
  // In the list before any reload, which would cut an upload still on its way.
  await expect(row).toHaveCount(1);
  return row;
}

/** The day a secret set today shows, as the form words it ("25 Oct"). */
const today = () =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date());

/** Deletes the demo's documents for good, its tag and both plugins, so later files find none of them. */
async function tidyUp(api: APIRequestContext): Promise<void> {
  await deleteLeftovers(api, { titles: Object.values(titles), tags: ['Scans'] });
  for (const { name } of [autoTag, settingsCheck]) {
    expect((await api.post(`/api/v1/plugins/${name}/disable`)).status()).toBe(200);
    expect((await api.delete(`/api/v1/plugins/${name}?data=delete`)).status()).toBe(204);
  }
}

test('Sara renames Auto-tag’s PDF tag to Scans and switches tagging off, then fills in Settings check’s API key to turn it on; the key never comes back and the audit log says only that it was set', async ({
  page,
}) => {
  test.setTimeout(5 * workerTimeout);
  // Auto-tag on through the api: the Auto-tag demo walks the approval pop-up.
  await answer(await page.request.post(`/api/v1/plugins/${autoTag.name}/install`));
  await answer(
    await page.request.post(`/api/v1/plugins/${autoTag.name}/enable`, {
      data: { approvedScopes: ['documents:write', 'tags:write'] },
    }),
  );

  // Every setting starts on its default.
  await openPlugins(page);
  let { form } = await openSettings(page, autoTag);
  for (const label of autoTagLabels) {
    await expect(form.getByTestId(`setting-tag-${label}`)).toHaveText('Default');
  }

  // A tag name that is too long is refused, at the top and under the field.
  const pdfTag = form.getByLabel('PDF tag', { exact: true });
  await pdfTag.fill('Scanned paperwork from the front office, sorted by week');
  await form.getByRole('button', { name: 'Save changes' }).click();
  const tooLong = 'PDF tag must be at most 50 characters';
  await expect(
    form.getByRole('alert').filter({ hasText: 'Not saved: 1 field needs fixing' }),
  ).toContainText(`PDF tag: ${tooLong}`);
  await expect(form.getByTestId('setting-field-pdfTag')).toContainText(tooLong);

  // "Scans" is saved and shows as Changed.
  await pdfTag.fill('Scans');
  await saveSettings(page, autoTag, form);
  await expect(form.getByTestId('setting-tag-PDF tag')).toHaveText('Changed');
  await closeDetails(page);

  const scanned = await uploadPdf(page, titles.scans, realPdf(3072));
  await expectTags(page, scanned, ['Scans']);

  // Tagging switched off: the next PDF gets no tag, even once its thumbnail is in.
  await openPlugins(page);
  ({ form } = await openSettings(page, autoTag));
  await form.getByRole('switch', { name: 'Tag new documents by file type' }).click();
  await saveSettings(page, autoTag, form);
  await expect(form.getByTestId('setting-tag-Tag new documents by file type')).toHaveText(
    'Changed',
  );
  await closeDetails(page);
  // One a PDF reader can draw, so its thumbnail shows its event was delivered.
  const untagged = await uploadPdf(page, titles.untagged, twoPagePdf());
  await expect(untagged.locator('[data-page-tile] img')).toHaveCount(1, { timeout: workerTimeout });
  await page.reload();
  await expect(untagged.locator('[data-page-tile] img')).toHaveCount(1);
  await expect(chipsOf(untagged)).toHaveCount(0);
  await expect(chipsOf(scanned)).toHaveText(['Scans']);

  // Settings check: installed, its signature filled in, it still needs its API key.
  await openPlugins(page);
  await takePluginStep(page, settingsCheck, {
    step: 'Install…',
    title: `Install ${settingsCheck.displayName}?`,
    action: 'Install',
  });
  const checkRow = pluginRow(page, settingsCheck.name);
  await expect(checkRow).toContainText('Installed');
  ({ form } = await openSettings(page, settingsCheck));
  await form.getByLabel('Signature', { exact: true }).fill(`Kind regards, ${owner.name}`);
  await saveSettings(page, settingsCheck, form);
  await closeDetails(page);

  // The save shows in the list at once: only the API key is still to fill in.
  await (
    await openPluginMenu(page, settingsCheck)
  )
    .getByRole('menuitem', { name: 'Turn on…' })
    .click();
  const approval = page.getByRole('dialog', { name: `Turn on ${settingsCheck.displayName}?` });
  await expect(
    approval.getByRole('list', { name: 'Before turning it on' }).getByRole('listitem'),
  ).toHaveText(['Fill in API key first']);
  // Trying anyway opens its form with the API key marked.
  await approval.getByRole('button', { name: 'Approve and turn on' }).click();
  await expect(approval).toHaveCount(0, { timeout: stepTimeout });
  const panel = page.getByRole('dialog', { name: `Details for ${settingsCheck.displayName}` });
  form = panel.getByRole('form', { name: `${settingsCheck.displayName} settings` });
  await expect(form).toContainText(`Fill in API key to turn ${settingsCheck.displayName} on.`);
  const keyField = form.getByTestId('secret-field-apiKey');
  await expect(form.getByTestId('needed-apiKey')).toBeVisible();
  await keyField.getByLabel('API key', { exact: true }).fill(apiKey);
  await saveSettings(page, settingsCheck, form);
  await closeDetails(page);

  await takePluginStep(page, settingsCheck, {
    step: 'Turn on…',
    title: `Turn on ${settingsCheck.displayName}?`,
    action: 'Approve and turn on',
  });
  await expect(checkRow).toContainText('Enabled');

  // After a reload, the key shows only as set by her today, in no page and no answer.
  const bodies: Promise<string>[] = [];
  const keep = (response: Response) => {
    bodies.push(response.text().catch(() => ''));
  };
  page.on('response', keep);
  await page.reload();
  ({ form } = await openSettings(page, settingsCheck));
  const set = form.getByTestId('secret-field-apiKey');
  await expect(set).toContainText(`Set ${today()} by ${owner.name}`);
  await expect(set.getByRole('button', { name: 'Replace' })).toBeVisible();
  expect(await page.content()).not.toContain(apiKey);
  page.off('response', keep);
  const seen = await Promise.all(bodies);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((body) => body.includes(apiKey))).toEqual([]);
  await closeDetails(page);

  // The audit log says the API key was set, and never what it is.
  await page
    .getByRole('list', { name: 'Settings sections' })
    .getByRole('link', { name: 'Audit log', exact: true })
    .click();
  await expect(page).toHaveURL('/settings/audit-log');
  const entries = page.getByRole('table', { name: 'Audit log' }).locator('[data-entry]');
  await entries
    .filter({ hasText: /Changed a plugin’s settings.*Settings check/ })
    .first()
    .click();
  const entry = page.getByRole('dialog', { name: 'Audit entry: Changed a plugin’s settings' });
  const changed = entry.getByRole('region', { name: 'What changed' });
  await expect(changed.getByText('API key', { exact: true })).toBeVisible();
  await expect(changed).toContainText(/API key\s*set/);
  expect(await page.content()).not.toContain(apiKey);

  await tidyUp(page.request);
});
