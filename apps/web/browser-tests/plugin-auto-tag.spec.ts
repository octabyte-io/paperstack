import { realPdf, solidPng, textFile } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import {
  chipsOf,
  deleteLeftovers,
  expectTags,
  openPlugins,
  pluginRow,
  rowOf,
  stepTimeout,
  takePluginStep,
  workerTimeout,
} from './plugins';
import { sidebarLink, signInOncePerFile } from './stack';

// The Auto-tag demo, on a stack whose plugins folder holds the built "Auto-tag by file type", as
// `pnpm smoke`'s does (scripts/smoke-plugins.ts). Sara, the Owner, installs it on Settings →
// Plugins and turns it on: the approval pop-up shows its two scopes and she clicks "Approve and
// turn on". She uploads a PDF and a PNG, and with nobody clicking they get "PDF" and "Image". The
// audit log filtered to the plugin shows both tags added, each with the Plugin badge. She turns it
// off and uploads a text file: once its thumbnail is in (so its event was delivered), it has no
// "Text" tag, and the first two keep theirs. Runs before the upload tests (files run in name
// order), which start from an organization with no documents, so at the end it deletes its
// documents and tags for good and uninstalls the plugin deleting its data
// (so no Kept row is left), through the api.

signInOncePerFile();

const autoTag = { name: 'auto-tag', displayName: 'Auto-tag by file type' };

const titles = { pdf: 'Auto-tag invoice', png: 'Auto-tag photo', text: 'Auto-tag notes' };

/** Deletes the demo's documents for good, its tags and the plugin, so later files find none of them. */
async function tidyUp(api: APIRequestContext): Promise<void> {
  await deleteLeftovers(api, { titles: Object.values(titles), tags: ['PDF', 'Image'] });
  expect((await api.delete(`/api/v1/plugins/${autoTag.name}?data=delete`)).status()).toBe(204);
}

test('Sara turns Auto-tag on through the approval pop-up; a PDF and a PNG get "PDF" and "Image", the audit log shows the plugin did it, and once it is off a text file stays untagged', async ({
  page,
}) => {
  test.setTimeout(5 * workerTimeout);
  await openPlugins(page);
  const row = pluginRow(page, autoTag.name);
  await expect(row).toContainText('Not installed');
  await takePluginStep(page, autoTag, {
    step: 'Install…',
    title: `Install ${autoTag.displayName}?`,
    action: 'Install',
  });
  await expect(row).toContainText('Installed');

  // The pop-up asks for its two scopes, both things it can change.
  await clickUntil(
    row.getByRole('button', { name: `More for ${autoTag.displayName}` }),
    page.getByRole('menu'),
  );
  await page.getByRole('menuitem', { name: 'Turn on…' }).click();
  const approval = page.getByRole('dialog', { name: `Turn on ${autoTag.displayName}?` });
  const canChange = approval.getByRole('region', { name: 'It can change' });
  await expect(canChange.getByRole('listitem')).toHaveText([
    'Upload, change and delete documentsdocuments:write',
    'Make and change tagstags:write',
  ]);
  await approval.getByRole('button', { name: 'Approve and turn on' }).click();
  await expect(approval).toHaveCount(0, { timeout: stepTimeout });
  await expect(row).toContainText('Enabled');

  // She uploads a PDF and a PNG; the plugin tags them by their type.
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: `${titles.pdf}.pdf`, mimeType: 'application/pdf', buffer: realPdf(3072) },
    {
      name: `${titles.png}.png`,
      mimeType: 'image/png',
      buffer: await solidPng(120, 120, '#00ff00'),
    },
  ]);
  const pdf = rowOf(page, titles.pdf);
  const png = rowOf(page, titles.png);
  // Both in the list before any reload, which would cut an upload still on its way.
  await expect(pdf).toHaveCount(1);
  await expect(png).toHaveCount(1);
  await expectTags(page, pdf, ['PDF']);
  await expectTags(page, png, ['Image']);

  // The audit log, filtered to the plugin: its two tags added, each with the Plugin badge.
  await sidebarLink(page, 'Settings').click();
  await page
    .getByRole('list', { name: 'Settings sections' })
    .getByRole('link', { name: 'Audit log', exact: true })
    .click();
  await expect(page).toHaveURL('/settings/audit-log');
  const doers = page.getByRole('listbox', { name: 'Plugins' });
  await clickUntil(page.getByRole('button', { name: 'Person', exact: true }), doers);
  await doers.getByRole('option', { name: autoTag.displayName, exact: true }).click();
  await expect(page.getByRole('list', { name: 'Filtered by' })).toContainText(
    `Done by plugin: ${autoTag.displayName}`,
  );
  const entries = page.getByRole('table', { name: 'Audit log' }).locator('[data-entry]');
  const addedTags = entries.filter({ hasText: 'Added a tag to a document' });
  // The two were tagged at the same time, so in either order.
  await expect(addedTags).toHaveCount(2);
  for (const title of [titles.pdf, titles.png]) {
    await expect(
      addedTags.filter({
        hasText: new RegExp(
          `${autoTag.displayName}\\s*Plugin.*Added a tag to a document.*${title}`,
        ),
      }),
    ).toHaveCount(1);
  }

  // Off: a text file is left untagged, even once its thumbnail is in.
  await openPlugins(page);
  await takePluginStep(page, autoTag, {
    step: 'Turn off…',
    title: `Turn off ${autoTag.displayName}?`,
    action: 'Turn off',
  });
  await expect(row).toContainText('Installed');
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: `${titles.text}.txt`, mimeType: 'text/plain', buffer: textFile('txt') },
  ]);
  const text = rowOf(page, titles.text);
  await expect(text.locator('[data-page-tile] img')).toHaveCount(1, { timeout: workerTimeout });
  await page.reload();
  await expect(text.locator('[data-page-tile] img')).toHaveCount(1);
  await expect(chipsOf(text)).toHaveCount(0);
  await expect(chipsOf(pdf)).toHaveText(['PDF']);
  await expect(chipsOf(png)).toHaveText(['Image']);

  await tidyUp(page.request);
});
