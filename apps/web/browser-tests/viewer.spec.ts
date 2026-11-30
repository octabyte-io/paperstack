import { expect, type Locator, test } from '@playwright/test';
import { clickUntil } from './click-until';
import { lineOf } from './fields';
import { resultIds, searchFor } from './search';
import { owner, signInOncePerFile, viewer } from './stack';

// Runs after the upload tests (files run in name order), so the Viewer sees the owner's documents,
// after the fields tests, which fill "Total", "Invoice Number", "Department" (Finance), "Regions"
// (EU), "Due Date", "Signed At", "Portal Link", "Paid" and "Reviewer" (the Owner) on "Water bill",
// after the folders test, which leaves the empty "Receipts" folder at the top, and after the tags tests, which leave
// "Acme Corp" and "Invoice" on "Water bill", and after the restore test, which leaves "Tenancy
// agreement" with seven versions, some restored, and after the preview tests, which upload the
// real 2-page PDF "Red and blue pages", and after the search test, which leaves "Signed Contract 2024"
// and "Lease papers" (described as "contract renewal") and trashes "Old supplier contract", and
// after the search words test, which tags "Invoice A" and "Invoice C" (not "Invoice B") "Paid".
// `pnpm smoke` makes this Viewer through an invite link before the browser tests start.

signInOncePerFile(viewer);

/** Opens the ⋯ menu `button` and checks it holds only Export…, then closes it. */
async function expectOnlyExport(button: Locator): Promise<void> {
  const page = button.page();
  await clickUntil(button, page.getByRole('menuitem').first());
  await expect(page.getByRole('menuitem')).toHaveText(['Export…']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);
}

test('a Viewer sees the documents but no "Upload to" button, no New or round "+" button, no folder "+", only Export… in the folder\'s ⋯ menu, no drop area and no upload panel', async ({
  page,
}) => {
  await expect(page.locator('[data-document]').filter({ hasText: 'Smoke survey' })).toBeVisible();
  // The round "+" (named "New") only shows at phone width, so hidden buttons count too.
  await expect(
    page.getByRole('button', {
      name: /Upload to|Upload your first document|^New$|^New folder|^More actions for (?!Receipts$)/,
      includeHidden: true,
    }),
  ).toHaveCount(0);
  // The only ⋯ menus are those of "Receipts", the one folder: anyone who can see a folder may
  // export it, so its menu holds Export… and nothing else.
  await expectOnlyExport(
    page.getByRole('navigation', { name: 'Folders' }).getByRole('button', {
      name: 'More actions for Receipts',
      exact: true,
    }),
  );

  await expect(page.getByRole('region', { name: 'Uploads' })).toHaveCount(0);
  await expect(page.getByText(/drop files/i)).toHaveCount(0);

  // Files dragged over the list open no drop slot.
  const drag = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['%PDF-'], 'Dragged.pdf', { type: 'application/pdf' }));
    return transfer;
  });
  await page.locator('[data-document]').first().dispatchEvent('dragenter', { dataTransfer: drag });
  await expect(page.locator('[data-drop-slot]')).toHaveCount(0);
  await expect(page.getByText(/drop files/i)).toHaveCount(0);

  // A file dropped anyway is ignored, so the browser doesn't open it in place of PaperStack.
  const dropped = await page.evaluate(() => {
    const files = new DataTransfer();
    files.items.add(new File(['%PDF-'], 'stray.pdf', { type: 'application/pdf' }));
    const drop = new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true });
    document.querySelector('main')?.dispatchEvent(drop);
    return drop.defaultPrevented;
  });
  expect(dropped).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Upload to Documents' })).toHaveCount(0);
});

test('a Viewer sees the folder tree and opens "Receipts", an empty folder, with no "+" and only Export… in its ⋯ menu (so no Move to…)', async ({
  page,
}) => {
  const tree = page.getByRole('navigation', { name: 'Folders' });
  await expect(tree.getByRole('link', { name: 'Receipts', exact: true })).toBeVisible();
  await expect(page.locator('[data-folder]').getByRole('link')).toHaveText(['Receipts']);

  await tree.getByRole('link', { name: 'Receipts', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Receipts', level: 1 })).toBeVisible();
  await expect(page.getByText('This folder is empty')).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^Upload to|^New$|^New folder/, includeHidden: true }),
  ).toHaveCount(0);
  await expectOnlyExport(
    page.getByRole('main').getByRole('button', { name: 'More actions for Receipts', exact: true }),
  );
});

test('a Viewer opens a document\'s details panel and finds no edit controls and no "Move to trash"', async ({
  page,
}) => {
  await page
    .locator('[data-document]')
    .filter({ hasText: 'Smoke survey' })
    .getByRole('cell')
    .first()
    .click();
  const panel = page.getByRole('dialog', { name: 'Details for Smoke survey' });

  await expect(panel.getByRole('link', { name: 'Download Smoke survey' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Move to trash' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Upload new version' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /^Edit / })).toHaveCount(0);
  await expect(panel.getByRole('textbox')).toHaveCount(0);
  const folder = panel.getByRole('region', { name: 'Folder' });
  await expect(folder).toBeVisible();
  await expect(folder.getByRole('button')).toHaveCount(0);
});

test("a Viewer opens a document's Versions tab and downloads version 1", async ({ page }) => {
  await page
    .locator('[data-document]')
    .filter({ hasText: 'Smoke survey' })
    .getByRole('cell')
    .first()
    .click();
  const panel = page.getByRole('dialog', { name: 'Details for Smoke survey' });

  await panel.getByRole('tab', { name: 'Versions' }).click();
  const history = panel.getByRole('region', { name: 'Version history' });
  await expect(history.getByRole('listitem')).toHaveCount(1);
  await expect(history.getByRole('listitem')).toContainText('Version 1');
  await expect(history.getByRole('listitem')).toContainText('Current');

  const saving = page.waitForEvent('download');
  await history.getByRole('link', { name: 'Download version 1' }).click();
  expect((await saving).suggestedFilename()).toBe('Smoke survey.pdf');
});

test('a Viewer previews "Red and blue pages" with its eye, and both pages are drawn', async ({
  page,
}) => {
  await page
    .locator('[data-document]')
    .filter({ hasText: 'Red and blue pages' })
    .getByRole('button', { name: 'Preview Red and blue pages' })
    .click();
  const viewer = page.getByRole('dialog', { name: 'Preview of Red and blue pages' });

  await expect(viewer.getByText('Page 1 of 2', { exact: true })).toBeVisible();
  await expect(viewer.locator('[data-page] canvas')).toHaveCount(2);
  await expect(viewer.getByRole('link', { name: 'Download Red and blue pages' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Details for Red and blue pages' })).toBeVisible();
});

test('a Viewer sees the restored versions of "Tenancy agreement" but no Restore button', async ({
  page,
}) => {
  await page
    .locator('[data-document]')
    .filter({ hasText: 'Tenancy agreement' })
    .getByRole('cell')
    .first()
    .click();
  const panel = page.getByRole('dialog', { name: 'Details for Tenancy agreement' });

  await panel.getByRole('tab', { name: 'Versions' }).click();
  const history = panel.getByRole('region', { name: 'Version history' });
  await expect(history.getByRole('listitem')).toHaveCount(7);
  await expect(history.getByRole('link', { name: 'Restored from v1' })).toBeVisible();
  await expect(history.getByRole('link', { name: 'Download version 1' })).toBeVisible();
  await expect(history.getByRole('button', { name: /Restor/ })).toHaveCount(0);
});

test('a Viewer searches "contract" and sees the same results as the Owner', async ({ page }) => {
  await searchFor(page, 'contract');

  const results = page.getByRole('list', { name: 'Results' }).locator('[data-document]');
  const idOf = (title: string) => results.filter({ hasText: title }).getAttribute('data-document');
  const [signed, lease] = await Promise.all([idOf('Signed Contract 2024'), idOf('Lease papers')]);
  const ids = await resultIds(page);
  expect(ids.indexOf(signed ?? '')).toBeLessThan(ids.indexOf(lease ?? ''));
  await expect(results.filter({ hasText: 'Old supplier contract' })).toHaveCount(0);
});

test('a Viewer searches the key word "tag:paid" and sees the same results as the Owner', async ({
  page,
}) => {
  await searchFor(page, 'tag:paid');

  const results = page.getByRole('list', { name: 'Results' });
  await expect(results.locator('[data-document]')).toHaveCount(2);
  const titles = await results.getByRole('heading', { level: 2 }).allTextContents();
  expect(titles.sort()).toEqual(['Invoice A', 'Invoice C']);
});

test('a Viewer has no Trash in the sidebar, and /trash shows the "no access" screen', async ({
  page,
}) => {
  await expect(page.getByRole('link', { name: 'Documents' })).toBeVisible();
  await expect(page.getByText('Trash', { exact: true })).toHaveCount(0);

  await page.goto('/trash');

  await expect(page).toHaveURL('/trash');
  await expect(page.getByText("You don't have access to this page")).toBeVisible();
});

test('a Viewer has no "Audit log" in Settings, and /settings/audit-log shows the "no access" screen', async ({
  page,
}) => {
  await expect(page.getByRole('link', { name: 'Documents' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0);

  await page.goto('/settings/audit-log');

  await expect(page).toHaveURL('/settings/audit-log');
  await expect(page.getByText("You don't have access to this page")).toBeVisible();
  await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Audit log' })).toHaveCount(0);
});

test('a Viewer who opens /team sees the "no access" screen at that address', async ({ page }) => {
  await page.goto('/team');

  await expect(page).toHaveURL('/team');
  await expect(page.getByText("You don't have access to this page")).toBeVisible();
  await page.getByRole('link', { name: 'Go to documents' }).click();
  await expect(page).toHaveURL('/');
});

test('a Viewer never sees "Export whole organization": Settings › Organization shows the "no access" screen; their own Exports page opens, empty', async ({
  page,
}) => {
  await page.goto('/settings/organization');

  await expect(page).toHaveURL('/settings/organization');
  await expect(page.getByText("You don't have access to this page")).toBeVisible();
  await expect(page.getByText('Export whole organization')).toHaveCount(0);

  await page.goto('/exports');
  await expect(page.getByRole('heading', { name: 'Exports', level: 1 })).toBeVisible();
  await expect(page.getByText('No exports yet')).toBeVisible();
});

test('a Viewer sees the tags the Owner put on "Water bill" in its row and panel, with no add box, and a Tags page with no buttons', async ({
  page,
}) => {
  const row = page.locator('[data-document]').filter({ hasText: 'Water bill' });
  // The row's chips carry their names as hover text.
  await expect(row.locator('span[title]:visible')).toHaveText(['Acme Corp', 'Invoice']);

  await row.getByRole('cell').first().click();
  const tags = page.getByRole('dialog', { name: 'Details for Water bill' }).getByRole('region', {
    name: 'Tags',
  });
  await expect(tags).toContainText('Tags · 2');
  await expect(tags.getByRole('listitem')).toHaveText(['Acme Corp', 'Invoice']);
  await expect(tags.getByRole('combobox')).toHaveCount(0);
  await expect(tags.getByRole('button')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('complementary').getByRole('link', { name: 'Tags', exact: true }).click();
  await expect(page).toHaveURL('/tags');
  const table = page.getByRole('table', { name: 'Tags' });
  await expect(table.getByRole('row').filter({ hasText: 'Acme Corp' })).toContainText('1 document');
  await expect(table.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New tag' })).toHaveCount(0);
  await expect(
    page.getByText('You can see tags. Owners, Admins and Members can create them.'),
  ).toBeVisible();
});

test("a Viewer filters the list by a row's tag and the filter field, and picks documents only to export them", async ({
  page,
}) => {
  const rows = page.locator('[data-document]');
  const waterBill = rows.filter({ hasText: 'Water bill' });
  await expect(waterBill).toBeVisible();

  await waterBill.getByRole('button', { name: 'Filter by Invoice' }).click();
  await expect(page).toHaveURL(/^[^?]*\/\?tag=[0-9a-f-]+$/);
  await expect(rows.filter({ hasText: 'Smoke survey' })).toHaveCount(0);
  await expect(waterBill).toBeVisible();

  const field = page.getByRole('combobox', { name: 'Filter by tag or field' });
  await field.fill('Acme');
  await page.getByRole('option', { name: 'Acme Corp', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Filtered by' })).toContainText('Acme Corp');
  await expect(page).toHaveURL(/\?tag=[0-9a-f-]+&tag=[0-9a-f-]+$/);
  await expect(rows).toHaveCount(1);
  await expect(waterBill).toBeVisible();

  // Downloading lets a Viewer export what they tick; they may not tag it.
  await page.getByRole('checkbox', { name: 'Select Water bill' }).check();
  const bar = page.getByRole('toolbar', { name: 'Selected documents' });
  await expect(bar.getByRole('button', { name: 'Export' })).toBeEnabled();
  await expect(bar.getByRole('button', { name: /Tags/ })).toHaveCount(0);
});

test('a Viewer sees the fields the Owner filled on "Water bill", read-only with no "+ Add", calendar (with or without a time box), pencil, option menu, yes/no switch, user box, × or "Me", and no Fields in Settings', async ({
  page,
}) => {
  await page
    .locator('[data-document]')
    .filter({ hasText: 'Water bill' })
    .getByRole('cell')
    .first()
    .click();
  const card = page.getByRole('dialog', { name: 'Details for Water bill' }).getByRole('region', {
    name: 'Fields',
  });
  await expect(card.getByRole('term')).toHaveText([
    'Total',
    'Invoice Number',
    'Department',
    'Regions',
    'Due Date',
    'Signed At',
    'Portal Link',
    'Paid',
    'Reviewer',
  ]);
  // Signed At shows in the Viewer's own time zone, whatever the machine's is.
  await expect(card.getByRole('definition')).toHaveText([
    '1,234.50',
    'INV-0042',
    'Finance',
    'EU',
    'Mar 12, 2026',
    /^Mar 1[123], 2026, \d{1,2}:\d{2} [AP]M$/u,
    'https://acme.com/portal',
    'Yes',
    new RegExp(`${owner.name}$`),
  ]);
  await expect(card.getByRole('radiogroup')).toHaveCount(0);
  // The link still opens in a new tab; the "no button" check below means no pencil.
  await expect(card.getByRole('link')).toHaveAttribute('target', '_blank');
  // The Owner shows in "Reviewer" as a chip, with no typing box, no × and no "Me".
  await expect(card.getByRole('list', { name: 'Reviewer' }).getByRole('listitem')).toHaveText([
    new RegExp(`${owner.name}$`),
  ]);
  await expect(card).not.toContainText('Add');
  await expect(card.getByRole('button')).toHaveCount(0);
  await expect(card.getByRole('textbox')).toHaveCount(0);
  await expect(card.getByRole('combobox')).toHaveCount(0);
  await card.getByText('Mar 12, 2026', { exact: true }).click();
  await lineOf(card, 'Signed At').getByRole('definition').click();
  await expect(page.getByRole('grid')).toHaveCount(0);
  // The chosen options show as chips, and clicking them opens no menu.
  await card.getByText('Finance', { exact: true }).click();
  await card.getByText('EU', { exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // No Settings for a Viewer, so no Fields link either; the page's address shows "no access".
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Fields' })).toHaveCount(0);
  await page.goto('/settings/fields');
  await expect(page).toHaveURL('/settings/fields');
  await expect(page.getByText("You don't have access to this page")).toBeVisible();
  await expect(page.getByRole('link', { name: 'Fields' })).toHaveCount(0);
});
