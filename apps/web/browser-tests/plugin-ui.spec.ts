import { realPdf } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { answer } from './api';
import { clickUntil } from './click-until';
import {
  besideTitle,
  deleteLeftovers,
  installAndTurnOn,
  openDocumentPage,
  openPluginPage,
  openPlugins,
  pluginRow,
  rowOf,
  workerTimeout,
} from './plugins';
import { signIn, signInOncePerFile, viewer } from './stack';

// The plugin UI demo, on a stack whose plugins folder holds the built "Auto-tag by file type" and
// the test-only "UI check" (not official, with a "Look closer" toolbar button, a "UI check notes"
// section and a UI file), as `pnpm smoke`'s does (scripts/smoke-plugins.ts). Sara, the Owner, turns
// Auto-tag on through the approval pop-up: its row and its page say "Official", and its page lists
// what it adds to PaperStack. On a PDF she sees Re-tag in the details panel's header and its ⋯
// menu, where Re-tag answers with a toast, and on its document page the "Auto-tag" section saying
// why the PDF got its tag. A Viewer sees the section, and no Re-tag in either place. Auto-tag is
// turned off behind their backs: Sara's click on Re-tag on the page says it was turned off and her
// entries leave at once, and the Viewer's section is gone once their tab gets focus back. UI check,
// turned on, shows its button on a document, which answers with a toast, and its section in a
// sandboxed frame on the document page, and its page carries no note. Runs before the upload tests (files run in name order), which
// start from an organization with no documents, so each test deletes its documents and tags for
// good and uninstalls its plugin deleting its data (so no Kept row is left), through the api.

signInOncePerFile();

const autoTag = { name: 'auto-tag', displayName: 'Auto-tag by file type' };
const uiCheck = { name: 'ui-check', displayName: 'UI check' };

const titles = { invoice: 'Plugin UI invoice', notes: 'Plugin UI notes' };

/** Uploads a small PDF titled `title` through the api. */
async function uploadPdf(api: APIRequestContext, title: string): Promise<void> {
  await answer(
    await api.post('/api/v1/documents', {
      multipart: {
        file: { name: `${title}.pdf`, mimeType: 'application/pdf', buffer: realPdf(3072) },
      },
    }),
  );
}

/**
 * Opens Documents afresh (a document uploaded through the api since the page loaded shows only on
 * a fresh load) and the details panel of the document titled `title`, and answers the panel.
 */
async function openDetails(page: Page, title: string) {
  await page.goto('/');
  const panel = page.getByRole('dialog', { name: /^Details for / });
  await clickUntil(besideTitle(rowOf(page, title)), panel);
  return panel;
}

/** The plugins the page's `GET /api/v1/plugin-ui` read lists, as it opens a document's panel. */
async function listedOnOpening(page: Page, title: string): Promise<string[]> {
  const read = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/v1/plugin-ui',
  );
  await openDetails(page, title);
  const { plugins } = (await (await read).json()) as { plugins: { name: string }[] };
  return plugins.map(({ name }) => name);
}

test('Sara turns Auto-tag on, sees it Official, and on a PDF uses Re-tag from its panel and sees its section; a Viewer sees the section and no Re-tag; once it is off a click says so and the entries leave, on focus too', async ({
  page,
  browser,
}) => {
  test.setTimeout(5 * workerTimeout);
  await uploadPdf(page.request, titles.invoice);

  // Turned on through the approval pop-up: official, on its row and its page, with what it adds.
  await openPlugins(page);
  await installAndTurnOn(page, autoTag);
  await expect(pluginRow(page, autoTag.name)).toContainText('Official');
  const details = await openPluginPage(page, autoTag);
  await expect(page.getByRole('main').locator('header')).toContainText('Official');
  await expect(details).not.toContainText('aren’t shown on documents yet');
  const adds = details.getByRole('region', { name: 'Adds to PaperStack' });
  await expect(adds.getByRole('listitem')).toHaveText([
    'Re-tagDocument toolbarMembers and up, with Edit on the document',
    'Re-tagDocument actions menuMembers and up, with Edit on the document',
    'Auto-tagDocument page sectionEveryone, with View on the document',
    'Auto-tag historyDocument page tabEveryone, with View on the document',
    'Auto-taggedDocument factsEveryone, with View on the document',
    'Re-tagDocuments list selection barMembers and up, with Edit on the document',
    'Re-tagDocuments list row menuMembers and up, with Edit on the document',
    'Auto-tagIts page in Settings → PluginsOwner and Admins',
  ]);
  await expect(adds).toContainText('Not shown on limited documents');

  // On the PDF: Re-tag in the panel's header and its ⋯ menu, which answers with a toast.
  const panel = await openDetails(page, titles.invoice);
  const inPanel = panel.getByRole('button', { name: 'Re-tag', exact: true });
  await expect(inPanel).toBeVisible();
  const menu = page.getByRole('menu');
  await clickUntil(panel.getByRole('button', { name: 'More', exact: true }), menu);
  await expect(menu.getByRole('menuitem', { name: /^Re-tag/ })).toContainText(autoTag.displayName);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await inPanel.click();
  // Tagged by the event already, or by this click: the tag's name is the PDF tag's setting.
  await expect(page.getByText(/^(Already tagged|Tagged) \S/)).toBeVisible({
    timeout: workerTimeout,
  });

  // Its document page: Re-tag in the header, and the section saying why.
  const main = await openDocumentPage(page, titles.invoice);
  const retag = main.getByRole('button', { name: 'Re-tag', exact: true });
  await expect(retag).toBeVisible();
  const section = main.getByRole('region', { name: 'Auto-tag', exact: true });
  await expect(section).toContainText('File type is PDF', { timeout: workerTimeout });

  // A Viewer, in a browser of their own: the section, and no Re-tag anywhere.
  const theirs = await browser.newContext();
  const them = await theirs.newPage();
  await them.goto('/sign-in');
  await signIn(them, viewer);
  await expect(them).toHaveURL('/');
  const theirPanel = await openDetails(them, titles.invoice);
  await expect(theirPanel.getByRole('button', { name: 'Re-tag', exact: true })).toHaveCount(0);
  const theirMenu = them.getByRole('menu');
  await clickUntil(theirPanel.getByRole('button', { name: 'More', exact: true }), theirMenu);
  await expect(theirMenu.getByRole('menuitem', { name: 'Download' })).toBeVisible();
  await expect(theirMenu.getByRole('menuitem', { name: /^Re-tag/ })).toHaveCount(0);
  await them.keyboard.press('Escape');
  const theirMain = await openDocumentPage(them, titles.invoice);
  const theirSection = theirMain.getByRole('region', { name: 'Auto-tag', exact: true });
  await expect(theirSection).toContainText('File type is PDF', { timeout: workerTimeout });
  await expect(theirMain.getByRole('button', { name: 'Re-tag', exact: true })).toHaveCount(0);

  // Turned off behind both pages' backs. Sara's click gets 409: the toast says so, and Auto-tag's
  // entries leave her page at once.
  expect((await page.request.post(`/api/v1/plugins/${autoTag.name}/disable`)).status()).toBe(200);
  await retag.click();
  await expect(page.getByText(`${autoTag.displayName} was turned off`)).toBeVisible();
  await expect(retag).toHaveCount(0);
  await expect(section).toHaveCount(0);

  // The Viewer's tab gets focus back: the section is gone.
  await expect(theirSection).toBeVisible();
  await them.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(theirSection).toHaveCount(0);
  await theirs.close();

  await deleteLeftovers(page.request, { titles: [titles.invoice], tags: ['PDF'] });
  expect((await page.request.delete(`/api/v1/plugins/${autoTag.name}?data=delete`)).status()).toBe(
    204,
  );
});

test('UI check, a plugin that is not official, shows its button on a document, which answers, and its section in a sandboxed frame, and its page carries no note', async ({
  page,
}) => {
  test.setTimeout(2 * workerTimeout);
  await answer(await page.request.post(`/api/v1/plugins/${uiCheck.name}/install`));
  await answer(
    await page.request.post(`/api/v1/plugins/${uiCheck.name}/enable`, {
      data: { approvedScopes: [] },
    }),
  );
  await uploadPdf(page.request, titles.notes);

  // The page's read of plugin-ui lists it: its button shows and answers, and its section shows in a
  // sandboxed frame on the document page.
  expect(await listedOnOpening(page, titles.notes)).toContain(uiCheck.name);
  const panel = page.getByRole('dialog', { name: /^Details for / });
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText(titles.notes);
  await panel.getByRole('button', { name: 'Look closer' }).click();
  await expect(page.getByText('Looked closer')).toBeVisible({
    timeout: workerTimeout,
  });
  await expect(
    (await openDocumentPage(page, titles.notes))
      .getByRole('region', { name: 'UI check notes' })
      .locator('iframe'),
  ).toHaveAttribute('sandbox', 'allow-scripts allow-forms');

  // Its row has no Official badge, and its page carries no note that its buttons aren't shown.
  await openPlugins(page);
  const row = pluginRow(page, uiCheck.name);
  await expect(row).toContainText('Enabled');
  await expect(row).not.toContainText('Official');
  const details = await openPluginPage(page, uiCheck);
  await expect(details).not.toContainText('aren’t shown on documents yet');
  await expect(details.getByRole('region', { name: 'Adds to PaperStack' })).toContainText(
    'Look closer',
  );

  await deleteLeftovers(page.request, { titles: [titles.notes], tags: [] });
  expect((await page.request.post(`/api/v1/plugins/${uiCheck.name}/disable`)).status()).toBe(200);
  expect((await page.request.delete(`/api/v1/plugins/${uiCheck.name}?data=delete`)).status()).toBe(
    204,
  );
});
