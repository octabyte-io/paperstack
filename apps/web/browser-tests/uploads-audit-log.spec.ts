import { realPdf } from '@paperstack/config/test-files';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { tagNamed } from './api';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import { lineOf } from './fields';
import { besideTitle } from './plugins';
import { owner, sidebarLink, signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), in a folder "Old" of its own that it
// deletes at the end, so the Viewer tests find the folders as the folders test left them. Walks
// the audit log demo as the Owner: upload "Invoice March" into "Old", rename it "Invoice April"
// and tag it, then read what that wrote in Settings › Audit log, filtered to the document (earlier
// tests leave many entries, so nothing trusts the top of the whole list): the upload's entry sent
// `document.created`, which the worker delivers to Search text and Thumbnail, and the rename's
// sent `document.updated`, which nothing listens for; delete "Old" and find its entry with the
// document's one folded under it. (The Viewer's side is in viewer.spec.ts.)

signInOncePerFile();

/** The Owner's name as a pattern, to find in a row's text. */
const ownerName = owner.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tree = (page: Page) => page.getByRole('navigation', { name: 'Folders' });
const table = (page: Page) => page.getByRole('table', { name: 'Audit log' });
const entries = (within: Locator) => within.locator('[data-entry]');
/** The audit log's row whose What cell is exactly `name`. */
const rowAbout = (page: Page, name: string) =>
  entries(table(page)).filter({
    has: page.getByRole('cell', { name, exact: true }),
  });
const detailsPanel = (page: Page, activity: string) =>
  page.getByRole('dialog', { name: `Audit entry: ${activity}` });
/** A details panel's "Event it sent" part. */
const eventPart = (panel: Locator) => panel.getByRole('region', { name: 'Event it sent' });
/** The line of the event part's handler shown as `label` ("Search text"). */
const handler = (part: Locator, label: string) =>
  part.getByRole('list', { name: 'Handlers' }).getByRole('listitem', { name: label });

/**
 * How long the worker may take to deliver an upload's event to both handlers: the first PDF
 * starts Poppler, and the worker checks for waiting events at least every few seconds.
 */
const deliveryTimeout = 90_000;

/** Opens Settings › Audit log from the sidebar, with no filter. */
async function openAuditLog(page: Page): Promise<void> {
  await sidebarLink(page, 'Settings').click();
  await expect(page).toHaveURL('/settings/organization');
  await page
    .getByRole('list', { name: 'Settings sections' })
    .getByRole('link', { name: 'Audit log', exact: true })
    .click();
  await expect(page).toHaveURL('/settings/audit-log');
  await expect(page.getByRole('heading', { name: 'Audit log', level: 1 })).toBeVisible();
}

/** Ticks `activity` in the filter bar's Activity menu, waits for its chip, and closes the menu. */
async function filterByActivity(page: Page, activity: string): Promise<void> {
  const menu = page.getByRole('listbox', { name: 'Activities' });
  await clickUntil(page.getByRole('button', { name: 'Activity', exact: true }), menu);
  await menu.getByRole('option', { name: activity, exact: true }).click();
  await expect(page.getByRole('list', { name: 'Filtered by' })).toContainText(
    `Activity: ${activity}`,
  );
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

test('the Owner uploads "Invoice March" into "Old", renames and tags it, reads it all in the audit log, then deletes "Old" and finds the document folded under it', async ({
  page,
}) => {
  const tag = await tagNamed(page.request, 'Checked');
  await clickUntil(
    page.getByRole('button', { name: 'New', exact: true }),
    page.getByRole('menuitem', { name: 'New folder' }),
  );
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  const dialog = page.getByRole('dialog', { name: 'New folder' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Old');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  await tree(page).getByRole('link', { name: 'Old', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Old', level: 1 })).toBeVisible();

  const file = { name: 'Invoice March.pdf', mimeType: 'application/pdf', buffer: realPdf(3584) };
  await chooseFiles(page.getByRole('button', { name: 'Upload to Old', exact: true }), file);
  const row = page.locator('[data-document]').filter({ hasText: 'Invoice March' });
  await expect(row).toBeVisible();
  await besideTitle(row).click();
  const panel = page.getByRole('dialog', { name: /^Details for / });
  await panel.getByRole('button', { name: 'Edit title' }).click();
  const titleBox = panel.getByRole('textbox', { name: 'Title' });
  await titleBox.fill('Invoice April');
  await titleBox.press('Enter');
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Invoice April');
  const tags = panel.getByRole('region', { name: 'Tags' });
  await tags.getByRole('combobox', { name: 'Add a tag' }).fill(tag.name);
  await tags.getByRole('option', { name: tag.name, exact: true }).click();
  await expect(tags.getByRole('button', { name: `Remove ${tag.name}` })).toBeVisible();
  await panel.getByRole('button', { name: 'Close details' }).click();

  // Find the rename among the edits, then everything about that document.
  await openAuditLog(page);
  await filterByActivity(page, 'Edited a document’s details');
  await rowAbout(page, 'Invoice April').first().click();
  await detailsPanel(page, 'Edited a document’s details')
    .getByRole('button', { name: 'Everything about this document' })
    .click();
  await expect(page).toHaveURL(/\/settings\/audit-log\?subject=[0-9a-f-]+$/);
  await expect(page.getByRole('list', { name: 'Filtered by' })).toContainText(
    'Document: Invoice April',
  );
  // The Owner's own entries: PaperStack's "couldn’t read the words in version 1" (this PDF's bytes
  // are random) lands among them whenever the worker gets to it, so it is left out.
  const ownersEntries = entries(table(page)).filter({ hasText: owner.name });
  await expect(ownersEntries).toHaveText([
    new RegExp(`${ownerName}.*Added a tag to a document.*Invoice April`),
    new RegExp(`${ownerName}.*Edited a document’s details.*Invoice April`),
    new RegExp(`${ownerName}.*Uploaded a document.*Invoice March`),
  ]);

  // The upload's event: the panel shows it as it was when opened, so open it afresh (the entry
  // stays in the address) until the worker has delivered it to both handlers.
  await ownersEntries.nth(2).click();
  const uploaded = detailsPanel(page, 'Uploaded a document');
  const created = eventPart(uploaded);
  await expect(lineOf(created, 'Event').getByRole('definition')).toHaveText('document.created');
  await expect(async () => {
    await page.reload();
    await expect(created.getByText('Delivered', { exact: true })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: deliveryTimeout });
  await expect(created).toContainText('Delivered to everything that listens for it.');
  await expect(handler(created, 'Search text')).toContainText(/search-text.*Done/);
  await expect(handler(created, 'Thumbnail')).toContainText(/thumbnail.*Done/);
  await uploaded.getByRole('button', { name: 'Close details' }).click();
  await expect(uploaded).toHaveCount(0);

  await ownersEntries.nth(1).click();
  const renamed = detailsPanel(page, 'Edited a document’s details');
  await expect(lineOf(renamed, 'Title').getByRole('definition')).toHaveText(
    /^Invoice March\s*Invoice April$/,
  );
  await expect(lineOf(renamed, 'Who').getByRole('definition')).toContainText(owner.email);
  await expect(lineOf(renamed, 'IP address').getByRole('definition')).toHaveText(/^[0-9a-f.:]+$/i);
  await expect(lineOf(renamed, 'Browser').getByRole('definition')).toContainText('Chrome');
  const updated = eventPart(renamed);
  await expect(lineOf(updated, 'Event').getByRole('definition')).toHaveText('document.updated');
  await expect(updated).toContainText('Saved. Nothing in PaperStack listens for this event yet.');
  await expect(updated.getByRole('list', { name: 'Handlers' })).toHaveCount(0);
  await renamed.getByRole('button', { name: 'Close details' }).click();

  await sidebarLink(page, 'Documents').click();
  await tree(page).getByRole('button', { name: 'More actions for Old', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('alertdialog', { name: "Delete folder 'Old'?" });
  await expect(confirm).toContainText('Its 1 document moves to the trash.');
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(tree(page).getByRole('link', { name: 'Old', exact: true })).toHaveCount(0);

  // The folder's entry folds the document's under it: open the fold, then the document's row.
  await openAuditLog(page);
  await filterByActivity(page, 'Deleted a folder');
  const deleted = rowAbout(page, 'Old').first();
  await deleted.getByRole('button', { name: '1 entry', exact: true }).click();
  const fold = table(page).getByRole('rowgroup', { name: 'Entries this started' });
  await expect(entries(fold)).toHaveText([
    new RegExp(`${ownerName}.*Moved a document to the trash.*Invoice April`),
  ]);
  await entries(fold).click();
  const trashed = detailsPanel(page, 'Moved a document to the trash');
  await expect(trashed).toContainText(`Part of: ${owner.name} deleted a folder`);
});
