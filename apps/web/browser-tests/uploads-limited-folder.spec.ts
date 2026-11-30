import { twoPagePdf } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import { deleteTopFolder, openNewTopFolder } from './folders';
import { joinedMembers, stampedTeammate } from './join';
import { resultIds, searchFor } from './search';
import { signInOncePerFile } from './stack';

// Runs after the other upload tests and before the Viewer's (files run in name order). The Owner
// invites Sara, Tom and Ali as Members with invite links (the stack has no email set up), makes
// "HR" and uploads a document into it. Ali, signed in with HR on screen, then loses it when the
// Owner limits HR to Sara and Tom through "Who has access": HR, its document, its search result
// and its links are gone for him as if they never were, while Sara still opens the document's
// preview and finds it in search. The Owner deletes HR at the end, so the Viewer's tests still find only "Receipts" at
// the top.

signInOncePerFile();

const tree = (page: Page) => page.getByRole('navigation', { name: 'Folders' });
/** HR in the folder tree: named "HR", or "HR Limited" (its badge) once it is limited. */
const hrLink = (page: Page) => tree(page).getByRole('link', { name: /^HR( Limited)?$/ });
const documentRow = (page: Page, title: string) =>
  page.locator('[data-document]').filter({ has: page.getByTitle(title, { exact: true }) });

/** A missing document's link, as anyone gets it for a document that never existed. */
const unavailable = "This document isn't available. It may have been deleted.";

test('the Owner limits "HR" to Sara and Tom: Ali loses HR, its document, its search result and its links, while Sara still opens the preview', async ({
  page,
  browser,
}) => {
  const run = String(Date.now());
  const [sara, tom, ali] = [
    stampedTeammate('Sara', run),
    stampedTeammate('Tom', run),
    stampedTeammate('Ali', run),
  ];
  const joined = await joinedMembers(page, browser, [sara, tom, ali]);
  const [saraPage, , aliPage] = joined.map(({ them }) => them);
  if (!aliPage || !saraPage) throw new Error('Sara and Ali should have joined');

  // The Owner makes "HR" at the top and uploads a document into it.
  const folderAddress = await openNewTopFolder(page, 'HR');
  const title = `Salary bands ${run}`;
  await chooseFiles(page.getByRole('button', { name: 'Upload to HR', exact: true }), {
    name: `${title}.pdf`,
    mimeType: 'application/pdf',
    // A PDF a reader can draw, since Sara opens its preview; the comment keeps each run's file new.
    buffer: Buffer.concat([twoPagePdf(), Buffer.from(`% ${title}\n`)]),
  });
  const row = documentRow(page, title);
  await expect(row).toBeVisible();
  const documentId = (await row.getAttribute('data-document')) ?? '';
  const documentAddress = `/?document=${documentId}`;

  // Ali, already signed in, sees HR and its document.
  await aliPage.goto(folderAddress);
  await expect(hrLink(aliPage)).toBeVisible();
  await expect(documentRow(aliPage, title)).toBeVisible();

  // The Owner limits HR to Sara and Tom.
  await clickUntil(
    page.getByRole('button', { name: 'Who has access', exact: true }),
    page.getByRole('dialog', { name: 'Who has access to HR' }),
  );
  const panel = page.getByRole('dialog', { name: 'Who has access to HR' });
  // The choice shows what is saved: it turns once the api has limited HR, not on the click itself
  // (so a click, not Playwright's check, which wants the click alone to turn it).
  const onlyPeople = panel.getByRole('radio', { name: 'Only people with access' });
  await onlyPeople.click();
  await expect(page.getByText('Only people with access can see HR now.')).toBeVisible();
  await expect(onlyPeople).toBeChecked();
  for (const teammate of [sara, tom]) {
    await panel.getByRole('combobox', { name: 'Add people' }).fill(teammate.name);
    await panel.getByRole('option', { name: teammate.name }).click();
    await panel.getByRole('button', { name: 'Level to give: Can view' }).click();
    await page.getByRole('menuitemradio', { name: /^Can delete/ }).click();
    await panel.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText(`${teammate.name} can delete in HR now.`)).toBeVisible();
  }
  const people = panel.getByRole('region', { name: 'People with access' });
  await expect(people).toContainText(sara.name);
  await expect(people).toContainText(tom.name);
  await expect(people).not.toContainText(ali.name);
  await panel.press('Escape');
  await expect(page.getByText('Limited', { exact: true }).first()).toBeVisible();

  // After a reload, HR is gone for Ali: from the tree, the documents list and search.
  await aliPage.goto('/');
  await expect(hrLink(aliPage)).toHaveCount(0);
  await expect(documentRow(aliPage, title)).toHaveCount(0);
  await searchFor(aliPage, title);
  await expect(aliPage.getByText('No documents match these search words.')).toBeVisible();
  await expect(aliPage.locator('[data-document]')).toHaveCount(0);

  // Its links answer as for things that never existed.
  await aliPage.goto(folderAddress);
  await expect(aliPage.getByRole('heading', { name: 'Folder not found', level: 1 })).toBeVisible();
  await aliPage.goto(documentAddress);
  await expect(aliPage.getByText(unavailable)).toBeVisible();
  await expect(aliPage.getByRole('dialog', { name: `Details for ${title}` })).toHaveCount(0);

  // Sara still sees HR and its document, and opens the preview.
  await saraPage.goto('/');
  await hrLink(saraPage).click();
  await expect(saraPage.getByRole('heading', { name: 'HR', level: 1 })).toBeVisible();
  const hers = documentRow(saraPage, title);
  await expect(hers).toBeVisible();
  await hers.getByRole('button', { name: `Preview ${title}` }).click();
  const viewer = saraPage.getByRole('dialog', { name: `Preview of ${title}` });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator('[data-page]').first()).toBeVisible();
  await saraPage.keyboard.press('Escape');
  await searchFor(saraPage, title);
  await expect.poll(() => resultIds(saraPage)).toContain(documentId);

  for (const { theirs } of joined) await theirs.close();

  // The Owner deletes HR, so later flows don't meet it.
  await deleteTopFolder(page, 'HR');
});
