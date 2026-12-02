import { twoPagePdf } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { deleteTopFolder, openNewTopFolder } from './folders';
import { pickTab } from './frames';
import { joinedMembers, stampedTeammate } from './join';
import { searchFor } from './search';
import { besideTitle } from './plugins';
import { signInOncePerFile } from './stack';

// Runs after the other upload tests and before the Viewer's (files run in name order). The Owner
// invites Sara and Ali as Members with invite links, makes "Contracts" and uploads a salary
// agreement and an office lease into it. Ali sees both until the Owner limits the salary agreement
// to Sara from its document page's Access tab, having been told Ali loses access: then it is gone
// for him from the folder, search and its link, while Sara sees it with the "Limited" tag and opens
// its preview. Moved to the top it stays limited and hidden from Ali. The Owner moves it to the
// trash and deletes Contracts at the end, so later flows don't meet them.

signInOncePerFile();

const documentRow = (page: Page, title: string) =>
  page.locator('[data-document]').filter({ has: page.getByTitle(title, { exact: true }) });

/** A missing document's link, as anyone gets it for a document that never existed. */
const unavailable = "This document isn't available. It may have been deleted.";

/**
 * Uploads a small PDF titled `title` into the folder on show, `folder`: one a reader can draw, since
 * Sara opens its preview, made unique by a comment naming it.
 */
async function upload(page: Page, folder: string, title: string) {
  await chooseFiles(page.getByRole('button', { name: `Upload to ${folder}`, exact: true }), {
    name: `${title}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.concat([twoPagePdf(), Buffer.from(`% ${title}\n`)]),
  });
  await expect(documentRow(page, title)).toBeVisible();
}

test('the Owner limits "Salary agreement" in Contracts to Sara: Ali loses it everywhere, Sara sees it "Limited", and it stays limited at the top', async ({
  page,
  browser,
}) => {
  const run = String(Date.now());
  const [sara, ali] = [stampedTeammate('Sara', run), stampedTeammate('Ali', run)];
  const joined = await joinedMembers(page, browser, [sara, ali]);
  const [saraPage, aliPage] = joined.map(({ them }) => them);
  if (!aliPage || !saraPage) throw new Error('Sara and Ali should have joined');

  // The Owner makes "Contracts" and uploads the salary agreement and a lease into it.
  const folderAddress = await openNewTopFolder(page, 'Contracts');
  const salary = `Salary agreement ${run}`;
  const lease = `Office lease ${run}`;
  await upload(page, 'Contracts', salary);
  await upload(page, 'Contracts', lease);
  // The upload panel closes by itself on Documents; on the document page it would stay, over the
  // Access tab's buttons.
  await expect(page.getByRole('region', { name: 'Uploads' })).toHaveCount(0, { timeout: 10_000 });
  const documentId = (await documentRow(page, salary).getAttribute('data-document')) ?? '';

  // Ali sees both.
  await aliPage.goto(folderAddress);
  await expect(documentRow(aliPage, salary)).toBeVisible();
  await expect(documentRow(aliPage, lease)).toBeVisible();

  // The Owner limits the salary agreement to Sara from its document page's Access tab, told first
  // that Ali loses it.
  await documentRow(page, salary).getByRole('link', { name: salary, exact: true }).click();
  await expect(page).toHaveURL(`/documents/${documentId}`);
  const main = page.getByRole('main');
  const access = (await pickTab(page, main, 'Access')).getByRole('region', {
    name: 'Who has access',
  });
  await expect(access.getByText('Follows folder Contracts')).toBeVisible();
  await access.getByRole('button', { name: 'Limit to chosen people' }).click();
  await access.getByRole('button', { name: `Add ${sara.name}` }).click();
  const losing = access.getByRole('status');
  await expect(losing).toContainText(ali.name);
  await expect(losing).not.toContainText(sara.name);
  await expect(losing).toContainText(`will lose access to ${salary}.`);
  await access.getByRole('button', { name: 'Limit', exact: true }).click();
  await expect(page.getByText(`Only the chosen people can see ${salary} now.`)).toBeVisible();
  await expect(access.getByText('Limited to chosen people')).toBeVisible();
  await expect(main.locator('header').getByText('Limited', { exact: true })).toBeVisible();

  // After a reload Ali sees only the lease; search finds nothing and the link shows "not found".
  await aliPage.goto(folderAddress);
  await expect(documentRow(aliPage, lease)).toBeVisible();
  await expect(documentRow(aliPage, salary)).toHaveCount(0);
  await searchFor(aliPage, salary);
  await expect(aliPage.getByText('No documents match these search words.')).toBeVisible();
  await aliPage.goto(`/?document=${documentId}`);
  await expect(aliPage.getByText(unavailable)).toBeVisible();

  // Sara sees it with the "Limited" tag and opens its preview.
  await saraPage.goto(folderAddress);
  const hers = documentRow(saraPage, salary);
  await expect(hers.getByText('Limited', { exact: true })).toBeVisible();
  await hers.getByRole('button', { name: `Preview ${salary}` }).click();
  const viewer = saraPage.getByRole('dialog', { name: `Preview of ${salary}` });
  await expect(viewer.locator('[data-page]').first()).toBeVisible();
  await saraPage.keyboard.press('Escape');

  // The Owner moves it to the top: it stays limited, and Ali still can't see it there.
  const folderField = (await pickTab(page, main, 'Details')).getByRole('region', {
    name: 'Folder',
  });
  await folderField.getByRole('button', { name: 'Contracts', exact: true }).click();
  await folderField.getByRole('treeitem', { name: 'No folder', exact: true }).click();
  await expect(folderField.getByRole('button', { name: 'No folder' })).toBeVisible();
  await pickTab(page, main, 'Access');
  await expect(access.getByText('Limited to chosen people')).toBeVisible();
  await page.goto('/');
  await expect(documentRow(page, salary).getByText('Limited', { exact: true })).toBeVisible();
  await aliPage.goto('/');
  await expect(documentRow(aliPage, lease)).toHaveCount(0);
  await expect(documentRow(aliPage, salary)).toHaveCount(0);

  for (const { theirs } of joined) await theirs.close();

  // The Owner moves it to the trash and deletes Contracts, so later flows don't meet them.
  await besideTitle(documentRow(page, salary)).click();
  const atTop = page.getByRole('dialog', { name: `Details for ${salary}` });
  await atTop.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Move to trash' }).click();
  await expect(documentRow(page, salary)).toHaveCount(0);
  await deleteTopFolder(page, 'Contracts');
});
