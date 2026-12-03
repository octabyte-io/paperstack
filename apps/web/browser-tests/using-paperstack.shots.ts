// The User guide's pictures of the "Using PaperStack" pages (playwright.guide-shots.config.ts), each
// taken as Sara on the sample data: the whole window, as the page's section describes it.
import { expect, test } from '@playwright/test';
import { letterPdf } from '@paperstack/config/test-files';
import { besideTitle } from './beside-title';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import { holdUploads, openFolder, photograph } from './guide-shots';
import { pictured, sharedFolder } from './guide-sample-data';

test('Getting started: the main window', async ({ page }) => {
  await photograph(page, { page: 'getting-started', name: 'main-window' }, async () => {
    await page.goto('/');
    await page.locator('[data-document]').first().waitFor();
  });
});

test('Uploading: the upload panel', async ({ page }) => {
  const titles = [
    'Lab invoice 0413',
    'Lab invoice 0414',
    'X-ray service',
    'Gloves order',
    'Rent April',
  ];
  const files = titles.map((title, index) => ({
    name: `${title}.pdf`,
    mimeType: 'application/pdf',
    buffer: letterPdf([title], 40_000 + index * 7_000),
  }));
  await photograph(page, { page: 'uploading', name: 'upload-panel' }, async () => {
    await openFolder(page, pictured.folder);
    await holdUploads(page);
    await chooseFiles(page.getByRole('button', { name: `Upload to ${pictured.folder}` }), files);
    await expect(page.getByRole('region', { name: 'Uploads' })).toContainText(
      '3 sending · 2 waiting',
    );
  });
});

test('Documents: the details panel', async ({ page }) => {
  await photograph(page, { page: 'documents', name: 'details-panel' }, async () => {
    await openFolder(page, pictured.folder);
    const row = page
      .locator('[data-document]')
      .filter({ has: page.getByTitle(pictured.title, { exact: true }) });
    const panel = page.getByRole('dialog', { name: `Details for ${pictured.title}` });
    await clickUntil(besideTitle(row), panel);
    // The quick look, drawn in full: its first page and Open details.
    await expect(panel.getByRole('link', { name: 'Open details' })).toBeVisible();
  });
});

test('Who can see what: a folder’s access', async ({ page }) => {
  await photograph(page, { page: 'access', name: 'folder-access' }, async () => {
    await openFolder(page, sharedFolder.name);
    const panel = page.getByRole('dialog', { name: `Who has access to ${sharedFolder.name}` });
    await clickUntil(page.getByRole('button', { name: 'Who has access', exact: true }), panel);
    await expect(panel).toContainText(sharedFolder.person);
  });
});

test('Search: results with the filter buttons', async ({ page }) => {
  await photograph(page, { page: 'search', name: 'search-results' }, async () => {
    await page.goto(`/search?q=${encodeURIComponent('tag:invoice')}`);
    await expect(page.getByRole('list', { name: 'Results' }).getByRole('listitem')).toHaveCount(4);
  });
});

test('Trash: the trash list', async ({ page }) => {
  await photograph(page, { page: 'trash', name: 'trash-list' }, async () => {
    await page.goto('/trash');
    await expect(page.getByText('Old price list')).toBeVisible();
  });
});
